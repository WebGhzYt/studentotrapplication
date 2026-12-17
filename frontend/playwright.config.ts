import fs from 'node:fs';
import path from 'node:path';
import { chromium, defineConfig } from '@playwright/test';

function resolveChromiumExecutable(): string | undefined {
  const expected = chromium.executablePath();
  if (expected && fs.existsSync(expected)) return expected;

  const localAppData = process.env.LOCALAPPDATA || '';
  const pwRoot = path.join(localAppData, 'ms-playwright');
  if (fs.existsSync(pwRoot)) {
    const dirs = fs
      .readdirSync(pwRoot)
      .filter((d) => d.startsWith('chromium-'))
      .sort()
      .reverse();
    for (const dir of dirs) {
      const candidate = path.join(pwRoot, dir, 'chrome-win64', 'chrome.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:6106';

export default defineConfig({
  testDir: './e2e',
  reporter: 'list',
  timeout: 45_000,
  retries: 0,
  use: {
    baseURL,
    headless: true,
    launchOptions: {
      executablePath: resolveChromiumExecutable(),
      args: ['--no-proxy-server'],
    },
  },
  ...(process.env.PW_SKIP_WEBSERVER
    ? {}
    : {
        webServer: [
          {
            command: '.venv\\Scripts\\uvicorn app.main:app --host 127.0.0.1 --port 6107',
            cwd: '../backend',
            port: 6107,
            reuseExistingServer: !process.env.CI,
            timeout: 60_000,
          },
          {
            command: 'npx ng serve --host 127.0.0.1 --port 6106 --proxy-config proxy.e2e.conf.json',
            cwd: '.',
            port: 6106,
            reuseExistingServer: !process.env.CI,
            timeout: 120_000,
          },
        ],
      }),
});
