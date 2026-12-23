const { defineConfig, devices } = require('@playwright/test');
module.exports = defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  timeout: 30000,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:8899',
    ...devices['iPhone 14'],
    browserName: 'chromium',
    // Most tests swap in a stand-in for Supabase, which only works without the service worker.
    // tests/offline.spec.js turns it back on.
    serviceWorkers: 'block',
  },
  webServer: { command: 'python3 -m http.server 8899', url: 'http://localhost:8899/app/', reuseExistingServer: !process.env.CI, stdout: 'ignore', stderr: 'ignore' },
});
