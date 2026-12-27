import fs from 'node:fs';

import { defineConfig, devices } from '@playwright/test';

const LOCAL_CHROME_WIN = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const useSystemChrome = !process.env.CI && fs.existsSync(LOCAL_CHROME_WIN);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 120_000,
  expect: {
    timeout: 15_000,
  },
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : [['list']],
  use: {
    baseURL: process.env.E2E_APP_URL ?? 'http://localhost:5180',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: useSystemChrome ? { executablePath: LOCAL_CHROME_WIN } : undefined,
  },
  projects: [
    {
      name: 'desktop-chromium',
      testIgnore: /t7-mobile-360px\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'mobile-360px',
      testMatch: [
        /t7-mobile-360px\.spec\.ts/,
        ...(process.env.RUN_ROLE_WRITES === '1'
          ? [
              /(role|business|trade|handoff|returns|finance)-writes\.spec\.ts/,
              /t6-core-flows\.spec\.ts/,
            ]
          : []),
        ...(process.env.K92_MOBILE === '1' ? [/phase-h-full-sourcing-and-ui\.spec\.ts/] : []),
      ],
      use: {
        ...devices['Pixel 5'],
        viewport: { width: 360, height: 800 },
      },
    },
  ],
});
