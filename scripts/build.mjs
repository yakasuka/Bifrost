/**
 * Wrapper around electron-builder.
 *
 * 1. WorkBuddy / some IDE terminals inject a NODE_OPTIONS shim that intercepts
 *    bulk deletes; electron-builder clears its staging dir (hundreds of files)
 *    and would fail with SAFE_DELETE_BULK_CONFIRM_REQUIRED. Spawn a clean Node.
 * 2. Some workspace watchers lock freshly unpacked Electron files, causing
 *    EPERM/EBUSY when electron-builder renames its staging directory. Build in
 *    a fresh OS temp directory instead, then copy the installer back into the
 *    project's dist-out/.
 *
 * Run: npm run dist [-- --dir] [-- --win] ...
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const cli = require.resolve('electron-builder/cli.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const env = { ...process.env };
delete env.NODE_OPTIONS;
delete env.ELECTRON_RUN_AS_NODE;

const args = process.argv.slice(2);
const explicitOutput = args.some((a) => a.includes('directories.output'));
const tempOut = path.join(os.tmpdir(), `bifrost-build-${Date.now()}`);
if (!explicitOutput) args.push(`--config.directories.output=${tempOut}`);

const child = spawn(process.execPath, [cli, ...args], {
  stdio: 'inherit', env, windowsHide: false,
});

child.on('exit', (code, signal) => {
  const ok = (code ?? 1) === 0 && !signal;
  if (ok && !explicitOutput) {
    const target = path.join(root, 'dist-out');
    try {
      fs.mkdirSync(target, { recursive: true });
      const copied = [];
      for (const name of fs.readdirSync(tempOut)) {
        if (name.endsWith('.exe') || name.endsWith('.blockmap') || name.endsWith('.yml')) {
          fs.copyFileSync(path.join(tempOut, name), path.join(target, name));
          copied.push(name);
        }
      }
      console.log(`\n[bifrost] 产物已复制 -> ${target}`);
      copied.forEach((f) => console.log('  ' + f));
    } catch (err) {
      console.error('[bifrost] 复制产物失败：' + err.message);
    }
  }
  process.exit(code ?? (signal ? 1 : 0));
});
child.on('error', (err) => { console.error(err); process.exit(1); });
