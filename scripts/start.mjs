/**
 * Cross-platform dev launcher.
 * Some IDE/CLI terminals inject ELECTRON_RUN_AS_NODE=1 (or NODE_OPTIONS shims),
 * which makes electron.exe behave like plain Node and breaks `require('electron')`.
 * Strip those before spawning the real Electron app.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electron = require('electron');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;

const child = spawn(electron, ['.'], { stdio: 'inherit', env, windowsHide: false });
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
child.on('error', (err) => { console.error(err); process.exit(1); });
