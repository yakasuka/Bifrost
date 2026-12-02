/**
 * Dev launcher for BIFROST.
 *
 * Starts the real Electron window with BIFROST_DEV=1 so the main process
 * live-reloads renderer edits via webContents.reload() (see dev-watcher.js).
 * This launcher additionally watches src/main and restarts the whole app on
 * main-process edits. No CDP/WebSocket needed for renderer reloads.
 *
 * IDE terminals often inject ELECTRON_RUN_AS_NODE / NODE_OPTIONS, which make
 * electron.exe behave like plain Node; strip them before spawning.
 *
 * Run: npm run dev
 */
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electron = require('electron');
const logFile = path.join(root, 'dist-out', 'dev.log');

// On Windows, spawn a copy of electron.exe stamped with BIFROST's own icon so
// the taskbar shows BIFROST instead of Electron's default. Rebuilt only when
// needed (see make-dev-exe.mjs); non-Windows keeps using electron directly.
let launcher = electron;
if (process.platform === 'win32') {
  const devExe = path.join(path.dirname(electron), 'bifrost-dev.exe');
  const prep = spawnSync(process.execPath, [path.join(root, 'scripts', 'make-dev-exe.mjs')], {
    cwd: root, encoding: 'utf8',
  });
  if (prep.status !== 0) {
    console.error('[dev] 生成带图标的 dev exe 失败：\n' + (prep.stderr || prep.stdout || ''));
  } else if (fs.existsSync(devExe)) {
    launcher = devExe;
    console.log(prep.stdout?.trim() || '');
  }
}

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;
env.BIFROST_DEV = '1';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = () => new Date().toLocaleTimeString('zh-CN', { hour12: false });

function log(line) {
  const text = `[dev ${stamp()}] ${line}`;
  console.log(text);
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.appendFileSync(logFile, text + '\n');
  } catch { /* logging is best-effort */ }
}

const mainDir = path.join(root, 'src', 'main');

function snapshot() {
  const map = new Map();
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) walk(full);
      else map.set(full, st.mtimeMs);
    }
  };
  walk(mainDir);
  return map;
}

let child = null;
let restarting = false;
let timer = null;

const devUserData = path.join(root, 'dist-out', 'dev-user-data');

function launch() {
  log('启动 Electron（热重载开发模式）…');
  // Isolated user data keeps the dev window free of stale browser state
  // (cache, DevTools locks) left behind by repeated hard kills.
  child = spawn(launcher, ['.', `--user-data-dir=${devUserData}`, '--remote-debugging-port=9333'], {
    cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false,
  });
  child.stdout?.on('data', (d) => {
    const s = d.toString().trim();
    if (s) log('app: ' + s);
  });
  child.stderr?.on('data', (d) => {
    const s = d.toString().trim();
    if (s) log('app: ' + s);
  });
  child.on('exit', (code, signal) => {
    if (restarting) return;
    log(`应用已退出（${code ?? signal}），dev 服务停止。`);
    if (timer) clearInterval(timer);
    process.exit(0);
  });
}

function stop() {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    restarting = true;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      restarting = false;
      resolve();
    };
    child.once('exit', finish);
    // Windows keeps GPU/renderer children alive after a plain child.kill(),
    // so rapid restarts can leave two main processes (and two taskbar icons).
    if (process.platform === 'win32' && child.pid) {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore', windowsHide: true,
      });
      killer.on('error', () => child.kill());
    } else {
      child.kill();
    }
    setTimeout(finish, 3000);
  });
}

try { fs.writeFileSync(logFile, ''); } catch { /* ignore */ }
let prev = snapshot();
launch();

log('热重载已启用：');
log('  · 改 src/renderer 下的样式 / 页面 / 脚本 → 窗口自动刷新');
log('  · 改 src/main 下的主进程代码 → 应用自动重启');
log('日志同时写入 dist-out/dev.log；按 Ctrl+C 退出。');

// Serialise restarts: rapid file saves must not overlap two stop/launch pairs.
let restartChain = Promise.resolve();

timer = setInterval(() => {
  let now;
  try { now = snapshot(); } catch { return; }
  let changed = false;
  for (const [file, mtime] of now) {
    if (!prev.has(file) || prev.get(file) !== mtime) { changed = true; break; }
  }
  if (!changed) {
    for (const file of prev.keys()) if (!now.has(file)) { changed = true; break; }
  }
  prev = now;
  if (!changed) return;
  log('检测到主进程改动，重启应用…');
  restartChain = restartChain.then(async () => {
    await stop();
    launch();
  });
}, 400);

process.on('SIGINT', () => { clearInterval(timer); stop().finally(() => process.exit(0)); });
process.on('SIGTERM', () => { clearInterval(timer); stop().finally(() => process.exit(0)); });
