import { defineConfig } from '@playwright/test';

const PORT = 4174;
const CI = !!process.env.CI;

// End-to-end tests of the built app (with its Content Security Policy and service worker) in the Chrome installed
// in the computer. Google is never contacted: e2e/drive.ts stands in for it.
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'e2e-results',
  fullyParallel: true,
  workers: CI ? 2 : 3,
  forbidOnly: CI,
  // A test that only passes at the second attempt is reported as flaky, with its trace.
  retries: CI ? 1 : 0,
  reporter: CI ? [['github'], ['list']] : 'list',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    actionTimeout: 10_000,
    baseURL: `http://localhost:${PORT}/`,
    channel: 'chrome',
    viewport: { width: 1280, height: 900 },
    locale: 'en-GB',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npx vite build --outDir dist-e2e --emptyOutDir --logLevel warn && npx vite preview --outDir dist-e2e --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
    // Not real identifiers: they only turn on the Drive features.
    env: { VITE_GOOGLE_CLIENT_ID: '1-e2e.apps.googleusercontent.com', VITE_GOOGLE_API_KEY: '' },
  },
});
