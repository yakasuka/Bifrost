'use strict';

/**
 * Optional mihomo sidecar. BIFROST is primarily a WebUI shell, but it can
 * also run the Clash core itself so it doubles as a desktop Clash client.
 *
 * The user's Ratatoskr config is never modified: a sibling
 * `bifrost-runtime.yaml` is generated in the same directory (so relative
 * `./providers/...` paths keep working) with a private external-controller.
 */

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function probe(controller, secret, timeout = 1200) {
  return new Promise((resolve) => {
    const url = new URL(controller + '/version');
    const req = http.request({
      hostname: url.hostname,
      port: Number(url.port) || 80,
      path: url.pathname,
      method: 'GET',
      headers: secret ? { Authorization: `Bearer ${secret}` } : {},
      timeout,
    }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 400);
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
    req.end();
  });
}

class CoreManager {
  constructor({ coreBinary, defaultConfig, coreHome = path.join(os.tmpdir(), 'bifrost-core-home'), onLog = () => {} }) {
    this.binary = coreBinary;
    this.defaultConfig = defaultConfig;
    this.coreHome = coreHome;
    this.onLog = onLog;
    this.child = null;
    this.info = null;   // { controller, secret, configFile }
  }

  get available() {
    try { return fs.statSync(this.binary).isFile(); } catch { return false; }
  }

  get running() {
    return Boolean(this.child && !this.child.killed);
  }

  async start({ configPath = '' } = {}) {
    await this.stop();
    if (!this.available) throw new Error('未找到 mihomo 内核，请将 mihomo.exe 放入 resources/core/');

    const custom = Boolean(configPath && fs.existsSync(configPath));
    let source = custom ? configPath : this.defaultConfig;
    if (!fs.existsSync(source)) throw new Error('找不到核心配置文件：' + source);

    // The bundled default config lives in the install directory (read-only when
    // installed) - copy it into userData. A user's own Ratatoskr config stays
    // where it is so all its relative ./providers paths keep resolving.
    let workDir;
    if (custom) {
      workDir = path.dirname(source);
    } else {
      fs.mkdirSync(this.coreHome, { recursive: true });
      const copy = path.join(this.coreHome, 'bifrost-config.yaml');
      fs.copyFileSync(source, copy);
      source = copy;
      workDir = this.coreHome;
    }
    const port = await findFreePort();
    const secret = crypto.randomBytes(12).toString('hex');
    const runtimeFile = path.join(workDir, 'bifrost-runtime.yaml');

    // Strip top-level controller/secret lines, then append our private ones.
    let text = fs.readFileSync(source, 'utf8').replace(/\r\n/g, '\n');
    const lines = text.split('\n').filter((line) => {
      return !/^(external-controller|secret)\s*:/.test(line);
    });
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    lines.push(
      '',
      '# ---- injected by BIFROST (do not edit, regenerated on each launch) ----',
      `external-controller: 127.0.0.1:${port}`,
      `secret: '${secret}'`,
      ''
    );
    fs.writeFileSync(runtimeFile, lines.join('\n'), 'utf8');

    this.onLog(`[core] config  ${runtimeFile}`);
    this.onLog(`[core] control 127.0.0.1:${port}`);

    const child = spawn(this.binary, ['-d', workDir, '-f', runtimeFile], {
      cwd: workDir,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = child;
    const collect = (buf) => {
      for (const line of buf.toString().split(/\r?\n/)) {
        if (line.trim()) this.onLog('[mihomo] ' + line.trim());
      }
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('exit', (code) => {
      this.onLog(`[core] exited (${code})`);
      if (this.child === child) { this.child = null; this.info = null; }
    });
    child.on('error', (err) => this.onLog('[core] ' + err.message));

    const controller = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 30; i++) {
      if (!this.running) break;
      if (await probe(controller, secret)) {
        this.info = { controller, secret, configFile: runtimeFile };
        this.onLog('[core] ready');
        return { ...this.info, port };
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    await this.stop();
    throw new Error('内核已启动但控制器未就绪，请检查配置或端口占用');
  }

  async stop() {
    const child = this.child;
    this.child = null;
    this.info = null;
    if (!child) return;
    if (process.platform === 'win32' && child.pid) {
      try {
        await new Promise((resolve) => {
          const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          killer.on('exit', resolve);
          killer.on('error', resolve);
        });
      } catch { /* ignore */ }
    } else {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
    }
  }
}

module.exports = { CoreManager, probe, findFreePort };
