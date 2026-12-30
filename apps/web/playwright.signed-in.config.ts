import { defineConfig, devices } from '@playwright/test';

const PORT = 3101;

/**
 * Browser checks for screens that need a signed-in buyer. The app runs with a server address that goes nowhere, and every request
 * to it is answered inside the test (see e2e-signed-in/fake-server.ts), so nothing outside this computer is called.
 * Run with `pnpm --filter @askalert/web test:e2e:signed-in`. Not part of `pnpm test`.
 */
export default defineConfig({
  testDir: './e2e-signed-in',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure', serviceWorkers: 'block' },
  projects: [
    { name: 'mobile-390', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, hasTouch: true } },
    { name: 'mobile-360', use: { ...devices['Desktop Chrome'], viewport: { width: 360, height: 640 }, hasTouch: true } },
  ],
  webServer: {
    command: `pnpm exec next dev --port ${PORT}`,
    url: `http://localhost:${PORT}/offline/`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
    env: {
      ASKALERT_E2E: '1',
      NEXT_PUBLIC_USE_SUPABASE: 'true',
      USE_SUPABASE: 'true',
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54399',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon-key',
    },
  },
});
