/**
 * Capture the real app window (start / setup / connected dashboard / settings)
 * for review before packaging.
 * Run: npm run shot  ->  dist-out/preview-*.png
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electron = require('electron');
const PORT = 9334;

// The preview drives a real connection; keep the user's saved preferences intact.
const dataRoot = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const settingsFile = path.join(dataRoot, 'bifrost', 'settings.json');
const savedSettings = fs.existsSync(settingsFile) ? fs.readFileSync(settingsFile) : null;
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;

const app = spawn(electron, ['.', `--remote-debugging-port=${PORT}`], {
  cwd: root, env, stdio: 'ignore', windowsHide: false,
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function page() {
  for (let i = 0; i < 30; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const p = list.find((t) => t.type === 'page' && t.url.includes('index.html'));
      if (p) return p;
    } catch { /* wait */ }
    await sleep(400);
  }
  throw new Error('调试端口未就绪');
}

let ws;
try {
  const target = await page();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const pending = new Map();
  let id = 0;
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    const n = ++id;
    pending.set(n, resolve);
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  const evaluate = (expression) => send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  const shot = async (file) => {
    const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const out = path.join(root, 'dist-out', file);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, Buffer.from(r.result.data, 'base64'));
    console.log('截图 -> ' + out);
  };

  await sleep(1200);
  // Force the light theme for the preview without changing saved preferences.
  await evaluate("document.querySelector('#themeSeg [data-theme=light]').click()");
  await sleep(600);
  await shot('preview-home.png');

  // The dark palette is the default of the native-style theme. Drive the real
  // toggle so the sun/moon icon stays in sync with the palette.
  await evaluate("document.querySelector('#themeSeg [data-theme=dark]').click()");
  await sleep(600);
  await shot('preview-home-dark.png');
  await evaluate("document.querySelector('#themeSeg [data-theme=light]').click()");
  await sleep(600);

  await evaluate("document.querySelector('#startBtn').click()");
  await sleep(350);
  await shot('preview-setup.png');

  await evaluate("document.querySelector('#modeSeg [data-mode=core]').click(); document.querySelector('#connectBtn').click()");
  // Poll the webview's own DOM instead of guessing a fixed delay: the
  // dashboard is an SPA and its loading overlay can stay visible on a hash
  // redirect even after the page has painted.
  const painted = await evaluate(`(async () => {
    for (let i = 0; i < 60; i++) {
      try {
        const len = await document.querySelector('#panelView')
          .executeJavaScript('document.body.innerText.length');
        if (len > 40) return true;
      } catch { /* webview not attached yet */ }
      await new Promise(r => setTimeout(r, 300));
    }
    return false;
  })()`);
  console.log('面板已渲染：' + painted?.result?.result?.value);
  await evaluate("document.querySelector('#frameLoading').classList.add('done')");
  await sleep(900);
  await shot('preview-panel.png');

  await evaluate("document.querySelector('#settingsBtn').click()");
  await sleep(600);
  await shot('preview-settings.png');
} catch (err) {
  console.error('截图失败：' + err.message);
  process.exitCode = 1;
} finally {
  try {
    if (ws?.readyState === 1) {
      ws.send(JSON.stringify({
        id: 99999, method: 'Runtime.evaluate',
        params: { expression: "window.bifrost.invoke('app:quit')", returnByValue: true, awaitPromise: true },
      }));
    }
  } catch { /* page already gone */ }
  await sleep(1500);
  ws?.close();
  await new Promise((resolve) => {
    const k = spawn('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    k.on('exit', resolve);
    k.on('error', resolve);
  });
  // A quitting main process can still flush window bounds after the first
  // write, so restore twice to make sure previews never touch user prefs.
  const restore = () => {
    try {
      if (savedSettings) fs.writeFileSync(settingsFile, savedSettings);
      else fs.rmSync(settingsFile, { force: true });
    } catch { /* best effort */ }
  };
  restore();
  await sleep(600);
  restore();
}
