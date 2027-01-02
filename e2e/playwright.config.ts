import { defineConfig } from '@playwright/test';
import { E2E, modelEnv, xeroEnv, zohoEnv } from './env';

export default defineConfig({
  testDir: './tests',
  // The journey is one story told in order, against one database.
  fullyParallel: false,
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  outputDir: './test-results',
  use: {
    baseURL: E2E.baseURL,
    viewport: { width: 1440, height: 900 },
    // The screenshots are kept for people to look at, so render them sharp.
    deviceScaleFactor: 2,
    // A control that is not there fails the step, instead of using up the whole test's time.
    actionTimeout: 20_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      // Zoho's sign-in and mail services, played by a small local server.
      command: 'pnpm exec tsx scripts/fake-zoho.ts',
      url: `${E2E.zohoUrl}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      // The language model's service, played by a small local server with fixed answers.
      command: 'pnpm exec tsx scripts/fake-model.ts',
      url: `${E2E.modelUrl}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      // Xero's sign-in and the company's accounts there, played by a small local server.
      command: 'pnpm exec tsx scripts/fake-xero.ts',
      url: `${E2E.xeroUrl}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      // The same standalone production server the container image runs.
      command: 'pnpm --filter @bluven/web build && pnpm --filter @bluven/web start',
      url: `${E2E.baseURL}/api/intake/health`,
      reuseExistingServer: false,
      timeout: 300_000,
      stdout: 'pipe',
      stderr: 'pipe',
      env: {
        PORT: String(E2E.port),
        HOSTNAME: '127.0.0.1',
        DATABASE_URL: E2E.databaseUrl,
        APP_URL: E2E.baseURL,
        APP_TIMEZONE: 'Australia/Sydney',
        STORAGE_DIR: E2E.storageDir,
        PYLON_WEBHOOK_SECRET: E2E.pylonWebhookSecret,
        PYLON_API_TOKEN: '',
        // Nothing is sent in this suite: no worker runs. The pages only need to see that notification e-mail is set up.
        SMTP_URL: 'smtp://127.0.0.1:2525',
        NEXT_TELEMETRY_DISABLED: '1',
        // An administrator may empty the system, as the last file of the suite does.
        ALLOW_CLEARING_DATA: 'yes',
        ...zohoEnv,
        ...modelEnv,
        ...xeroEnv,
      },
    },
  ],
});
