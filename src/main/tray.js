'use strict';

/**
 * System tray for BIFROST.
 * The icon is the same conic rainbow ring as the in-app spinner:
 * coloured while connected, muted grey while idle.
 */
const { Tray, Menu, app, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const SIZES = [
  { label: '手机 · 424 × 916', width: 424, height: 916 },
  { label: '平板 · 560 × 916', width: 560, height: 916 },
  { label: '桌面 · 1100 × 760', width: 1100, height: 760 },
];

function loadIcon(dir, name) {
  const file = path.join(dir, name + '.png');
  if (!fs.existsSync(file)) return null;
  try {
    // createFromPath also picks up the @2x sibling on HiDPI displays.
    const image = nativeImage.createFromPath(file);
    return image.isEmpty() ? null : image;
  } catch { return null; }
}

class BifrostTray {
  constructor(options = {}) {
    this.opts = options;
    this.tray = null;
    this.balloonShown = false;
    this.state = { connected: false, controller: '', core: false };

    const dir = options.iconDir || '';
    this.icons = {
      active: loadIcon(dir, 'tray'),
      idle: loadIcon(dir, 'tray-idle'),
    };
    const first = this.icons.idle || this.icons.active;
    if (!first) {
      console.warn('[bifrost] tray icons missing, system tray disabled');
      return;
    }
    try {
      this.tray = new Tray(first);
    } catch (err) {
      console.warn('[bifrost] tray unavailable: ' + err.message);
      return;
    }

    this.tray.setToolTip('BIFROST · 未连接');
    this.tray.on('click', () => this.toggleWindow());
    this.tray.on('double-click', () => this.showWindow());
    this.tray.on('balloon-click', () => this.showWindow());
    this.refresh();
  }

  get available() { return Boolean(this.tray); }

  info() {
    return {
      available: this.available,
      connected: this.state.connected,
      controller: this.state.controller,
      icons: { active: Boolean(this.icons.active), idle: Boolean(this.icons.idle) },
    };
  }

  /** Re-read session state, then refresh icon, tooltip and context menu. */
  refresh() {
    if (!this.tray) return;
    const status = this.opts.getStatus?.() || {};
    this.state = { connected: false, controller: '', core: false, ...status };
    const st = this.state;

    const icon = st.connected
      ? (this.icons.active || this.icons.idle)
      : (this.icons.idle || this.icons.active);
    if (icon) this.tray.setImage(icon);

    const target = st.controller ? ' · ' + st.controller : '';
    this.tray.setToolTip('BIFROST · ' + (st.connected
      ? (st.core ? '内置内核运行中' : '已连接') + target
      : '未连接'));
    this.tray.setContextMenu(Menu.buildFromTemplate(this.template(st)));
  }

  template(st) {
    const win = this.opts.getWindow?.();
    const visible = Boolean(win && win.isVisible());
    const cfg = this.opts.store?.get() || { window: {} };
    const shrink = (v, n = 32) => String(v || '').length > n
      ? String(v).slice(0, n - 1) + '…' : String(v || '');

    return [
      { label: visible ? '隐藏 BIFROST' : '显示 BIFROST', click: () => this.toggleWindow() },
      { type: 'separator' },
      {
        label: st.connected ? '● 已连接 · ' + shrink(st.controller || '面板') : '○ 未连接',
        enabled: false,
      },
      {
        label: st.connected ? '断开连接' : '建立连接',
        click: () => this.opts.dispatch?.(st.connected ? 'disconnect' : 'connect'),
      },
      { label: '重新载入面板', enabled: Boolean(st.connected), click: () => this.opts.dispatch?.('reload') },
      { type: 'separator' },
      {
        label: '窗口尺寸',
        submenu: SIZES.map((s) => ({
          label: s.label,
          type: 'radio',
          checked: (cfg.window?.width || 424) === s.width,
          click: () => this.opts.onResize?.(s.width, s.height),
        })),
      },
      { type: 'separator' },
      {
        label: '关闭窗口时最小化到托盘',
        type: 'checkbox',
        checked: cfg.trayMinimize !== false,
        click: (item) => {
          this.opts.store?.set({ trayMinimize: item.checked });
          this.opts.dispatch?.('sync');
        },
      },
      {
        label: app.isPackaged ? '开机自动启动' : '开机自动启动（安装版可用）',
        type: 'checkbox',
        enabled: app.isPackaged,
        checked: app.isPackaged && app.getLoginItemSettings().openAtLogin,
        click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }),
      },
      { type: 'separator' },
      { label: '退出 BIFROST', click: () => this.opts.onQuit?.() },
    ];
  }

  showWindow() {
    this.opts.ensureWindow?.();
    this.refresh();
  }

  toggleWindow() {
    const win = this.opts.getWindow?.();
    if (!win) { this.showWindow(); return; }
    if (win.isVisible()) {
      win.hide();
      this.notifyHidden();
    } else {
      win.show();
      win.focus();
    }
    this.refresh();
  }

  notifyHidden() {
    if (this.balloonShown || process.platform !== 'win32') return;
    if (typeof this.tray?.displayBalloon !== 'function') return;
    this.balloonShown = true;
    try {
      this.tray.displayBalloon({
        title: 'BIFROST 已在后台运行',
        content: '面板与内核仍在工作。右键托盘图标可重新打开窗口或退出程序。',
      });
    } catch { /* some shell hosts disable balloons */ }
  }

  destroy() {
    if (!this.tray) return;
    try { this.tray.destroy(); } catch { /* already gone */ }
    this.tray = null;
  }
}

module.exports = { BifrostTray };
