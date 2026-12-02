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
// Never share the dev launcher's port: a collision makes the test drive the
// live dev window (and quit it at the end), hiding it in the tray.
const PORT = 9334;

// Use an isolated profile so the test never depends on (or damages) the
// user's real Chromium cache / DevTools locks from the desktop instance.
const testUserData = path.join(root, 'dist-out', 'e2e-user-data');
const settingsFile = path.join(testUserData, 'settings.json');
const savedSettings = fs.existsSync(settingsFile) ? fs.readFileSync(settingsFile) : null;

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;
delete env.BIFROST_DEV;
env.BIFROST_E2E = '1';

// The CDP endpoint is always on loopback. Some environments define HTTP_PROXY
// and Node's global fetch (undici) proxies loopback requests through it, which
// silently drops the connection. Force a direct, proxy-free HTTP GET instead.
import http from 'node:http';
const getJson = (url) => new Promise((resolve, reject) => {
  http.get(url, { host: '127.0.0.1', agent: false }, (res) => {
    let data = '';
    res.setEncoding('utf8');
    res.on('data', (c) => { data += c; });
    res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
  }).on('error', reject);
});

// A busy webview can stall Runtime.evaluate, so probe the panel from Node on
// loopback instead of through the renderer. Same endpoint, no renderer lock.
const httpStatus = (url) => new Promise((resolve) => {
  const req = http.get(url, { host: '127.0.0.1', agent: false }, (res) => {
    res.resume();
    resolve(res.statusCode);
  });
  req.setTimeout(10000, () => req.destroy());
  req.on('error', () => resolve(0));
});

