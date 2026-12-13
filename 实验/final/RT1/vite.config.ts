import { defineConfig } from 'vite';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGOUT_DIR = path.join(__dirname, '..', 'logout');

/** Vite 插件：在开发服务器中拦截 /export-log 请求，写入 logout/ 目录 */
function exportLogPlugin() {
  return {
    name: 'export-log',
    configureServer(server) {
      if (!fs.existsSync(LOGOUT_DIR)) {
        fs.mkdirSync(LOGOUT_DIR, { recursive: true });
      }

      server.middlewares.use('/export-log', (req: any, res: any) => {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          try {
            const { content, filename } = JSON.parse(Buffer.concat(chunks).toString());
            if (!content) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: false, message: 'content 为空' }));
              return;
            }
            const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            const name = filename ?? `raytracer-log-${ts}.log`;
            const filePath = path.join(LOGOUT_DIR, name);
            fs.writeFileSync(filePath, content, 'utf-8');
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, path: filePath }));
          } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, message: msg }));
          }
        });
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [exportLogPlugin()],
  server: {
    fs: {
      // 允许 dev 服务器读取仓库根目录（ui-system 位于项目根之外）
      allow: ['.', '../../..'],
    },
  },
  build: {
    target: 'es2020',
    outDir: 'dist',
  },
});
