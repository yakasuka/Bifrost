'use strict';

const { app, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = {
  mode: 'panel',                                  // 'core' | 'panel' | 'remote'
  controller: 'http://127.0.0.1:9090',            // external-controller of any Clash/Mihomo
  remoteUrl: 'http://127.0.0.1:9090/ui/zashboard/',
  coreConfig: '',                                 // optional: user's Ratatoskr yaml
  coreAutoStart: true,
  theme: 'auto',                                   // 'auto' | 'light' | 'dark'
  trayMinimize: true,                              // closing the window hides it to the tray
  window: { width: 424, height: 916, alwaysOnTop: false },
};

function file() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function read() {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8'));
  } catch {
    return {};
  }
}

function save(data) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(data, null, 2), 'utf8');
}

/** Secrets are encrypted with the OS keychain (DPAPI / Keychain / libsecret). */
function encryptSecret(plain) {
  if (!plain) return '';
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return 'enc:' + safeStorage.encryptString(String(plain)).toString('base64');
    }
  } catch { /* fall through */ }
  return 'plain:' + Buffer.from(String(plain), 'utf8').toString('base64');
}

function decryptSecret(stored) {
  if (!stored) return '';
  try {
    if (stored.startsWith('enc:')) {
      return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
    }
    if (stored.startsWith('plain:')) {
      return Buffer.from(stored.slice(6), 'base64').toString('utf8');
    }
  } catch { /* corrupted value */ }
  return '';
}

const settings = {
  /** Renderer never receives the raw secret - only whether one is stored. */
  get() {
    const raw = read();
    return {
      ...DEFAULTS,
      ...raw,
      window: { ...DEFAULTS.window, ...(raw.window || {}) },
      hasSecret: Boolean(raw._secret),
      coreConfig: raw.coreConfig || '',
    };
  },
  getSecret() {
    return decryptSecret(read()._secret);
  },
  /** An empty/undefined secret in an update keeps the previously stored one. */
  set(patch = {}) {
    const raw = read();
    const next = { ...raw };
    for (const key of ['mode', 'controller', 'remoteUrl', 'coreConfig', 'coreAutoStart', 'theme', 'trayMinimize']) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) next[key] = patch[key];
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'window')) {
      next.window = { ...DEFAULTS.window, ...(raw.window || {}), ...(patch.window || {}) };
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'secret')) {
      if (patch.secret === null) next._secret = '';
      else if (typeof patch.secret === 'string' && patch.secret.length) next._secret = encryptSecret(patch.secret);
    }
    save(next);
    return settings.get();
  },
};

module.exports = { settings, DEFAULTS };
