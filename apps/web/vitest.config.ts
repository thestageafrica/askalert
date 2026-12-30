import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  // Components use the automatic JSX runtime, as Next does; tests render them without importing React.
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'node',
    // Browser specs run under Playwright (test:e2e), not Vitest.
    exclude: [...configDefaults.exclude, 'e2e/**', 'e2e-signed-in/**'],
  },
});
