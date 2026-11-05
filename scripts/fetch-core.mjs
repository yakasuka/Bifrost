/** Fetch the official mihomo (Clash Meta) binary for the current platform. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractZip } from './unzip.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dest = path.join(root, 'resources', 'core');
const force = process.argv.includes('--force');
const targetName = process.platform === 'win32' ? 'mihomo.exe' : 'mihomo';

if (fs.existsSync(path.join(dest, targetName)) && !force) {
  console.log(`内核已存在：${path.join(dest, targetName)}（加 --force 可覆盖）`);
  process.exit(0);
}

const platform = { win32: 'windows', darwin: 'darwin', linux: 'linux' }[process.platform];
const arch = { x64: 'amd64', arm64: 'arm64', ia32: '386' }[process.arch];
if (!platform || !arch) throw new Error(`不支持的平台 ${process.platform}/${process.arch}`);
const prefix = `mihomo-${platform}-${arch}`;

const res = await fetch('https://api.github.com/repos/MetaCubeX/mihomo/releases/latest', {
  headers: { 'User-Agent': 'BIFROST', Accept: 'application/vnd.github+json' },
});
if (!res.ok) throw new Error('无法获取 mihomo 版本信息：' + res.status);
const release = await res.json();
const candidates = release.assets.filter((a) => a.name.startsWith(prefix) && a.name.endsWith('.zip'));
const asset = candidates.find((a) => !a.name.includes('compatible')) || candidates[0];
if (!asset) throw new Error(`该版本没有匹配的二进制：${prefix}`);

console.log(`mihomo ${release.tag_name} · ${asset.name}`);
const tmp = path.join(os.tmpdir(), `bifrost-mihomo-${Date.now()}.zip`);
const dl = await fetch(asset.browser_download_url, { headers: { 'User-Agent': 'BIFROST' } });
if (!dl.ok) throw new Error('下载失败：' + dl.status);
fs.writeFileSync(tmp, Buffer.from(await dl.arrayBuffer()));

const files = extractZip(tmp, dest, { flatten: true });
fs.rmSync(tmp, { force: true });
const binary = files.find((f) => /^mihomo.*\.(exe)?$/i.test(path.basename(f)));
if (!binary) throw new Error('解压结果中没有找到 mihomo 可执行文件');
const final = path.join(dest, targetName);
if (path.resolve(binary) !== path.resolve(final)) {
  fs.copyFileSync(binary, final);
  fs.rmSync(binary, { force: true });
}
if (process.platform !== 'win32') fs.chmodSync(final, 0o755);
console.log('已安装内核 -> ' + final);
