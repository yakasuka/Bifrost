/**
 * Verifies the two pieces that make BIFROST work without launching Electron:
 *   1. the local panel server serves zashboard and proxies Clash API + websocket
 *      with the secret injected in the main process
 *   2. the mihomo sidecar starts, exposes a private controller, and stops cleanly
 *
 * Run: npm run selftest
 */
import http from 'node:http';
import os from 'node:os';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { PanelServer } = require('../src/main/panel-server.js');
const { CoreManager } = require('../src/main/core-manager.js');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? '  OK  ' : ' FAIL '} ${name}${detail ? ' — ' + detail : ''}`);
};

function wsFrame(text) {
  const payload = Buffer.from(text);
  const head = payload.length < 126 ? Buffer.from([0x81, payload.length]) : null;
  if (!head) throw new Error('test payload too long');
  return Buffer.concat([head, payload]);
}

// ---- fake Clash external-controller ----
const controller = http.createServer((req, res) => {
  if (req.url.startsWith('/version')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ version: 'fake-core', auth: req.headers.authorization || '' }));
    return;
  }
  res.writeHead(404);
  res.end();
});
controller.on('upgrade', (req, socket) => {
  const accept = crypto.createHash('sha1')
    .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.write(wsFrame('auth:' + (req.headers.authorization || '')));
});
await new Promise((r) => controller.listen(0, '127.0.0.1', r));
const controllerUrl = `http://127.0.0.1:${controller.address().port}`;

const panel = new PanelServer({ dashboardDir: path.join(root, 'resources', 'dashboard') });
const { url } = await panel.start({ controller: controllerUrl, secret: 's3cr3t' });
console.log(`\npanel server: ${url}  ->  ${controllerUrl}\n`);

try {
  const indexRes = await fetch(url);
  const index = await indexRes.text();
  check('静态托管 zashboard index.html', indexRes.status === 200 && index.includes('zashboard'));

  const asset = fs.readdirSync(path.join(root, 'resources', 'dashboard', 'assets')).find((f) => f.endsWith('.js'));
  const assetRes = await fetch(url + 'assets/' + asset);
  check('静态资源 /assets/*.js', assetRes.status === 200 && /javascript/.test(assetRes.headers.get('content-type') || ''));
  assetRes.body?.cancel();

  const version = await (await fetch(url + 'version')).json();
  check('Clash API 反向代理 + 主进程注入 secret', version.version === 'fake-core' && version.auth === 'Bearer s3cr3t', JSON.stringify(version));

  const wsResult = await new Promise((resolve) => {
    const ws = new WebSocket(url.replace('http', 'ws') + 'traffic');
    const timer = setTimeout(() => { ws.close(); resolve('timeout'); }, 4000);
    ws.onmessage = (ev) => { clearTimeout(timer); ws.close(); resolve(String(ev.data)); };
    ws.onerror = () => { clearTimeout(timer); resolve('error'); };
  });
  check('WebSocket 隧道（/traffic）带鉴权', wsResult === 'auth:Bearer s3cr3t', wsResult);
} finally {
  await panel.stop();
}

// ---- real mihomo sidecar ----
const binary = path.join(root, 'resources', 'core', process.platform === 'win32' ? 'mihomo.exe' : 'mihomo');
if (fs.existsSync(binary)) {
  const core = new CoreManager({
    coreBinary: binary,
    defaultConfig: path.join(root, 'resources', 'config', 'bifrost-default.yaml'),
    coreHome: path.join(os.tmpdir(), 'bifrost-selftest-core'),
    onLog: () => {},
  });
  console.log('');
  try {
    const info = await core.start({});
    check('mihomo 内核启动并暴露控制器', Boolean(info.controller && info.secret), info.controller);
    const versionRes = await fetch(info.controller + '/version', { headers: { Authorization: `Bearer ${info.secret}` } });
    const versionJson = await versionRes.json();
    check('内核控制器鉴权可用', versionRes.status === 200 && Boolean(versionJson.version), versionJson.version || String(versionRes.status));
  } catch (err) {
    check('mihomo 内核启动', false, err.message);
  } finally {
    await core.stop();
    check('内核进程已停止', !core.running);
    for (const name of ['bifrost-runtime.yaml', 'bifrost-config.yaml', 'cache.db']) {
      const p = path.join(core.coreHome, name);
      if (fs.existsSync(p)) fs.rmSync(p, { force: true });
    }
  }
} else {
  console.log('\n  SKIP  mihomo 内核未安装（npm run fetch:core）');
}

