'use strict';

/**
 * BIFROST's own WebUI host.
 *
 * Serves the bundled zashboard dist on 127.0.0.1 and transparently forwards
 * every Clash API call (`/version`, `/proxies`, `/traffic` websocket, ...)
 * to the configured external-controller. The secret stays in the main process
 * and is injected as `Authorization: Bearer ...` on the way out, so the
 * renderer / dashboard never sees it.
 *
 * zashboard auto-detects a same-origin backend when no backend is saved,
 * which is exactly what this server provides out of the box.
 */

const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

function placeholderHtml() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>BIFROST</title>
<style>body{margin:0;display:grid;place-items:center;min-height:100vh;background:#f5f5f7;color:#1d1d1f;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Segoe UI",sans-serif}
.card{max-width:420px;padding:32px;border:1px solid #00000012;border-radius:24px;background:#fff;box-shadow:0 12px 40px -24px #1d1d1f26;line-height:1.8}
h1{font-size:21px;margin:0 0 12px;letter-spacing:-.03em}code{padding:2px 7px;border-radius:6px;background:#f5f5f7;color:#0066cc;font-size:13px}p{color:#6e6e73;font-size:13px}</style></head>
<body><div class="card"><h1>ᛒ 面板资源未就绪</h1><p>BIFROST 需要内置的 zashboard 静态文件才能成为 WebUI 面板。</p>
<p>在项目根目录执行 <code>npm run fetch:dashboard</code> 后重启应用，或手动把 zashboard 的 dist 内容放入 <code>resources/dashboard/</code>。</p>
<p>也可以切到「外部面板」模式，直接连接已经运行的 WebUI。</p></div></body></html>`;
}

class PanelServer {
  constructor({ dashboardDir }) {
    this.dashboardDir = dashboardDir;
    this.server = null;
    this.controller = null;   // URL object
    this.secret = '';
    this.port = 0;
    this.tunnels = new Set(); // upgraded websocket sockets, killed on stop()
  }

  get url() {
    return this.port ? `http://127.0.0.1:${this.port}/` : '';
  }

  get running() {
    return Boolean(this.server);
  }

  start({ controller, secret = '', port = 0 } = {}) {
    this.stop();
    const target = new URL(controller);
    if (!['http:', 'https:'].includes(target.protocol)) {
      throw new Error('控制器地址必须是 HTTP 或 HTTPS');
    }
    this.controller = target;
    this.secret = secret || '';

    const server = http.createServer((req, res) => this._onRequest(req, res));
    server.on('upgrade', (req, socket, head) => this._onUpgrade(req, socket, head));
    server.on('clientError', (_err, socket) => socket.destroy());

    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', reject);
        this.server = server;
        this.port = server.address().port;
        resolve({ url: this.url, port: this.port });
      });
    });
  }

  stop() {
    if (!this.server) return Promise.resolve();
    const server = this.server;
    this.server = null;
    this.port = 0;
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 1200); // upgraded sockets are not owned by close()
      server.close(() => { clearTimeout(timer); resolve(); });
      server.closeAllConnections?.();
      for (const socket of this.tunnels) socket.destroy();
      this.tunnels.clear();
    });
  }

  /** Resolve a static file inside the dashboard directory, guarding traversal. */
  _staticFile(pathname) {
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { return null; }
    if (rel.includes('\0')) return null;
    const candidate = path.resolve(this.dashboardDir, '.' + rel);
    const base = path.resolve(this.dashboardDir);
    if (candidate !== base && !candidate.startsWith(base + path.sep)) return null;
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch { /* not a file */ }
    return null;
  }

  _onRequest(req, res) {
    let parsed;
    try { parsed = new URL(req.url, 'http://127.0.0.1'); }
    catch { res.writeHead(400).end('bad request'); return; }

    const pathname = parsed.pathname === '/' ? '/index.html' : parsed.pathname;
    const file = this._staticFile(pathname);

    if (file) {
      const ext = path.extname(file).toLowerCase();
      const headers = {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
        'Access-Control-Allow-Origin': '*',
      };
      // Let zashboard auto-connect to the same-origin backend without any prompt.
      if (pathname === '/index.html') {
        res.writeHead(200, headers);
        res.end(fs.readFileSync(file));
        return;
      }
      res.writeHead(200, headers);
      fs.createReadStream(file).pipe(res);
      return;
    }

    // Unknown GET that looks like a page load -> SPA fallback.
    if (req.method === 'GET' && (req.headers.accept || '').includes('text/html')) {
      const index = path.join(this.dashboardDir, 'index.html');
      const body = fs.existsSync(index) ? fs.readFileSync(index) : Buffer.from(placeholderHtml());
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }

    this._proxyHttp(req, res);
  }

  _upstreamOptions(req) {
    const t = this.controller;
    const basePath = t.pathname.replace(/\/$/, '');
    const headers = { ...req.headers };
    headers.host = t.host;
    if (this.secret) headers.authorization = `Bearer ${this.secret}`;
    else delete headers.authorization;
    delete headers.connection;         // Node manages hop-by-hop headers itself
    delete headers['proxy-connection'];
    return {
      protocol: t.protocol,
      hostname: t.hostname,
      port: Number(t.port) || (t.protocol === 'https:' ? 443 : 80),
      path: basePath + req.url,
      method: req.method,
      headers,
      rejectUnauthorized: false,
    };
  }

  _proxyHttp(req, res) {
    if (!this.controller) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'no controller configured' }));
      return;
    }
    const transport = this.controller.protocol === 'https:' ? require('node:https') : http;
    const upstream = transport.request(this._upstreamOptions(req), (r) => {
      const headers = { ...r.headers, 'access-control-allow-origin': '*' };
      res.writeHead(r.statusCode || 502, headers);
      r.pipe(res);
    });
    upstream.on('error', (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'controller unreachable', detail: err.message }));
      } else res.destroy();
    });
    req.pipe(upstream);
  }

  /** Clash traffic/log/memory streams are websockets - forward the upgrade by hand. */
  _onUpgrade(req, socket, head) {
    if (!this.controller) { socket.destroy(); return; }
    const t = this.controller;
    const secure = t.protocol === 'https:';
    const upstream = secure
      ? require('node:tls').connect({ host: t.hostname, port: Number(t.port) || 443, servername: t.hostname, rejectUnauthorized: false })
      : net.connect(Number(t.port) || 80, t.hostname);
    const readyEvent = secure ? 'secureConnect' : 'connect';

    const headers = { ...req.headers };
    headers.host = t.host;
    if (this.secret) headers.authorization = `Bearer ${this.secret}`;
    else delete headers.authorization;

    const lines = [`${req.method} ${t.pathname.replace(/\/$/, '') + req.url} HTTP/1.1`];
    for (const [key, value] of Object.entries(headers)) {
      if (value === undefined) continue;
      lines.push(`${key}: ${Array.isArray(value) ? value.join(', ') : value}`);
    }
    const handshake = lines.join('\r\n') + '\r\n\r\n';

    const cleanup = () => {
      this.tunnels.delete(socket);
      this.tunnels.delete(upstream);
    };
    upstream.on(readyEvent, () => {
      upstream.write(handshake);
      if (head && head.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    const fail = () => { upstream.destroy(); socket.destroy(); cleanup(); };
    upstream.on('error', fail);
    socket.on('error', fail);
    socket.on('close', () => { upstream.destroy(); cleanup(); });
    upstream.on('close', () => { socket.destroy(); cleanup(); });
    this.tunnels.add(socket);
    this.tunnels.add(upstream);
  }
}

module.exports = { PanelServer };
