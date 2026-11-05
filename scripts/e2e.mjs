/**
 * Headless-ish end-to-end smoke test: launch the real Electron window with a
 * debugging port, drive the UI through CDP, and verify that the built-in
 * panel + mihomo core actually connect.
 *
 * Run: npm run e2e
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
const PORT = 9333;

// Keep the user's real preferences intact: restore settings.json afterwards.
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
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? '  OK  ' : ' FAIL '} ${name}${detail ? ' — ' + detail : ''}`);
};

async function getPage() {
  for (let i = 0; i < 30; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.url.includes('index.html'));
      if (page) return page;
    } catch { /* not ready */ }
    await sleep(400);
  }
  throw new Error('Electron 调试端口未就绪');
}

async function waitFor(expression, tries = 30) {
  for (let i = 0; i < tries; i++) {
    if (await evaluate(expression)) return true;
    await sleep(400);
  }
  return false;
}

let ws;
let evaluate;
try {
  const page = await getPage();
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  const pending = new Map();
  let seq = 0;
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
  evaluate = async (expression) => {
    const msg = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (msg.result?.exceptionDetails) throw new Error(msg.result.exceptionDetails.text);
    return msg.result?.result?.value;
  };

  await sleep(900);
  check('preload 暴露 bifrost API', await evaluate('typeof window.bifrost') === 'object');
  const iconDir = path.join(root, 'resources', 'icons');
  check('图标资源齐备（应用 + 托盘双态）',
    ['bifrost.png', 'bifrost.ico', 'tray.png', 'tray@2x.png', 'tray-idle.png', 'tray-idle@2x.png']
      .every((f) => fs.existsSync(path.join(iconDir, f))));
  const trayInfo = await evaluate("window.bifrost.invoke('tray:info')");
  check('系统托盘已启用（连接态 / 空闲态图标）',
    trayInfo.available === true && trayInfo.icons.active === true && trayInfo.icons.idle === true,
    JSON.stringify(trayInfo));
  const earlyCfg = await evaluate("window.bifrost.invoke('settings:get')");
  check('关闭窗口时最小化到托盘默认开启', earlyCfg.trayMinimize !== false);
  check('设置抽屉显示托盘状态',
    await evaluate("document.querySelector('#resTray').textContent") === '已启用');
  const strip = await evaluate("document.querySelector('#assetStrip').textContent");
  check('资源检测（Zashboard + mihomo）', strip.includes('✓ Zashboard') && strip.includes('✓ mihomo'), strip.trim());

  await evaluate("document.querySelector('#themeSeg [data-theme=light]').click()");
  check('默认浅色主题（Apple 风格）',
    await evaluate("document.documentElement.dataset.theme") === 'light' &&
    await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--page').trim()") === '#f5f5f7');
  await evaluate("document.querySelector('#themeSeg [data-theme=dark]').click()");
  check('深色主题可切换（非默认）',
    await evaluate("document.documentElement.dataset.theme") === 'dark' &&
    await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--page').trim()") === '#111113');
  await evaluate("document.querySelector('#themeSeg [data-theme=light]').click()");
  check('已移除顶部地址栏与底部工具栏',
    await evaluate("!document.querySelector('.status-bar') && !document.querySelector('.dock') && !document.querySelector('.sb-addr')"));

  // --- the title-bar brand IS the loading rainbow ring, spinning forever ---
  const ring = await evaluate(`(() => {
    const brand = document.querySelector('.tb-brand .spinner-brand');
    const loader = document.querySelector('#frameLoading .spinner');
    if (!brand || !loader) return null;
    const b = getComputedStyle(brand), l = getComputedStyle(loader);
    const colors = (s) => (String(s).match(/rgb\\([^)]+\\)/g) || []).join('|');
    const mask = (s) => String(s.maskImage || s.webkitMaskImage || '');
    return {
      gradient: b.backgroundImage.includes('conic-gradient') &&
                colors(b.backgroundImage) === colors(l.backgroundImage),
      mask: mask(b).includes('radial-gradient') && mask(b) === mask(l),
      name: b.animationName,
      count: b.animationIterationCount,
      rune: document.body.innerHTML.includes('ᛒ'),
    };
  })()`);
  check('标题栏品牌 = 加载彩虹圆环（符文 B 已移除）',
    ring?.gradient === true && ring?.mask === true && ring?.rune === false, JSON.stringify(ring));
  check('彩虹圆环无限旋转', ring?.name === 'spin' && ring?.count === 'infinite',
    `${ring?.name} / ${ring?.count}`);
  const spinA = await evaluate("document.querySelector('.spinner-brand').getAnimations()[0]?.currentTime ?? -1");
  await sleep(260);
  const spinB = await evaluate("document.querySelector('.spinner-brand').getAnimations()[0]?.currentTime ?? -1");
  check('圆环动画确实在持续推进', Number(spinB) > Number(spinA),
    `${Math.round(Number(spinA))}ms → ${Math.round(Number(spinB))}ms`);
  const bounds = await evaluate("({ w: innerWidth, h: innerHeight })");
  check('窗口尺寸足够，品牌与文字不被挤压', bounds.w >= 420 && bounds.h >= 700,
    `${bounds.w}×${bounds.h}`);

  await evaluate("document.querySelector('#startBtn').click()");
  check('首页 → 连接设置', await evaluate("document.querySelector('#viewSetup').classList.contains('active')") === true);

  // --- regression: a custom controller must be shown as the real target ---
  // 192.0.2.10 is an RFC 5737 documentation address, so no real LAN info lands in the repo.
  await evaluate("document.querySelector('#modeSeg [data-mode=panel]').click()");
  await evaluate("document.querySelector('#controllerInput').value = 'http://192.0.2.10:9090'; document.querySelector('#connectBtn').click()");
  check('自定义控制器连接进入工作区', await waitFor("document.querySelector('#viewWork').classList.contains('active')"));
  const shown = await evaluate("document.querySelector('#currentController').textContent");
  check('显示真实控制器地址而非 127.0.0.1',
    shown.includes('192.0.2.10:9090') && !shown.includes('127.0.0.1'), shown);
  const stored = await evaluate("window.bifrost.invoke('settings:get')");
  check('设置持久化真实地址', stored.controller === 'http://192.0.2.10:9090', stored.controller);
  check('工作区操作已收进标题栏',
    await evaluate("getComputedStyle(document.querySelector('#workTools')).display !== 'none'"));
  await evaluate("document.querySelector('#backBtn').click()");
  check('返回连接方式', await waitFor("document.querySelector('#viewSetup').classList.contains('active')"));

  await evaluate("document.querySelector('#modeSeg [data-mode=core]').click()");
  check('切换到内置内核模式', await evaluate("document.querySelector('.form[data-form=core]').classList.contains('hidden')") === false);

  await evaluate("document.querySelector('#connectBtn').click()");
  check('连接后进入工作区', await waitFor("document.querySelector('#viewWork').classList.contains('active')"));
  const status = await evaluate("window.bifrost.invoke('session:status')");
  check('面板服务器与内核同时运行', status.panel === true && status.core === true, JSON.stringify(status));
  const trayLive = await evaluate("window.bifrost.invoke('tray:info')");
  check('托盘状态随连接更新',
    trayLive.available === true && trayLive.status.connected === true && trayLive.status.core === true,
    JSON.stringify(trayLive.status));
  const addr = await evaluate("document.querySelector('#panelView').getAttribute('src')");
  check('Webview 指向自身面板服务器', /^http:\/\/127\.0\.0\.1:\d+\//.test(addr || ''), addr);

  await sleep(1500);
  const version = await evaluate(`(async () => {
    const r = await fetch(document.querySelector('#panelView').getAttribute('src') + 'version');
    return r.status;
  })()`);
  check('面板同源 API 代理可用', version === 200, 'HTTP ' + version);
} catch (err) {
  check('端到端流程', false, err.message);
} finally {
  // Quit gracefully so the tray icon and the mihomo child process are cleaned
  // up (mirrors the "退出 BIFROST" menu item), then force-kill as a fallback.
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
    const killer = spawn('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    killer.on('exit', resolve);
    killer.on('error', resolve);
  });
  const restore = () => {
    try {
      if (savedSettings) fs.writeFileSync(settingsFile, savedSettings);
      else fs.rmSync(settingsFile, { force: true });
    } catch { /* best effort */ }
  };
  restore();
  await sleep(600); // guard against a late window-bounds write on quit
  restore();
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
if (failed) process.exitCode = 1;
