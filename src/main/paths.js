'use strict';

const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const projectRoot = path.join(__dirname, '..', '..');
const packaged = app.isPackaged;

/** Resource root differs between `npm start` and an installed build. */
const resourceRoot = packaged ? process.resourcesPath : path.join(projectRoot, 'resources');

const dirs = {
  projectRoot,
  resourceRoot,
  dashboard: path.join(resourceRoot, 'dashboard'),
  core: path.join(resourceRoot, 'core'),
  config: path.join(resourceRoot, 'config'),
  renderer: path.join(projectRoot, 'src', 'renderer'),
  userData: app.getPath('userData'),
  coreHome: path.join(app.getPath('userData'), 'core-home'),
};

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Where the bundled mihomo binary should live, per platform. */
function coreBinary() {
  const exe = process.platform === 'win32' ? 'mihomo.exe' : 'mihomo';
  return path.join(dirs.core, exe);
}

function dashboardIndex() {
  return path.join(dirs.dashboard, 'index.html');
}

module.exports = { dirs, ensureDir, coreBinary, dashboardIndex, packaged };
