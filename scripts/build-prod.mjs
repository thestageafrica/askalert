/**
 * pnpm build:prod — a production build on a developer machine.
 *
 * The app .env.local files hold development values (NEXT_PUBLIC_SITE_URL=http://localhost:3000), and
 * they normally override the shell. This sets the production site URL for this one run and asks the
 * apps to let shell values win (ASKALERT_SHELL_ENV=1). The files are not changed and the production
 * guard (assert-production-env.cjs) is not weakened: it still demands an https public domain.
 *
 * Override the URL with: NEXT_PUBLIC_SITE_URL=https://example.com pnpm build:prod
 * Cloudflare Pages does not use this; it runs `pnpm build` with its own dashboard variables.
 */
import { spawnSync } from 'node:child_process';

const given = (process.env.NEXT_PUBLIC_SITE_URL || '').trim();
const siteUrl = /^https:\/\//i.test(given) ? given : 'https://www.askalert.com';

const result = spawnSync('pnpm', ['build'], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, NEXT_PUBLIC_SITE_URL: siteUrl, ASKALERT_SHELL_ENV: '1', NODE_ENV: 'production' },
});
process.exit(result.status ?? 1);
