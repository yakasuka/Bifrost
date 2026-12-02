'use strict';

/**
 * Dev-only live reload, enabled by BIFROST_DEV=1 from `npm run dev`.
 *
 * Polls the renderer directory from the main process and reloads the window
 * via webContents - no CDP/WebSocket involved, so it is unaffected by
 * Electron's network-service restarts. Renderer edits refresh in place;
 * main-process edits are handled by the dev launcher (full app restart).
 */
const fs = require('node:fs');
const path = require('node:path');

function startDevWatcher(getWindow, rendererDir) {
  if (process.env.BIFROST_DEV !== '1') return () => {};

  const snapshot = () => {
    const map = new Map();
    const walk = (dir) => {
      for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        let st;
        try { st = fs.statSync(full); } catch { continue; }
        if (st.isDirectory()) walk(full);
        else map.set(full, st.mtimeMs);
      }
    };
    try { walk(rendererDir); } catch { /* dir not ready */ }
    return map;
  };

  let prev = snapshot();
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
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
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    busy = true;
    console.log('[dev-watcher] renderer changed -> reload');
    win.webContents.reloadIgnoringCache();
    setTimeout(() => { busy = false; }, 400);
  }, 250);

  return () => clearInterval(timer);
}

module.exports = { startDevWatcher };
