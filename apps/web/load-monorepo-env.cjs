const fs = require('node:fs');
const path = require('node:path');

/**
 * Load KEY=VALUE lines into process.env.
 * @param {string} filePath
 * @param {boolean} override
 */
function loadEnvFile(filePath, override) {
  if (!fs.existsSync(filePath)) {
    return;
  }
  const text = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const eq = line.indexOf('=');
    if (eq <= 0) {
      continue;
    }
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (override || process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

/**
 * Root .env.local first, then app .env.local (app wins).
 * ASKALERT_E2E=1 (browser tests) keeps the variables already set in the test runner, so the
 * sandbox can run with Supabase switched off on a machine whose app file turns it on.
 * ASKALERT_SHELL_ENV=1 (set only by `pnpm build:prod`) does the same, so a local production build
 * uses the production values given by the script, and the dev .env.local files stay unchanged.
 * Cloudflare never sets it, and the production guard is not touched.
 */
function loadMonorepoEnv(appDir) {
  const rootDir = path.join(appDir, '../..');
  const e2e = process.env.ASKALERT_E2E === '1' || process.env.ASKALERT_SHELL_ENV === '1';
  loadEnvFile(path.join(rootDir, '.env'), false);
  loadEnvFile(path.join(rootDir, '.env.local'), false);
  loadEnvFile(path.join(appDir, '.env'), !e2e);
  loadEnvFile(path.join(appDir, '.env.local'), !e2e);
}

module.exports = { loadMonorepoEnv };
