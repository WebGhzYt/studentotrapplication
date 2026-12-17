import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

async function waitForHttp(url, timeoutMs = 90_000) {
  const start = Date.now();
  while (Date.now() - start <= timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      // ignore
    }
  }
}

const frontendDir = process.cwd();
const backendDir = path.resolve(frontendDir, '..', 'backend');
const uvicornBin = path.join(backendDir, '.venv', 'Scripts', 'uvicorn.exe');
const e2eDbPath = path.join(backendDir, 'student_otr_e2e.db');
try {
  fs.rmSync(e2eDbPath, { force: true });
} catch {}

const backend = spawn(uvicornBin, ['app.main:app', '--host', '127.0.0.1', '--port', '6107'], {
  cwd: backendDir,
  env: {
    ...process.env,
    DB_TYPE: 'sqlite',
    DATABASE_URL: 'sqlite+aiosqlite:///./student_otr_e2e.db',
  },
  stdio: 'ignore',
});

const frontend = spawn(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['ng', 'serve', '--host', '127.0.0.1', '--port', '6106', '--proxy-config', 'proxy.e2e.conf.json'],
  {
    cwd: frontendDir,
    shell: process.platform === 'win32',
    stdio: 'ignore',
  }
);

let exitCode = 1;
try {
  await Promise.all([waitForHttp('http://127.0.0.1:6107/health'), waitForHttp('http://127.0.0.1:6106/')]);
  const res = spawnSync(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['playwright', 'test'],
    {
      cwd: frontendDir,
      shell: process.platform === 'win32',
      stdio: 'inherit',
      env: { ...process.env, PW_SKIP_WEBSERVER: '1' },
    }
  );
  exitCode = res.status ?? 1;
} finally {
  killTree(frontend.pid);
  killTree(backend.pid);
  try {
    fs.rmSync(e2eDbPath, { force: true });
  } catch {}
}

process.exit(exitCode);
