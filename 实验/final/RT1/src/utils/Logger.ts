/**
 * 应用级日志工具
 * - 所有日志写入内存缓冲
 * - App.ts 通过 createLogger 实例同时输出到页面日志面板
 * - 点"导出日志" POST 到 Vite 插件，写入 logout/ 目录
 */
export class Logger {
  private static buffer: string[] = [];
  private static sessionId: string;
  private static domTarget: HTMLElement | null = null;

  static init(domTarget?: HTMLElement) {
    this.sessionId = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    if (domTarget) this.domTarget = domTarget;
    this.info('Logger', `日志会话启动 [${this.sessionId}]`);
  }

  /** 写入内存缓冲 + DOM 面板 */
  private static write(level: 'INFO' | 'WARN' | 'ERROR' | 'SUCCESS', tag: string, ...args: unknown[]) {
    const ts = new Date().toISOString().slice(11, 23);
    const msg = args.map(a => {
      if (typeof a === 'object' && a !== null) {
        try { return JSON.stringify(a); } catch { return String(a); }
      }
      return String(a);
    }).join(' ');
    const line = `[${ts}] [${level}] [${tag}] ${msg}`;
    this.buffer.push(line);

    // 同时输出到 DOM 面板
    if (this.domTarget) {
      const div = document.createElement('div');
      div.textContent = `[${tag}] ${msg}`;
      if (level === 'ERROR') div.style.color = '#f87171';
      else if (level === 'WARN') div.style.color = '#fbbf24';
      else if (level === 'SUCCESS') div.style.color = '#34d399';
      this.domTarget.appendChild(div);
      this.domTarget.scrollTop = this.domTarget.scrollHeight;
    }
  }

  static info(tag: string, ...args: unknown[])    { this.write('INFO', tag, ...args); }
  static success(tag: string, ...args: unknown[]) { this.write('SUCCESS', tag, ...args); }
  static warn(tag: string, ...args: unknown[])     { this.write('WARN', tag, ...args); }
  static error(tag: string, ...args: unknown[])    { this.write('ERROR', tag, ...args); }

  static getLines(): string[] { return [...this.buffer]; }

  /** 追加原始行（App.ts success 用） */
  static appendRaw(line: string) {
    this.buffer.push(line);
  }

  static async exportToDir(): Promise<{ ok: boolean; message: string }> {
    const content = this.buffer.join('\n');
    const filename = `raytracer-log-${this.sessionId}.log`;
    try {
      const resp = await fetch('/export-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, filename }),
      });
      let json: { ok: boolean; path?: string; message?: string };
      try {
        json = await resp.json();
      } catch {
        const text = await resp.text().catch(() => '(无法读取响应)');
        return { ok: false, message: `服务器(${resp.status})返回非 JSON: ${text.slice(0, 200)}` };
      }
      if (json.ok) return { ok: true, message: `已保存: ${json.path ?? filename}` };
      return { ok: false, message: json.message ?? '服务器返回错误' };
    } catch (e: unknown) {
      return { ok: false, message: `请求失败: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
}

/** 实例 logger 接口（App.ts 用） */
export interface AppLogger {
  info: (msg: string) => void;
  warn: (msg: string) => void;
  error: (msg: string) => void;
  success: (msg: string) => void;
}

/** 实例 logger：写入 DOM 面板 + 静态缓冲（App.ts 用） */
export function createLogger(el: HTMLElement): AppLogger {
  // 注册 DOM 目标，使静态 Logger 也能输出到页面
  (Logger as any).domTarget = el;

  return {
    info:    (msg: string) => { Logger.info('App', msg); },
    warn:    (msg: string) => { Logger.warn('App', msg); },
    error:   (msg: string) => { Logger.error('App', msg); },
    success: (msg: string) => {
      Logger.success('App', msg);
    },
  };
}
