import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/setup.ts',
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:8724',
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    // Linux CI has no GPU.
    launchOptions: { args: process.platform === 'linux' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : [] },
  },
  webServer: { command: 'npx vite build && npx vite preview --port 8724 --strictPort', port: 8724, reuseExistingServer: false, timeout: 180_000 },
});
