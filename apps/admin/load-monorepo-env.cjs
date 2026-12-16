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
 * ASKALERT_SHELL_ENV=1 (set only by `pnpm build:prod`) keeps values already in the shell.
 */
function loadMonorepoEnv(appDir) {
  const keepShell = process.env.ASKALERT_SHELL_ENV === '1';
  const rootDir = path.join(appDir, '../..');
  loadEnvFile(path.join(rootDir, '.env'), false);
  loadEnvFile(path.join(rootDir, '.env.local'), false);
  loadEnvFile(path.join(appDir, '.env'), !keepShell);
  loadEnvFile(path.join(appDir, '.env.local'), !keepShell);
}

module.exports = { loadMonorepoEnv };
