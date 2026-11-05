/**
 * Pre-publish hygiene check for BIFROST.
 *
 * Verifies that the files git would publish contain no private LAN addresses,
 * absolute home-directory paths, credentials, runtime user data, third-party
 * binaries or oversized artifacts. The same rules are expressed declaratively
 * in .gitignore; this script is the "trust but verify" pass before pushing.
 *
 * Run: npm run check:publish        add -- --list to print the publish manifest
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF = 'scripts/check-publish.mjs';
const isRepo = fs.existsSync(path.join(root, '.git'));
const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist-out', 'release', 'build', 'out',
  '.workbuddy', 'core-home', '.vscode', '.idea',
]);
const BINARY_EXT = new Set([
  '.png', '.ico', '.jpg', '.jpeg', '.gif', '.webp',
  '.zip', '.exe', '.dll', '.pak', '.dat', '.db', '.p12', '.pfx',
]);
const MAX_BYTES = 5 * 1024 * 1024;

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? '  OK  ' : ' FAIL '} ${name}${detail ? ' — ' + detail : ''}`);
};

function walk(dir, rel = '', out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) { walk(path.join(dir, entry.name), r, out); continue; }
    if (r.startsWith('resources/core/') && !r.endsWith('.gitkeep')) continue;
    if (r.startsWith('resources/dashboard/') && !r.endsWith('.gitkeep')) continue;
    if (/(^|\/)(settings\.json|cache\.db|.*-runtime\.yaml|preview-.*\.png|ring-frame-.*\.png|icon-preview\.png)$/.test(r)) continue;
    if (/\.(exe|msi|dmg|AppImage|blockmap|log|db|pem|key|p12|pfx)$/i.test(r)) continue;
    out.push(r);
  }
  return out;
}

function publishManifest() {
  if (!isRepo) return walk(root);
  const raw = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'buffer' });
  return raw.toString('utf8').split('\0').filter(Boolean);
}

const files = publishManifest().sort();
if (process.argv.includes('--list')) {
  console.log(`将发布 ${files.length} 个文件（${isRepo ? 'git ls-files' : '本地扫描'}）：`);
  for (const f of files) console.log('  ' + f);
  console.log('');
}

// 1. forbidden paths must never be tracked
const forbidden = [
  /^node_modules\//, /^dist-out\//, /^release\//, /^\.workbuddy\//, /^core-home\//,
  /^\.vscode\//, /^\.idea\//, /(^|\/)settings\.json$/, /(^|\/)\.env(\.|$)/,
  /^resources\/(core|dashboard)\/(?!.*\.gitkeep)/,
  /\.(exe|msi|dmg|AppImage|blockmap|log|db|pem|key|p12|pfx)$/i,
  /(^|\/)(preview-.*|ring-frame-.*|icon-preview)\.png$/,
];
const badPaths = files.filter((f) => forbidden.some((re) => re.test(f)));
check('无依赖 / 构建产物 / 用户数据 / 第三方二进制被跟踪', badPaths.length === 0, badPaths.join(', '));

// 2. required source files are present
const required = [
  '.gitignore', '.gitattributes', 'package.json', 'README.md',
  'src/main/main.js', 'src/renderer/index.html',
  'resources/config/bifrost-default.yaml', 'resources/icons/bifrost-source.png',
  'resources/core/.gitkeep', 'resources/dashboard/.gitkeep',
];
const missing = required.filter((f) => !files.includes(f));
check('源码与可重建资源齐备', missing.length === 0, missing.join(', '));

// 3. content scan — build patterns from fragments so this file's own source
//    never looks like a leaked address/credential.
const PRIVATE_IP = new RegExp([
  '\\b192\\.168\\.\\d{1,3}\\.\\d{1,3}\\b',
  '\\b10\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\b',
  '\\b172\\.(1[6-9]|2\\d|3[01])\\.\\d{1,3}\\.\\d{1,3}\\b',
].join('|'));
const HOME_PATH = /[A-Za-z]:[/\\]Users[/\\]|\/Users\/|\/home\/[a-z0-9_-]+\//i;
const CREDENTIAL = /(?:secret|password|passwd|token|api[_-]?key)\s*[:=]\s*['"][^'"\s]{12,}['"]|Bearer\s+[A-Za-z0-9_\-]{16,}/i;

const leaks = { ip: [], home: [], cred: [], big: [] };
for (const rel of files) {
  if (rel === SELF) continue;                     // contains the patterns themselves
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) continue;
  const stat = fs.statSync(abs);
  if (stat.size > MAX_BYTES) leaks.big.push(`${rel} (${(stat.size / 1048576).toFixed(1)}MB)`);
  if (BINARY_EXT.has(path.extname(rel).toLowerCase())) continue;
  let text;
  try { text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
  if (text.includes('\0')) continue;              // binary without a known extension
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    const where = `${rel}:${i + 1}`;
    if (PRIVATE_IP.test(line)) leaks.ip.push(where);
    if (HOME_PATH.test(line)) leaks.home.push(where);
    if (CREDENTIAL.test(line)) leaks.cred.push(where);
  });
}
check('无私网地址（192.168 / 10 / 172.16-31 段）', leaks.ip.length === 0, leaks.ip.slice(0, 5).join(', '));
check('无本机绝对路径', leaks.home.length === 0, leaks.home.slice(0, 5).join(', '));
check('无硬编码凭据 / 长期 Bearer 令牌', leaks.cred.length === 0, leaks.cred.slice(0, 5).join(', '));
check('单文件均小于 5MB', leaks.big.length === 0, leaks.big.slice(0, 5).join(', '));

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} 通过${isRepo ? '' : '（本地扫描模式，仓库内以 git ls-files 为准）'}`);
if (failed) process.exitCode = 1;
