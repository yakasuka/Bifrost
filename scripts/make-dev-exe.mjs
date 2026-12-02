/**
 * Build a dev-only Electron executable that carries BIFROST's own icon.
 *
 * Why: on Windows the taskbar icon comes from the *process executable*, not
 * the BrowserWindow icon. In dev we spawn electron.exe directly, so the
 * taskbar shows Electron's default icon no matter what the renderer does.
 * This script copies electron.exe to dist-out/bifrost-dev.exe and stamps it
 * with bifrost.ico (via rcedit), so dev runs get the correct taskbar icon.
 *
 * Rebuilds only when the source exe, the icon or the electron version changes.
 * Packaged builds are unaffected (electron-builder sets the exe icon itself).
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electronExe = require('electron');
const electronDir = path.dirname(electronExe);
const rcedit = path.join(root, 'node_modules', 'electron-winstaller', 'vendor', 'rcedit.exe');
const icon = path.join(root, 'resources', 'icons', 'bifrost.ico');
// Must live beside electron.exe: Electron loads icudtl.dat / *.pak / DLLs
// relative to the executable. Copying it elsewhere breaks startup with
// "Invalid file descriptor to ICU data received".
const outExe = path.join(electronDir, 'bifrost-dev.exe');
const stampFile = path.join(root, 'dist-out', '.bifrost-dev-exe.stamp');
const pkg = require(path.join(root, 'package.json'));

if (process.platform !== 'win32') {
  console.log('[dev-exe] 非 Windows，跳过（任务栏图标替换仅 Windows 需要）');
  process.exit(0);
}
if (!fs.existsSync(electronExe)) throw new Error('找不到 electron.exe: ' + electronExe);
if (!fs.existsSync(rcedit)) throw new Error('找不到 rcedit.exe: ' + rcedit);
if (!fs.existsSync(icon)) throw new Error('找不到 bifrost.ico: ' + icon);

const fingerprint = [
  fs.statSync(electronExe).size,
  fs.statSync(electronExe).mtimeMs,
  fs.statSync(icon).mtimeMs,
  pkg.version,
].join('|');

if (fs.existsSync(outExe) && fs.existsSync(stampFile) &&
    fs.readFileSync(stampFile, 'utf8') === fingerprint) {
  console.log('[dev-exe] 复用已有图标 exe：' + path.relative(root, outExe));
  process.exit(0);
}

fs.mkdirSync(path.dirname(outExe), { recursive: true });
console.log('[dev-exe] 复制 electron.exe → bifrost-dev.exe（约 200MB，仅首次）…');
fs.copyFileSync(electronExe, outExe);

const args = [
  outExe,
  '--set-icon', icon,
  '--set-version-string', 'CompanyName', 'BIFROST Project',
  '--set-version-string', 'FileDescription', 'BIFROST Dev',
  '--set-version-string', 'ProductName', 'BIFROST',
  '--set-file-version', pkg.version,
  '--set-product-version', pkg.version,
];
const res = spawnSync(rcedit, args, { cwd: root, encoding: 'utf8' });
if (res.status !== 0) {
  throw new Error('rcedit 失败: ' + (res.stderr || res.stdout || res.error?.message || res.status));
}
fs.writeFileSync(stampFile, fingerprint);
console.log('[dev-exe] 已生成带 BIFROST 图标的 dev exe：' + path.relative(root, outExe));
