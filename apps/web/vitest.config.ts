import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Browser specs run under Playwright (test:e2e), not Vitest.
    exclude: [...configDefaults.exclude, 'e2e/**'],
  },
});
