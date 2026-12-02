'use strict';

const { app, BrowserWindow, ipcMain, session, shell, dialog, nativeImage, nativeTheme } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const { dirs, ensureDir, coreBinary, dashboardIndex, packaged } = require('./paths');
const { settings } = require('./store');
const { PanelServer } = require('./panel-server');
const { CoreManager, probe } = require('./core-manager');
const { BifrostTray } = require('./tray');
const { startDevWatcher } = require('./dev-watcher');

// The title bar needs this much room before the brand and the window controls
// start squeezing each other. Saved sizes below it are clamped on startup.
const MIN_WIDTH = 420;
const MIN_HEIGHT = 700;

// E2E runs its own isolated instance. Keep its window hidden so it never
// steals focus or shows a second taskbar icon next to the live dev window.
const e2eMode = process.env.BIFROST_E2E === '1';

// Windows groups taskbar buttons and picks the taskbar icon by AppUserModelID.
// Without an explicit ID, the process falls back to electron.exe's default
// icon in dev / unpacked runs even though the BrowserWindow icon is custom.
// Windows also uses this ID verbatim as the notification's app name, so keep it
// human-friendly. Must be set before the window is created; identical in dev
// and packaged.
if (process.platform === 'win32') {
  app.setAppUserModelId('BIFROST');
}

let mainWindow = null;
let tray = null;
let isQuitting = false;
let remoteAuth = { origin: '', secret: '' };
let activeController = '';   // the real upstream address of the current session

const panel = new PanelServer({ dashboardDir: dirs.dashboard });
const core = new CoreManager({
  coreBinary: coreBinary(),
  defaultConfig: path.join(dirs.config, 'bifrost-default.yaml'),
  coreHome: dirs.coreHome,
  onLog: (line) => mainWindow?.webContents.send('core:log', line),
});

function log(line) {
  console.log('[bifrost] ' + line);
  mainWindow?.webContents.send('core:log', line);
}

function createWindow() {
  const saved = settings.get();
  const iconPath = path.join(dirs.resourceRoot, 'icons', 'bifrost.ico');
  const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : undefined;

  mainWindow = new BrowserWindow({
    width: Math.max(MIN_WIDTH, Number(saved.window.width) || 424),
    height: Math.max(MIN_HEIGHT, Number(saved.window.height) || 916),
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    frame: false,
    resizable: true,
    backgroundColor: (saved.theme === 'auto' ? nativeTheme.shouldUseDarkColors : saved.theme === 'dark')
      ? '#111113' : '#f5f5f7',
    title: 'BIFROST',
    icon,
    alwaysOnTop: saved.window.alwaysOnTop,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  });

  mainWindow.loadFile(path.join(dirs.renderer, 'index.html'));
  if (!e2eMode) {
    mainWindow.once('ready-to-show', () => mainWindow.show());
    // Safety net: on slow/cold starts `ready-to-show` can be missed, leaving
    // the app alive in the tray with no visible window at all.
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
        log('[window] ready-to-show 未触发，强制显示窗口');
        mainWindow.show();
      }
    }, 3000);
  }
  mainWindow.on('closed', () => { mainWindow = null; });
  // With the tray enabled, closing the window only hides it: the panel and
  // the mihomo core keep running in the background. "Exit" in the tray menu
  // is the only way to really quit (isQuitting bypasses this handler).
  mainWindow.on('close', (event) => {
    if (isQuitting || !tray?.available || settings.get().trayMinimize === false) return;
    event.preventDefault();
    mainWindow.hide();
    tray.notifyHidden();
    tray.refresh();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // The dashboard's session: inject the secret only for the explicitly chosen
  // remote host, never for arbitrary third-party requests.
  const panelSession = session.fromPartition('persist:bifrost-panel');
  panelSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  panelSession.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    const headers = { ...details.requestHeaders };
    if (remoteAuth.secret && details.url.startsWith(remoteAuth.origin)) {
      headers.Authorization = `Bearer ${remoteAuth.secret}`;
    }
    callback({ requestHeaders: headers });
  });

  mainWindow.on('resize', () => {
    if (!mainWindow) return;
    const [width, height] = mainWindow.getSize();
    settings.set({ window: { width, height } });
  });
}

