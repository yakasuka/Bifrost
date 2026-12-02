'use strict';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const api = window.bifrost.invoke;

const state = {
  mode: 'panel',
  settings: {},
  assets: {},
  session: null,
  logs: [],
  loadTimer: null,
};

function show(view) {
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === view));
  document.body.dataset.view = view;
}

function setState(text, kind = '') {
  $('#tbState').textContent = text;
  $('#tbDot').className = 'dot' + (kind ? ' ' + kind : '');
  $('#homeState').textContent = text;
  $('#homeLed').className = 'status-led' + (kind === 'live' ? ' live' : kind === 'warn' ? ' warn' : '');
}

// An explicit choice wins, otherwise follow the OS colour scheme.
const systemLight = matchMedia('(prefers-color-scheme: light)');
function resolveTheme(pref) {
  if (pref === 'light' || pref === 'dark') return pref;
  return systemLight.matches ? 'light' : 'dark';
}

function applyTheme(pref, persist = false, options = {}) {
  const value = resolveTheme(pref);
  const change = () => {
    document.documentElement.dataset.theme = value;
    $$('#themeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.theme === pref));
    const next = value === 'light' ? '浅色' : '深色';
    $('#themeToggle').title = '切换到' + next + '模式';
    $('#themeToggle').setAttribute('aria-label', '切换到' + next + '模式');
    state.settings.theme = pref;
  };
  if (options.animate && window.BIFROST_THEME_TRANSITION) {
    window.BIFROST_THEME_TRANSITION.reveal(change, options.origin);
  } else {
    change();
  }
  if (persist) api('settings:set', { theme: pref });
}

function log(line) {
  state.logs.push(String(line));
  if (state.logs.length > 80) state.logs.shift();
  $('#coreLogs').textContent = state.logs.join('\n');
  $('#coreLogs').scrollTop = $('#coreLogs').scrollHeight;
}

/** Specular highlight on the glass surfaces. Painted ONCE on pointerover —
 *  not on every pointermove — so hovering never starts a repaint loop that
 *  reads as a flicker under Electron. Colour/shadow still animate smoothly. */
function bindGlass() {
  const surfaces = '.glass, .mode-row, .group, .notice';
  let current = null;
  const paint = (el, x, y) => {
    if (!el || !el.isConnected) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    el.style.setProperty('--glass-x', Math.max(0, Math.min(1, (x - r.left) / r.width)).toFixed(4));
    el.style.setProperty('--glass-y', Math.max(0, Math.min(1, (y - r.top) / r.height)).toFixed(4));
  };
  document.addEventListener('pointerover', (e) => {
    const target = e.target instanceof Element ? e.target.closest(surfaces) : null;
    if (target === current) return;
    if (current) current.style.setProperty('--glass-lit', '0');
    current = target;
    if (current) {
      paint(current, e.clientX, e.clientY);
      current.style.setProperty('--glass-lit', '1');
    }
  }, { passive: true });
  document.addEventListener('pointerleave', () => {
    if (current) current.style.setProperty('--glass-lit', '0');
    current = null;
  });
}

async function refreshAssets() {
  const assets = await api('assets:status');
  state.assets = assets;
  const ver = await api('core:version');
  const strip = $('#assetStrip');
  strip.innerHTML = '';
  const add = (icon, label, ready) => {
    const el = document.createElement('span');
    el.className = 'asset ' + (ready ? 'ready' : 'missing');
    el.innerHTML = '<span data-icon="' + icon + '"></span>';
    el.append(document.createTextNode(label));
    strip.appendChild(el);
  };
  add('dashboard', 'Zashboard 面板', assets.dashboard);
  add('core', 'mihomo 内核', assets.core);
  window.BIFROST_ICONS.paint(strip);
  $('#resDashboard').textContent = assets.dashboard ? '已内置' : '未安装';
  $('#resDashboard').className = assets.dashboard ? 'ok' : 'bad';
  $('#resCore').textContent = assets.core ? '已内置' : '未安装';
  $('#resCore').className = assets.core ? 'ok' : 'bad';
  $('#resCoreVer').textContent = ver || (assets.core ? '未知' : '—');
  $('#resCoreVer').className = assets.core ? 'ok' : 'bad';
  const tray = await api('tray:info');
  $('#resTray').textContent = tray.available ? '已启用' : '不可用';
  $('#resTray').className = tray.available ? 'ok' : 'bad';
}

function syncForm() {
  $$('#modeSeg button').forEach((b) => b.classList.toggle('active', b.dataset.mode === state.mode));
  $$('.form').forEach((f) => f.classList.toggle('hidden', f.dataset.form !== state.mode));
  $('#connectLabel').textContent =
    state.mode === 'core' ? '启动内核并连接' : state.mode === 'remote' ? '打开面板' : '建立连接';
  $('#connectError').textContent = '';
}

function openDrawer(open) {
  $('#settingsDrawer').classList.toggle('open', open);
  $('#drawerMask').classList.toggle('hidden', !open);
  if (open) $('#trayMinimizeSwitch').checked = state.settings.trayMinimize !== false;
}

/** Commands sent from the tray menu reuse the existing UI actions so the
 *  window, the tray status and the session always stay in sync. */
async function handleTrayCommand(cmd) {
  if (cmd === 'connect') {
    if (state.session) { show('viewWork'); return; }
    show('viewSetup');
    syncForm();
    await connect();
  } else if (cmd === 'disconnect') {
    if (state.session) await goBack();
    else { show('viewSetup'); syncForm(); }
  } else if (cmd === 'reload') {
    if (!state.session) return;
    beginLoading();
    $('#panelView').reload();
  } else if (cmd === 'sync') {
    const s = await api('settings:get');
    state.settings = s;
    $('#trayMinimizeSwitch').checked = s.trayMinimize !== false;
    $('#onTopSwitch').checked = Boolean(s.window.alwaysOnTop);
    applyTheme(s.theme || 'auto');
  }
}

/** The address shown anywhere in the UI is the real controller / remote URL,
 *  never the local 127.0.0.1 address of BIFROST's own panel server. */
function updateConnectionInfo(result) {
  const target = result?.controller || '';
  const kind = result?.kind === 'external' ? '外部面板' : result?.core ? '内置内核' : '自身面板';
  $('#currentController').textContent = target || '—';
  $('#currentController').title = target || '';
  $('#currentKind').textContent = target ? kind : '—';
  $('#statePill').title = target ? `${kind} · ${target}` : '尚未连接';
  if (target) $('#homeTarget').textContent = target;
}

function beginLoading() {
  $('#frameLoading').classList.remove('done');
  clearTimeout(state.loadTimer);
  state.loadTimer = setTimeout(() => $('#frameLoading').classList.add('done'), 12000);
}
function endLoading() {
  clearTimeout(state.loadTimer);
  setTimeout(() => $('#frameLoading').classList.add('done'), 250);
}

async function connect() {
  const btn = $('#connectBtn');
  btn.disabled = true;
  $('#connectError').textContent = '';
  const payload = {
    mode: state.mode,
    controller: $('#controllerInput').value.trim(),
    remoteUrl: $('#remoteInput').value.trim(),
    coreConfig: state.settings.coreConfig || '',
  };
  const secret = $('#secretInput').value;
  if (secret) payload.secret = secret;

  setState('连接中…', 'warn');
  try {
    const result = await api('session:start', payload);
    if (!result.ok) throw new Error(result.error || '连接失败');
    state.session = result;
    await api('settings:set', { mode: state.mode });

    updateConnectionInfo(result);
    if (state.mode === 'panel' && result.controller) {
      $('#controllerInput').value = result.controller;
      state.settings.controller = result.controller;
    }
    setState(result.core ? '内核运行中' : '已连接', 'live');
    show('viewWork');
    beginLoading();
    $('#panelView').src = result.viewUrl;
  } catch (err) {
    $('#connectError').textContent = err.message || String(err);
    setState('连接失败');
  } finally {
    btn.disabled = false;
  }
}

async function goBack() {
  openDrawer(false);
  await api('session:stop');
  state.session = null;
  $('#panelView').src = 'about:blank';
  setState('未连接');
  $('#homeTarget').textContent = '选择一种方式接入网络';
  updateConnectionInfo(null);
  show('viewSetup');
  syncForm();
}

function bind() {
  // ---- title bar ----
  $('#minBtn').addEventListener('click', () => api('window:minimize'));
  $('#closeBtn').addEventListener('click', () => api('window:close'));
  $('#pinBtn').addEventListener('click', async () => {
    const next = !$('#pinBtn').classList.contains('active');
    await api('window:alwaysOnTop', next);
    $('#pinBtn').classList.toggle('active', next);
    $('#onTopSwitch').checked = next;
  });

  // ---- home / setup ----
  $('#startBtn').addEventListener('click', () => { show('viewSetup'); syncForm(); });
  $('#backHome').addEventListener('click', () => show('viewHome'));
  $$('#homeModeList .mode-row').forEach((row) => row.addEventListener('click', () => {
    state.mode = row.dataset.mode;
    show('viewSetup');
    syncForm();
  }));
  $$('#modeSeg button').forEach((tab) => tab.addEventListener('click', () => {
    state.mode = tab.dataset.mode;
    syncForm();
  }));
  $('#connectBtn').addEventListener('click', connect);

  $('#probeBtn').addEventListener('click', async () => {
    const note = $('#probeNote');
    note.className = 'form-note';
    note.textContent = '正在探测…';
    const secret = $('#secretInput').value;
    const res = await api('controller:probe', {
      controller: $('#controllerInput').value.trim(),
      ...(secret ? { secret } : {}),
    });
    note.className = 'form-note ' + (res.ok ? 'ok' : 'bad');
    note.textContent = res.ok
      ? '控制器可达，可以连接'
      : '无法连接：' + (res.error || '请检查地址与密钥');
  });

  $('#pickConfigBtn').addEventListener('click', async () => {
    const picked = await api('app:pickConfig');
    if (!picked) return;
    await api('settings:set', { coreConfig: picked });
    state.settings.coreConfig = picked;
    $('#coreConfigLabel').textContent = picked.split(/[\\/]/).pop();
    $('#coreNote').className = 'form-note ok';
    $('#coreNote').textContent = '已选择：' + picked;
  });
  $('#resetConfigBtn').addEventListener('click', async () => {
    await api('settings:set', { coreConfig: '' });
    state.settings.coreConfig = '';
    $('#coreConfigLabel').textContent = '内置默认配置';
    $('#coreNote').className = 'form-note';
    $('#coreNote').textContent = '已恢复默认配置';
  });

  // ---- workspace ----
  const reload = () => { beginLoading(); $('#panelView').reload(); };
  $('#backBtn').addEventListener('click', goBack);
  $('#reloadBtn').addEventListener('click', reload);
  $('#settingsBtn').addEventListener('click', () => openDrawer(true));

  const view = $('#panelView');
  view.addEventListener('did-start-loading', beginLoading);
  view.addEventListener('did-stop-loading', endLoading);
  view.addEventListener('did-fail-load', (e) => {
    if (e.errorCode === -3) return;
    endLoading();
    $('#connectError').textContent = '面板加载失败（' + e.errorDescription + '）';
  });

  // ---- settings sheet ----
  $('#closeDrawer').addEventListener('click', () => openDrawer(false));
  $('#drawerMask').addEventListener('click', () => openDrawer(false));
  $('#disconnectBtn').addEventListener('click', goBack);
  $$('#themeSeg button').forEach((b) => b.addEventListener('click',
    () => applyTheme(b.dataset.theme, true, { origin: b, animate: true })));
  $('#themeToggle').addEventListener('click', (e) => {
    const next = resolveTheme(state.settings.theme) === 'light' ? 'dark' : 'light';
    applyTheme(next, true, { origin: e.currentTarget, animate: true });
  });
  systemLight.addEventListener('change', () => {
    if (state.settings.theme === 'auto') applyTheme('auto');
  });
  $('#onTopSwitch').addEventListener('change', async (e) => {
    await api('window:alwaysOnTop', e.target.checked);
    $('#pinBtn').classList.toggle('active', e.target.checked);
  });
  $('#trayMinimizeSwitch').addEventListener('change', async (e) => {
    const next = await api('settings:set', { trayMinimize: e.target.checked });
    state.settings = next;
  });
  $('#saveSecretBtn').addEventListener('click', async () => {
    const value = $('#drawerSecret').value;
    await api('settings:set', { secret: value || null });
    $('#drawerSecret').value = '';
    const s = await api('settings:get');
    $('#secretState').textContent = s.hasSecret
      ? '已加密保存到本机'
      : '已清除密钥';
  });
  $('#openConfigBtn').addEventListener('click', () => api('app:openPath', state.assets.configDir));
  $('#openDataBtn').addEventListener('click', () => api('app:openPath', state.assets.userData));

  window.bifrost.on('core:log', log);
  window.bifrost.on('tray:command', (cmd) => {
    handleTrayCommand(cmd).catch((err) => console.error('[tray]', err));
  });
}

async function init() {
  window.BIFROST_ICONS.paint();
  bind();
  bindGlass();
  const s = await api('settings:get');
  state.settings = s;
  state.mode = s.mode || 'panel';
  applyTheme(s.theme || 'dark');
  $('#controllerInput').value = s.controller || '';
  $('#remoteInput').value = s.remoteUrl || '';
  $('#onTopSwitch').checked = Boolean(s.window.alwaysOnTop);
  $('#trayMinimizeSwitch').checked = s.trayMinimize !== false;
  $('#pinBtn').classList.toggle('active', Boolean(s.window.alwaysOnTop));
  $('#secretState').textContent = s.hasSecret
    ? '已在本机保存密钥'
    : '未设置密钥';
  if (s.coreConfig) $('#coreConfigLabel').textContent = s.coreConfig.split(/[\\/]/).pop();
  syncForm();
  updateConnectionInfo(null);
  await refreshAssets();

  setInterval(async () => {
    const status = await api('session:status');
    if (!state.session) return;
    $('#tbDot').className = 'dot ' + (status.panel || state.session.kind === 'external' ? 'live' : 'warn');
    if (status.controller) $('#currentController').textContent = status.controller;
  }, 5000);
}

init().catch((err) => console.error(err));
