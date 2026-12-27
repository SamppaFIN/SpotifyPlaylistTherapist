import { defineConfig } from '@playwright/test';

const executablePath = process.env.CHROMIUM_PATH;
export default defineConfig({
  testDir: 'e2e',
  use: { baseURL: 'http://127.0.0.1:5555', launchOptions: executablePath ? { executablePath } : {} },
  webServer: { command: 'npm run demo', url: 'http://127.0.0.1:5555', reuseExistingServer: true },
});