const app = spawn(electron, ['.', `--remote-debugging-port=${PORT}`, `--user-data-dir=${testUserData}`], {
  cwd: root, env, stdio: 'ignore', windowsHide: false,
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? '  OK  ' : ' FAIL '} ${name}${detail ? ' — ' + detail : ''}`);
};

async function getPage() {
  for (let i = 0; i < 90; i++) {
    try {
      const list = await getJson(`http://127.0.0.1:${PORT}/json/list`);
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
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    const t = setTimeout(() => {
      pending.delete(id);
      reject(new Error('CDP 超时: ' + method));
    }, 60000);
    pending.set(id, (msg) => { clearTimeout(t); resolve(msg); });
    try { ws.send(JSON.stringify({ id, method, params })); }
    catch (err) { clearTimeout(t); pending.delete(id); reject(err); }
  });
  evaluate = async (expression) => {
    const msg = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (msg.result?.exceptionDetails) throw new Error(msg.result.exceptionDetails.text);
    return msg.result?.result?.value;
  };
  const moveMouse = (x, y) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });

  // CDP may attach while the window is still on its initial about:blank
  // target; wait until the renderer has actually finished booting before
  // asserting on the DOM. This also avoids the fixed-sleep race on cold cache.
  await send('Page.enable');
  for (let i = 0; i < 120; i++) {
    try {
      const ready = await evaluate(
        "document.readyState === 'complete' && typeof window.BIFROST_ICONS === 'object' && " +
        "document.querySelectorAll('[data-icon] > svg.ui-icon').length > 0"
      );
      if (ready) break;
    } catch { /* context may be swapping during navigation */ }
    await sleep(250);
  }
  check('preload 暴露 bifrost API', await evaluate('typeof window.bifrost') === 'object');
  check('统一线性图标已渲染标题栏与模式卡片',
    await evaluate("document.querySelectorAll('[data-icon] > svg.ui-icon').length") >= 12);
  const glyphCheck = await evaluate(`(() => {
    const svgs = [...document.querySelectorAll('svg.ui-icon')];
    const coloured = svgs.filter((s) => getComputedStyle(s).fill !== 'none');
    const emoji = document.querySelectorAll('[data-emoji]:not(.emoji-retired)').length;
    return { svgs: svgs.length, coloured: coloured.length, emoji };
  })()`);
  check('全站单色线性图标，无彩色 emoji',
    glyphCheck.svgs >= 12 && glyphCheck.coloured === 0 && glyphCheck.emoji === 0,
    JSON.stringify(glyphCheck));
  check('置顶按钮改用线性图钉图标',
    await evaluate("document.querySelector('#pinBtn svg.ui-icon') !== null") &&
    await evaluate("document.querySelector('#pinBtn [data-emoji]')") === null);
  const toolIcons = await evaluate(`['back', 'reload', 'settings'].map((k) => {
    const el = document.querySelector('#workTools [data-icon=' + k + ']');
    const svg = el?.querySelector('svg.ui-icon');
    return { k, svg: Boolean(svg), fill: svg ? getComputedStyle(svg).fill : '',
      stroke: svg ? getComputedStyle(svg).stroke : '' };
  })`);
  check('工作区工具按钮用统一的线性矢量图标',
    toolIcons.every((i) => i.svg && i.fill === 'none'),
    JSON.stringify(toolIcons));
  check('预设窗口尺寸入口已移除',
    await evaluate("!document.querySelector('#widthBtn') && !document.querySelector('#sizeSeg')"));
  check('视图入场改为克制的淡入',
    await evaluate("getComputedStyle(document.querySelector('#viewHome')).animationName") === 'fadeIn');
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
  check('资源检测（Zashboard + mihomo）',
    strip.includes('Zashboard') && strip.includes('mihomo'), strip.trim());

  // The palette swap runs inside a circular View Transition, so wait for the
  // reveal to settle before reading the applied tokens / animation timeline.
  const setTheme = async (name) => {
    await evaluate(`document.querySelector('#themeSeg [data-theme=${name}]').click()`);
    await sleep(1200);
  };
  const themeIconState = () => evaluate(`(() => {
    const sun = document.querySelector('.theme-icon .theme-icon-sun');
    const moon = document.querySelector('.theme-icon .theme-icon-moon');
    return { sun: getComputedStyle(sun).opacity, moon: getComputedStyle(moon).opacity };
  })()`);
  await setTheme('light');
  check('浅色主题（中性灰底）',
    await evaluate("document.documentElement.dataset.theme") === 'light' &&
    await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--page').trim()") === '#f5f5f7');
  const lightIcon = await themeIconState();
  check('浅色显示月亮（点击切深色）', lightIcon.sun === '0' && lightIcon.moon === '1', JSON.stringify(lightIcon));
  await setTheme('dark');
  check('深色主题（默认 · 深灰底）',
    await evaluate("document.documentElement.dataset.theme") === 'dark' &&
    await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--page').trim()") === '#16181c');
  const darkIcon = await themeIconState();
  check('深色显示太阳（点击切浅色）', darkIcon.sun === '1' && darkIcon.moon === '0', JSON.stringify(darkIcon));
  await setTheme('light');
  check('已移除顶部地址栏与底部工具栏',
    await evaluate("!document.querySelector('.status-bar') && !document.querySelector('.dock') && !document.querySelector('.sb-addr')"));

  // --- signature rainbow accents, kept restrained and continuously animated ---
  const chrome = await evaluate(`(() => {
    const ring = document.querySelector('.tb-brand .brand-ring');
    const rs = ring ? getComputedStyle(ring) : null;
    const mini = document.querySelector('.version-chip .mini-ring');
    const loader = document.querySelector('#frameLoading .spinner.rainbow-ring');
    const arc = document.querySelector('.status-arc .arc-light');
    const edge = document.querySelector('.rainbow-edge');
    const anim = (el) => el ? getComputedStyle(el).animationName : '';
    const iter = (el) => el ? getComputedStyle(el).animationIterationCount : '';
    return {
      ring: Boolean(ring), conic: rs ? rs.backgroundImage.includes('conic-gradient') : false,
      ringAnim: anim(ring), ringIter: iter(ring),
      mini: Boolean(mini), loader: Boolean(loader),
      arcAnim: anim(arc), edgeAnim: anim(edge),
      rune: document.body.innerHTML.includes('ᛒ'),
    };
  })()`);
  check('品牌彩虹环持续旋转（无符文）',
    chrome.ring === true && chrome.conic === true && chrome.ringAnim === 'spin' &&
    chrome.ringIter === 'infinite' && chrome.rune === false, JSON.stringify(chrome));
  check('顶部彩线 / 版本迷你环 / 加载环 / 流动弧线齐备',
    chrome.mini === true && chrome.loader === true && chrome.arcAnim === 'arcFlow' &&
    chrome.edgeAnim === 'marquee', JSON.stringify(chrome));
  check('玻璃卡片质感已启用',
    await evaluate("document.querySelectorAll('.glass').length") >= 6);
  const bounds = await evaluate("({ w: innerWidth, h: innerHeight })");
  check('窗口尺寸足够，品牌与文字不被挤压', bounds.w >= 420 && bounds.h >= 700,
    `${bounds.w}×${bounds.h}`);
  const statusLayout = await evaluate(`(() => {
    const card = document.querySelector('.status-card').getBoundingClientRect();
    const led = document.querySelector('#homeLed').getBoundingClientRect();
    const text = document.querySelector('.status-text').getBoundingClientRect();
    const foot = document.querySelector('.status-foot').getBoundingClientRect();
    return {
      ledInside: led.top >= card.top && led.bottom <= card.bottom,
      noOverlap: led.right <= text.left + 1,
      footInside: foot.bottom <= card.bottom + 1 && foot.top > text.top,
      textFits: text.right <= card.right + 1,
    };
  })()`);
  check('状态卡布局不重叠、不溢出',
    statusLayout.ledInside && statusLayout.noOverlap && statusLayout.footInside && statusLayout.textFits,
    JSON.stringify(statusLayout));
  const btnBefore = await evaluate(`(() => {
    const r = document.querySelector('#startBtn').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
  })()`);
  await moveMouse(btnBefore.x, btnBefore.y);
  await sleep(260);
  const btnAfter = await evaluate(`(() => {
    const r = document.querySelector('#startBtn').getBoundingClientRect();
    return { w: r.width, h: r.height };
  })()`);
  await moveMouse(1, 1);
  check('按钮悬停只变色、不改变尺寸',
    Math.abs(btnAfter.w - btnBefore.w) < .5 && Math.abs(btnAfter.h - btnBefore.h) < .5,
    `${btnBefore.w}×${btnBefore.h} → ${btnAfter.w}×${btnAfter.h}`);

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
  // Booting the bundled mihomo core + webview is heavy on a constrained host.
  // Give the renderer a moment before issuing further CDP commands.
  await sleep(3000);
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
  const version = await httpStatus(addr.replace(/\/$/, '') + '/version');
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
