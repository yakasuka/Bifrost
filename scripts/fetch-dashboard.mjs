/** Fetch the official zashboard dist and install it into resources/dashboard. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractZip } from './unzip.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dest = path.join(root, 'resources', 'dashboard');
const REPO = 'Zephyruso/zashboard';

async function download(url, file) {
  const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'BIFROST' } });
  if (!res.ok) throw new Error(`下载失败 ${res.status} ${url}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

const release = await (async () => {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { 'User-Agent': 'BIFROST', Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error('无法获取 zashboard 版本信息：' + res.status);
  return res.json();
})();

const asset = release.assets.find((a) => a.name === 'dist.zip');
if (!asset) throw new Error('该版本没有 dist.zip 资产');

console.log(`zashboard ${release.tag_name} · ${(asset.size / 1048576).toFixed(1)} MB`);
const tmp = path.join(os.tmpdir(), `bifrost-zashboard-${Date.now()}.zip`);
await download(asset.browser_download_url, tmp);
const files = extractZip(tmp, dest, { stripFirstDir: true });
fs.rmSync(tmp, { force: true });
console.log(`已安装 ${files.length} 个文件 -> ${dest}`);
if (!fs.existsSync(path.join(dest, 'index.html'))) {
  throw new Error('解压结果缺少 index.html，请检查 zip 结构');
}
console.log('完成。重启 BIFROST 即可使用内置面板。');