// ---- icon set: derived from the Yggdrasil rainbow-sheep artwork ----
function readPng(file) {
  const buf = fs.readFileSync(file);
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  let off = 8;
  const parts = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    if (type === 'IDAT') parts.push(buf.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts));
  return {
    w, h,
    // our encoder writes filter byte 0 for every scanline
    px(x, y) {
      const i = y * (w * 4 + 1) + 1 + x * 4;
      return [raw[i], raw[i + 1], raw[i + 2], raw[i + 3]];
    },
  };
}
const saturation = (c) => Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3));
const iconDir = path.join(root, 'resources', 'icons');
const sourceIcon = path.join(iconDir, 'bifrost-source.png');
if (fs.existsSync(sourceIcon) && fs.existsSync(path.join(iconDir, 'bifrost.png'))) {
  const src = fs.readFileSync(sourceIcon);
  const app = fs.readFileSync(path.join(iconDir, 'bifrost.png'));
  check('应用图标 = Yggdrasil 彩虹小羊源图（512×512）',
    src.equals(app) && app.readUInt32BE(16) === 512 && app.readUInt32BE(20) === 512);

  const ico = fs.readFileSync(path.join(iconDir, 'bifrost.ico'));
  const count = ico.readUInt16LE(4);
  const sizes = Array.from({ length: count }, (_, i) => ico[6 + 16 * i] || 256);
  check('ICO 多尺寸（16 → 256）', count === 7 && sizes.join(',') === '16,24,32,48,64,128,256', sizes.join(','));

  // Peek into the 256px ICO DIB (BGRA, bottom-up) to prove it holds real art.
  const big = sizes.indexOf(256);
  const off = ico.readUInt32LE(6 + 16 * big + 12);
  const iw = ico.readInt32LE(off + 4);
  const p = off + 40 + ((iw - 1 - 20) * iw + 128) * 4;
  const stripe = [ico[p + 2], ico[p + 1], ico[p], ico[p + 3]]; // BGRA → RGBA
  check('ICO 256 条目含彩色像素（可被 Windows 读取）',
    iw === 256 && stripe[3] > 200 && saturation(stripe) > 50, stripe.join(','));

  const small = readPng(path.join(iconDir, 'tray.png'));
  const active = readPng(path.join(iconDir, 'tray@2x.png'));
  const idle = readPng(path.join(iconDir, 'tray-idle@2x.png'));
  const top = active.px(16, 2);
  const bottom = active.px(16, 28);
  const delta = Math.abs(top[0] - bottom[0]) + Math.abs(top[1] - bottom[1]) + Math.abs(top[2] - bottom[2]);
  check('托盘彩色态保留彩虹条纹与羊脸层次',
    small.w === 16 && active.w === 32 && saturation(top) > 60 && delta > 80,
    `top=${top.join(',')} bottom=${bottom.join(',')}`);
  check('托盘空闲态为灰化半透明版本',
    idle.w === 32 && saturation(top) > saturation(idle.px(16, 2)) + 60 &&
    idle.px(16, 2)[3] < top[3],
    `sat ${saturation(top)} → ${saturation(idle.px(16, 2))}`);
} else {
  check('图标资源存在（npm run icon）', false);
}

// ---- static renderer checks: endless loading ring + roomy window ----
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src', 'renderer', 'styles.css'), 'utf8');
const mainSrc = fs.readFileSync(path.join(root, 'src', 'main', 'main.js'), 'utf8');
check('标题栏复用加载彩虹圆环（符文 B 已移除）',
  /class="spinner spinner-brand"/.test(html) && !html.includes('brand-mark') && !html.includes('ᛒ'));
check('圆环为无限循环动画（一直转）',
  /animation:\s*spin\s+var\(--spin-speed,\s*1\.3s\)\s+linear\s+infinite/.test(css) &&
  /\.spinner-brand\s*\{[^}]*--spin-speed:/s.test(css));
check('窗口尺寸钳制到 420×700 以上',
  /const MIN_WIDTH = 420/.test(mainSrc) && /minWidth: MIN_WIDTH/.test(mainSrc) &&
  /Math\.max\(MIN_WIDTH, Number\(saved\.window\.width\)/.test(mainSrc));

controller.close();
controller.closeAllConnections?.();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) process.exitCode = 1;