function safeHttpUrl(raw) {
  let value = String(raw || '').trim();
  if (!value) throw new Error('请填写地址');
  if (!/^https?:\/\//i.test(value)) value = 'http://' + value;
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('仅支持 HTTP / HTTPS');
  return url;
}

/** Keep an optional path prefix (some gateways expose the API under a subpath). */
function normalizeController(raw) {
  const url = safeHttpUrl(raw);
  const prefix = url.pathname.replace(/\/$/, '');
  return url.origin + (prefix && prefix !== '/' ? prefix : '');
}

/** Resolve a session into the URL the webview should display. */
async function startSession(payload = {}) {
  const patch = { ...payload };
  if (Object.prototype.hasOwnProperty.call(patch, 'controller')) {
    const raw = String(patch.controller || '').trim();
    // An empty field must not wipe the saved controller (and must not show 127.0.0.1).
    if (!raw) delete patch.controller;
    else patch.controller = normalizeController(raw);
  }
  const cfg = settings.set(patch);
  const mode = payload.mode || cfg.mode;

  if (mode === 'remote') {
    const url = safeHttpUrl(payload.remoteUrl || cfg.remoteUrl);
    remoteAuth = { origin: url.origin, secret: payload.secret || settings.getSecret() };
    activeController = url.toString();
    return { kind: 'external', viewUrl: activeController, controller: activeController };
  }

  remoteAuth = { origin: '', secret: '' };
  if (mode === 'core') {
    if (cfg.coreAutoStart !== false) {
      const info = await core.start({ configPath: cfg.coreConfig });
      log('[panel] serving ' + dirs.dashboard);
      await panel.start({ controller: info.controller, secret: info.secret });
      activeController = info.controller;   // local core really is 127.0.0.1
      return { kind: 'builtin', viewUrl: panel.url, controller: activeController, core: true };
    }
    throw new Error('内置内核未启用');
  }

  // 'panel' - BIFROST hosts zashboard itself, API calls are proxied to any
  // running OpenClash / Clash Verge / mihomo external-controller.
  const secret = payload.secret || settings.getSecret();
  log('[panel] proxying -> ' + cfg.controller);
  await panel.start({ controller: cfg.controller, secret });
  activeController = cfg.controller;       // the user's address, not the local panel URL
  return { kind: 'builtin', viewUrl: panel.url, controller: activeController, core: core.running };
}

function trayStatus() {
  return {
    connected: panel.running || Boolean(activeController),
    controller: activeController || settings.get().controller,
    core: core.running,
  };
}

/** Tray actions need a live window (and a ready renderer) to drive the UI. */
function ensureWindow() {
  if (!mainWindow) createWindow();
  else {
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  }
  return mainWindow;
}

function sendTrayCommand(cmd) {
  const win = ensureWindow();
  if (!win) return;
  const send = () => {
    if (!win.isDestroyed()) win.webContents.send('tray:command', cmd);
  };
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', () => setTimeout(send, 220));
  } else send();
}

function resizeWindow(width, height) {
  if (!mainWindow) return;
  const w = Math.max(MIN_WIDTH, Number(width) || 424);
  const h = Math.max(MIN_HEIGHT, Number(height) || 916);
  mainWindow.setSize(w, h, true);
  settings.set({ window: { width: w, height: h } });
  tray?.refresh();
}

