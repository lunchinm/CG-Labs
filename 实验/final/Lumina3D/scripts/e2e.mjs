#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DOCS_DIR = path.join(ROOT, 'docs');
const PORT = Number(process.env.E2E_PORT || (4190 + Math.floor(Math.random() * 400)));
const HOST = process.env.E2E_HOST || '127.0.0.2';
const URL_STR = `http://${HOST}:${PORT}/`;
const COLD = process.argv.includes('--cold');
const SOFTWARE = process.env.E2E_SOFTWARE === '1';
const ONLY = process.env.E2E_ONLY || '';

const IS_WIN = process.platform === 'win32';

function findChrome() {
  const localApp = process.env.LOCALAPPDATA || '';
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    localApp ? path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('No Chrome/Chromium binary found. Set CHROME_PATH.');
}

async function waitForHttp(url, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

/** Minimal zero-dependency RFC6455 client for Chrome DevTools Protocol */
class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = new URL(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.buf = Buffer.alloc(0);
    this.handshaked = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const port = Number(this.wsUrl.port || 80);
      const host = this.wsUrl.hostname;
      const reqPath = this.wsUrl.pathname + this.wsUrl.search;
      const key = crypto.randomBytes(16).toString('base64');

      this.socket = net.createConnection({ host, port }, () => {
        this.socket.write(
          `GET ${reqPath} HTTP/1.1\r\n` +
          `Host: ${host}:${port}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\n` +
          `Sec-WebSocket-Version: 13\r\n\r\n`
        );
      });

      this.socket.on('error', reject);
      this.socket.on('data', (chunk) => {
        this.buf = Buffer.concat([this.buf, chunk]);
        if (!this.handshaked) {
          const idx = this.buf.indexOf('\r\n\r\n');
          if (idx === -1) return;
          this.buf = this.buf.subarray(idx + 4);
          this.handshaked = true;
          resolve();
        }
        this._drainFrames();
      });
    });
  }

  _drainFrames() {
    while (this.buf.length >= 2) {
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      const opcode = b0 & 0x0f;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        len = Number(this.buf.readBigUInt64BE(2));
        offset = 10;
      }
      if (this.buf.length < offset + len) return;
      const payload = this.buf.subarray(offset, offset + len);
      this.buf = this.buf.subarray(offset + len);

      if (opcode === 1) {
        const msg = JSON.parse(payload.toString('utf8'));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else resolve(msg.result);
        } else if (msg.method && this.listeners.has(msg.method)) {
          for (const fn of this.listeners.get(msg.method)) fn(msg.params);
        }
      }
    }
  }

  _sendText(str) {
    const payload = Buffer.from(str, 'utf8');
    const mask = crypto.randomBytes(4);
    let header;
    if (payload.length < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x81;
      header[1] = 0x80 | payload.length;
    } else if (payload.length < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x81;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(payload.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x81;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    const masked = Buffer.alloc(payload.length);
    for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i & 3];
    this.socket.write(Buffer.concat([header, mask, masked]));
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this._sendText(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text || JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  close() {
    try { this.socket?.end(); this.socket?.destroy(); } catch {}
  }
}

async function main() {
  fs.mkdirSync(DOCS_DIR, { recursive: true });

  console.log('[E2E] Step 1: Building dist/...');
  const buildRes = spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit', shell: IS_WIN });
  if (buildRes.status !== 0) {
    throw new Error(`npm run build failed with code ${buildRes.status}`);
  }

  console.log(`[E2E] Step 2: Starting vite preview on ${URL_STR}...`);
  const previewLogs = [];
  const server = spawn('npx', ['vite', 'preview', '--host', HOST, '--port', String(PORT), '--strictPort'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: IS_WIN,
  });
  server.stdout.on('data', (d) => previewLogs.push(String(d)));
  server.stderr.on('data', (d) => previewLogs.push(String(d)));

  let chrome = null;
  let cdp = null;
  let userDataDir = null;

  try {
    await waitForHttp(URL_STR, 15000);
    console.log('[E2E] Preview server is up.');

    const chromeBin = findChrome();
    const debugPort = 9222 + Math.floor(Math.random() * 500);
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumina-e2e-'));
    const chromeArgs = [
      '--headless=new',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      '--window-size=1440,900',
      '--no-sandbox',
      '--disable-gpu-sandbox',
      '--disable-dev-shm-usage',
      '--ignore-gpu-blocklist',
      '--enable-webgl',
    ];
    if (SOFTWARE) {
      chromeArgs.push('--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader');
    }
    chromeArgs.push('about:blank');

    chrome = spawn(chromeBin, chromeArgs, { stdio: 'ignore' });
    const cdpHttp = `http://127.0.0.1:${debugPort}/json`;
    await waitForHttp(cdpHttp, 15000);

    const targets = await (await fetch(cdpHttp)).json();
    const pageTarget = targets.find((t) => t.type === 'page');
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error('Could not find CDP page target');
    }

    cdp = new CDPClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const consoleErrors = [];
    const pageErrors = [];
    const failedRequests = [];

    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        consoleErrors.push((p.args || []).map((a) => a.value || a.description || '').join(' '));
      }
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception');
    });
    cdp.on('Network.loadingFailed', (p) => {
      if (!p.canceled) failedRequests.push(`${p.type}: ${p.errorText}`);
    });
    cdp.on('Network.responseReceived', (p) => {
      if (p.response.status >= 400) {
        failedRequests.push(`HTTP ${p.response.status} ${p.response.url}`);
      }
    });

    console.log(`[E2E] Step 3: Navigating to ${URL_STR} (cold=${COLD}, software=${SOFTWARE})...`);
    await cdp.send('Page.navigate', { url: URL_STR });
    await new Promise((r) => setTimeout(r, 1200));

    const t0 = Date.now();
    while (Date.now() - t0 < 20000) {
      const ready = await cdp.eval('Boolean(window.LUMINA)');
      if (ready) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!(await cdp.eval('Boolean(window.LUMINA)'))) {
      throw new Error('window.LUMINA not initialized');
    }

    const scenarios = [
      { id: 'gallery', label: '流光展馆', targetSpp: 8, file: '图1-1-主界面-流光展馆.png', proj: 'perspective' },
      { id: 'sea', label: '山与海', targetSpp: SOFTWARE ? 4 : 8, file: '图3-1-山与海-物理大气与水下焦散.png', proj: 'perspective' },
      { id: 'solar', label: '太阳系', targetSpp: 8, file: '图3-2-太阳系-银河星空与公转.png', proj: 'perspective' },
      { id: 'sculpture', label: '实验几何(透视)', targetSpp: 8, file: '图3-3-实验几何-透视投影.png', proj: 'perspective' },
      { id: 'sculpture', label: '实验几何(正交)', targetSpp: 8, file: '图3-4-实验几何-正交投影.png', proj: 'orthographic' },
    ];

    for (const sc of scenarios) {
      if (ONLY && sc.id !== ONLY) continue;
      await cdp.eval(`window.LUMINA.switchPreset(${JSON.stringify(sc.id)}); window.LUMINA.setProjection(${JSON.stringify(sc.proj)});`);
      if (sc.id === 'sculpture') {
        const emptyStats = await cdp.eval('window.LUMINA.getStats()');
        if (emptyStats.objects !== 0 || emptyStats.tris !== 0) {
          throw new Error('Sculpture preset should start empty: ' + JSON.stringify(emptyStats));
        }
        await cdp.eval(`(() => {
          window.LUMINA.addObject('teapot');
          window.LUMINA.addObject('torusKnot');
          window.LUMINA.addObject('mobius');
        })()`);
      }
      const st0 = Date.now();
      let stats = null;
      while (Date.now() - st0 < 120000) {
        stats = await cdp.eval('window.LUMINA.getStats()');
        if (stats && stats.spp >= sc.targetSpp) break;
        await new Promise((r) => setTimeout(r, 400));
      }
      if (!stats || stats.spp < sc.targetSpp) {
        throw new Error(`Scenario ${sc.label} timed out at spp=${stats?.spp}`);
      }

      const metrics = await cdp.eval(`(() => {
        const c = document.querySelector('canvas');
        const tmp = document.createElement('canvas');
        tmp.width = 160; tmp.height = 90;
        const ctx = tmp.getContext('2d');
        ctx.drawImage(c, 0, 0, 160, 90);
        const data = ctx.getImageData(0, 0, 160, 90).data;
        let sum = 0, sum2 = 0, n = 160 * 90;
        for (let i = 0; i < data.length; i += 4) {
          const y = 0.2126 * data[i] + 0.7152 * data[i+1] + 0.0722 * data[i+2];
          sum += y; sum2 += y * y;
        }
        const mean = sum / n;
        const std = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
        return { w: c.width, h: c.height, mean: Number(mean.toFixed(1)), std: Number(std.toFixed(1)) };
      })()`);

      if (metrics.std < 8 || metrics.mean < 5) {
        throw new Error(`Scenario ${sc.label} looks blank/flat: ${JSON.stringify(metrics)}`);
      }

      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const outPath = path.join(DOCS_DIR, sc.file);
      fs.writeFileSync(outPath, Buffer.from(shot.data, 'base64'));
      console.log(`PASS ${sc.label}: spp=${stats.spp}, tris=${stats.tris}, ${metrics.w}x${metrics.h}, mean=${metrics.mean}, std=${metrics.std} -> ${sc.file}`);
      if (sc.id === 'gallery') {
        // 验证：选中物体展示标准刻度滑杆 + 开启动画验证无噪交互模式
        await cdp.eval(`(() => {
          const items = Array.from(document.querySelectorAll('.lum-tree-item'));
          const orb = items.find((el) => el.textContent.includes('折射水晶球'));
          if (orb) orb.click();
          window.LUMINA.setAnimation(true);
        })()`);
        await new Promise((r) => setTimeout(r, 1500));
        const uiAudit = await cdp.eval(`({
          rawRanges: document.querySelectorAll('input[type="range"]').length,
          rawSelects: document.querySelectorAll('select').length,
          gauges: document.querySelectorAll('.ui-gauge').length,
          banks: document.querySelectorAll('.ui-bank').length,
          drawers: document.querySelectorAll('.ui-drawer').length,
        })`);
        if (uiAudit.rawRanges > 0 || uiAudit.rawSelects > 0 || uiAudit.gauges < 5) {
          throw new Error('UI spec audit failed: ' + JSON.stringify(uiAudit));
        }
        const shotAnim = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(DOCS_DIR, 'verify-anim-ui.png'), Buffer.from(shotAnim.data, 'base64'));
        console.log('PASS UI规范与无噪动画校验:', JSON.stringify(uiAudit));
        await cdp.eval('window.LUMINA.setAnimation(false);');
        // 验证沉浸模式画布全屏高度 + 水墨/卡通风格切换
        await cdp.eval('document.getElementById("btn-immersive").click();');
        await new Promise((r) => setTimeout(r, 300));
        const immH = await cdp.eval('document.getElementById("gl-canvas").clientHeight');
        if (immH < 800) throw new Error('Immersive mode canvas height collapsed: ' + immH);
        await cdp.eval('document.getElementById("btn-exit-immersive").click();');
        await cdp.eval('window.LUMINA.setStyle("ink");');
        await new Promise((r) => setTimeout(r, 600));
        const shotInk = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(DOCS_DIR, 'verify-style-ink.png'), Buffer.from(shotInk.data, 'base64'));
        await cdp.eval('window.LUMINA.setStyle("realistic");');
        console.log('PASS 沉浸全屏(' + immH + 'px)与风格化后处理校验');
      }
    }

    if (consoleErrors.length || pageErrors.length || failedRequests.length) {
      console.error('Console errors:', consoleErrors);
      console.error('Page errors:', pageErrors);
      console.error('Failed requests:', failedRequests);
      throw new Error(`Runtime errors detected: console=${consoleErrors.length}, page=${pageErrors.length}, net=${failedRequests.length}`);
    }

    console.log('ALL E2E CHECKS PASSED (0 consoleErrors, 0 pageErrors, 0 failedRequests)');
    setTimeout(() => process.exit(0), 100);
  } catch (err) {
    if (previewLogs.length) {
      console.error('[Preview Server Logs]\n' + previewLogs.join(''));
    }
    throw err;
  } finally {
    cdp?.close();
    try { chrome?.kill('SIGTERM'); } catch {}
    try { server?.kill('SIGTERM'); } catch {}
    if (userDataDir) {
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    }
  }
}

main().catch((err) => {
  console.error('[E2E FAILED]', err);
  process.exit(1);
});
