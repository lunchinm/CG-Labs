/**
 * RayTracer Web 静态服务器 + 日志导出 API
 * 用法: node server.js [port]
 *   port  监听端口，默认 5173（与 Vite 冲突时改为其他，如 3000）
 *
 * API:
 *   POST /export-log   body: { content: string, filename?: string }
 *     → 将日志写入 ../logout/<filename带时间戳>.log
 *     → 返回 { ok: true, path: string }
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.argv[2] ?? '5173', 10);
const LOGOUT_DIR = path.join(__dirname, '..', 'logout');
const STATIC_DIR = __dirname; // server.js 同级的 index.html

// 确保 logout 目录存在
if (!fs.existsSync(LOGOUT_DIR)) {
  fs.mkdirSync(LOGOUT_DIR, { recursive: true });
  console.log('[server] 已创建目录:', LOGOUT_DIR);
}

// 解析 application/json 请求体
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => resolve(JSON.parse(Buffer.concat(chunks).toString())));
    req.on('error', reject);
  });
}

// 写文件（自动加上时间戳前缀）
function writeLog(filename, content) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const name = filename?.endsWith('.log') ? filename : `${filename ?? 'raytracer-log'}-${ts}.log`;
  const filePath = path.join(LOGOUT_DIR, name);
  fs.writeFileSync(filePath, content, 'utf-8');
  return filePath;
}

const server = http.createServer(async (req, res) => {
  console.log(`[server] ← ${req.method} ${req.url}`);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  // POST /export-log
  if (req.method === 'POST' && req.url === '/export-log') {
    try {
      const { content, filename } = await readBody(req);
      if (!content) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, message: 'content 为空' }));
        return;
      }
      const savedPath = writeLog(filename, content);
      console.log(`[server] ✓ 已写入: ${savedPath}`);
      const body = JSON.stringify({ ok: true, path: savedPath });
      console.log(`[server] → ${body}`);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(body);
    } catch (e) {
      console.error('[server] 导出失败:', e.message);
      res.writeHead(200, { 'Content-Type': 'application/json' }); // 始终返回 200 + JSON
      res.end(JSON.stringify({ ok: false, message: e.message }));
    }
    return;
  }

  // 静态文件服务
  let filePath = req.url === '/' ? '/index.html' : req.url;
  // 去掉查询参数
  filePath = filePath.split('?')[0];
  const fullPath = path.join(STATIC_DIR, filePath);

  // 安全检查：禁止目录穿越
  if (!fullPath.startsWith(STATIC_DIR)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }

  try {
    const data = fs.readFileSync(fullPath);
    const ext = path.extname(filePath).toLowerCase();
    const mimeTypes = {
      '.html': 'text/html;charset=utf-8',
      '.js':   'application/javascript',
      '.css':  'text/css',
      '.svg':  'image/svg+xml',
      '.ico':  'image/x-icon',
    };
    res.writeHead(200, { 'Content-Type': mimeTypes[ext] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404); res.end('Not Found');
  }
});

server.listen(PORT, () => {
  console.log(`[server] RayTracer Web 静态服务器`);
  console.log(`[server] 监听 http://localhost:${PORT}`);
  console.log(`[server] 日志导出目录: ${LOGOUT_DIR}`);
  console.log(`[server] API: POST /export-log { content, filename? }`);
});