function registerIpc() {
  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('settings:set', (_e, patch) => settings.set(patch));

  ipcMain.handle('assets:status', () => ({
    dashboard: fs.existsSync(dashboardIndex()),
    dashboardPath: dirs.dashboard,
    core: core.available,
    corePath: coreBinary(),
    coreDir: dirs.core,
    configDir: dirs.config,
    userData: dirs.userData,
    packaged,
  }));

  ipcMain.handle('controller:probe', async (_e, { controller, secret } = {}) => {
    try {
      const target = normalizeController(controller || settings.get().controller);
      const ok = await probe(target, secret || settings.getSecret());
      return { ok };
    } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('session:start', async (_e, payload) => {
    try {
      const result = await startSession(payload);
      tray?.refresh();
      return { ok: true, ...result };
    }
    catch (err) { log('[session] ' + err.message); return { ok: false, error: err.message }; }
  });

  ipcMain.handle('session:stop', async () => {
    remoteAuth = { origin: '', secret: '' };
    activeController = '';
    await panel.stop();
    await core.stop();
    tray?.refresh();
    return { ok: true };
  });

  // Graceful quit (used by the tray menu and by automated tests): stops the
  // core, destroys the tray icon and lets before-quit do its cleanup.
  ipcMain.handle('app:quit', () => { isQuitting = true; app.quit(); return true; });

  ipcMain.handle('tray:info', () => ({
    ...(tray?.info() || { available: false, connected: false, controller: '', icons: {} }),
    status: trayStatus(),
    minimizeToTray: settings.get().trayMinimize !== false,
  }));

  ipcMain.handle('session:status', () => ({
    panel: panel.running,
    panelPort: panel.port,
    core: core.running,
    controller: activeController || core.info?.controller || panel.controller?.toString() || '',
  }));

  ipcMain.handle('core:stop', async () => { await core.stop(); return { ok: true }; });
  ipcMain.handle('core:version', async () => {
    if (!core.available) return '';
    try {
      const { execFileSync } = require('node:child_process');
      return execFileSync(coreBinary(), ['-v'], { timeout: 4000, windowsHide: true }).toString().trim();
    } catch { return ''; }
  });

  ipcMain.handle('app:pickConfig', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择 Ratatoskr / mihomo 配置文件',
      filters: [{ name: 'YAML', extensions: ['yaml', 'yml'] }],
      properties: ['openFile'],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('app:openPath', async (_e, target) => {
    if (typeof target !== 'string' || !fs.existsSync(target)) return false;
    await shell.openPath(target);
    return true;
  });
  ipcMain.handle('app:openExternal', async (_e, url) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return false;
    await shell.openExternal(url);
    return true;
  });

  ipcMain.handle('window:show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) createWindow();
    else { mainWindow.show(); mainWindow.focus(); }
    return true;
  });
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:maximize', () => {
    if (!mainWindow) return;
    mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
  });
  ipcMain.handle('window:alwaysOnTop', (_e, value) => {
    mainWindow?.setAlwaysOnTop(Boolean(value));
    settings.set({ window: { alwaysOnTop: Boolean(value) } });
    return Boolean(value);
  });
  ipcMain.handle('window:size', (_e, { width, height } = {}) => resizeWindow(width, height));
}

app.whenReady().then(() => {
  ensureDir(dirs.userData);
  registerIpc();
  createWindow();
  startDevWatcher(() => mainWindow, dirs.renderer);
  tray = new BifrostTray({
    iconDir: path.join(dirs.resourceRoot, 'icons'),
    getWindow: () => mainWindow,
    ensureWindow,
    store: settings,
    getStatus: trayStatus,
    dispatch: sendTrayCommand,
    openPath: (target) => shell.openPath(target),
    onQuit: () => { isQuitting = true; app.quit(); },
  });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) ensureWindow(); });
});

app.on('window-all-closed', () => {
  // A hidden tray window never reaches this point. If the user disabled
  // "minimize to tray", closing the window really should quit the app.
  if (process.platform === 'darwin') return;
  if (!tray?.available || settings.get().trayMinimize === false) app.quit();
});
app.on('before-quit', async (event) => {
  isQuitting = true;
  if (panel.running || core.running) {
    event.preventDefault();
    await panel.stop();
    await core.stop();
    app.quit();
    return;
  }
  tray?.destroy();
});
