import { defineConfig, devices } from '@playwright/test';

const PORT = 3100;
/** Set to test against a server already running in sandbox mode (see DEPLOY.md, Browser checks). */
const externalBaseUrl = process.env.ASKALERT_E2E_BASE_URL;

/**
 * Browser checks for the buyer sandbox journey and axe accessibility at 390 and 1280 px.
 * The dev server runs in sandbox mode: Supabase is off, so /app needs no sign-in.
 * Run with `pnpm --filter @askalert/web test:e2e`. Not part of `pnpm test`.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: externalBaseUrl ?? `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'mobile-390',
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, isMobile: false },
    },
    {
      name: 'desktop-1280',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
  ],
  webServer: externalBaseUrl
    ? undefined
    : {
        command: `pnpm exec next dev --port ${PORT}`,
        url: `http://localhost:${PORT}/app/`,
        reuseExistingServer: !process.env.CI,
        timeout: 240_000,
        env: {
          ASKALERT_E2E: '1',
          NEXT_PUBLIC_USE_SUPABASE: 'false',
          USE_SUPABASE: 'false',
        },
      },
});
