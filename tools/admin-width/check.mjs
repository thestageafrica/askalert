/**
 * Opens the Admin pages on a phone 360 and 412 px wide and fails when a page is wider than the screen.
 * It reads the built Admin app (apps/admin/out), so build that first. Every request to the server is answered here: nothing outside this computer is called.
 *
 *   node tools/admin-width/check.mjs                 all pages
 *   node tools/admin-width/check.mjs /health/ /audit/  only these
 *
 * Each page is measured twice: as it is, and again with a very long word in every text, the way an ID, a link or a record can be long.
 * ADMIN_WIDTH_API=http://127.0.0.1:1234 answers database functions from a test database instead of the made-up records below.
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANSWERS, PAGES, USER } from './records.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = join(root, 'apps/admin/out');
if (!existsSync(out)) {
  console.error('Build the Admin app first: pnpm --filter @askalert/admin build');
  process.exit(1);
}
const { chromium } = createRequire(join(root, 'apps/web/package.json'))('@playwright/test');
const wanted = process.argv.slice(2).filter((a) => a.startsWith('/'));
const pages = wanted.length ? wanted : PAGES;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = join(out, path);
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!file.startsWith(out) || !existsSync(file)) return res.writeHead(404).end();
  return res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const base = `http://127.0.0.1:${server.address().port}`;

/** The server address that was built in. Its first word names the place the sign-in is kept. */
function builtFor() {
  const folder = join(out, '_next/static/chunks');
  for (const name of readdirSync(folder, { recursive: true })) {
    if (!String(name).endsWith('.js')) continue;
    const found = /https:\/\/([a-z0-9]+)\.supabase\.co/.exec(readFileSync(join(folder, String(name)), 'utf8'));
    if (found) return found[1];
  }
  return null;
}
const ref = builtFor();
if (!ref) {
  console.error('This Admin build has no server address in it, so nobody can sign in. Build it with NEXT_PUBLIC_SUPABASE_URL set.');
  process.exit(1);
}

const far = Math.floor(Date.now() / 1000) + 86_400;
const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const factor = { id: 'f', friendly_name: 'Phone', factor_type: 'totp', status: 'verified', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };
const user = { id: USER, aud: 'authenticated', role: 'authenticated', email: 'staff@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z', factors: [factor] };
const token = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: USER, role: 'authenticated', aal: 'aal2', amr: [{ method: 'totp', timestamp: 1 }], exp: far })}.sig`;
const session = JSON.stringify({ access_token: token, refresh_token: 'r', token_type: 'bearer', expires_in: 86_400, expires_at: far, user });
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };

export async function openAdmin(browser, width, height = 800) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, serviceWorkers: 'block', reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.addInitScript(([key, value]) => {
    window.localStorage.setItem(key, value);
    window.localStorage.setItem('askalert.admin.lastActivity', String(Date.now()));
  }, [`sb-${ref}-auth-token`, session]);
  await page.route((url) => !url.href.startsWith(base), async (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    if (pathname === '/auth/v1/user') return route.fulfill({ status: 200, headers: cors, json: user });
    if (process.env.ADMIN_WIDTH_API) {
      const answer = await fetch(process.env.ADMIN_WIDTH_API + pathname + search, { method: request.method(), body: request.postData() ?? undefined, headers: { accept: request.headers().accept ?? '' } });
      return route.fulfill({ status: answer.status, headers: { ...cors, 'content-type': 'application/json' }, body: await answer.text() });
    }
    const fn = /^\/(?:rest\/v1\/rpc|functions\/v1)\/([^/]+)/.exec(pathname)?.[1];
    if (fn) return route.fulfill({ status: 200, headers: cors, json: ANSWERS[fn] ?? null });
    return route.fulfill({ status: 200, headers: cors, json: request.headers().accept?.includes('vnd.pgrst.object') ? null : [] });
  });
  await page.routeWebSocket(/realtime/, () => undefined);
  return page;
}

/** How wide the page is, and what sticks out. A box that scrolls inside itself is fine. */
const measure = (page) => page.evaluate(() => {
  const wide = window.innerWidth;
  const inBox = (el) => {
    for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) if (getComputedStyle(up).overflowX !== 'visible') return true;
    return false;
  };
  const say = (el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ').slice(0, 4).join('.')} "${(el.textContent ?? '').trim().slice(0, 40)}"`;
  const outside = [...document.body.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > wide + 1 && el.getBoundingClientRect().width > 0 && !inBox(el));
  return { width: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), wide, outside: outside.slice(-3).map(say), text: (document.querySelector('main')?.innerText ?? '').length };
});
const LONG = 'x9f'.repeat(40);
const stretch = (page) => page.evaluate((long) => {
  for (const el of document.querySelectorAll('.admin-page p, .admin-page dd, .admin-page li, .admin-page h1, .admin-page h2, .admin-page h3, .admin-page span')) {
    if (el.children.length > 0 || !el.textContent?.trim() || el.closest('table, button, a, select, label, .sr-only') || getComputedStyle(el).whiteSpace === 'nowrap') continue;
    el.textContent = long;
  }
}, LONG);

const browser = await chromium.launch();
let failed = 0;
let blank = 0;
const todo = [360, 412].flatMap((width) => pages.map((path) => ({ width, path })));
const one = async () => {
  for (let job = todo.shift(); job; job = todo.shift()) {
    const page = await openAdmin(browser, job.width);
    const broke = [];
    page.on('pageerror', (e) => broke.push(e.message.slice(0, 120)));
    await page.goto(base + job.path, { waitUntil: 'load' });
    await page.waitForSelector('.admin-page', { timeout: 15_000 }).catch(() => undefined);
    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => undefined);
    const said = [];
    for (const [name, change] of [['as it is', null], ['with long words', stretch]]) {
      if (change) await change(page);
      const m = await measure(page);
      if (m.text < 10 && !change) { blank += 1; said.push(`shows nothing${broke.length ? `: ${broke[0]}` : ''}`); }
      if (m.width > m.wide) said.push(`${name}: ${m.width} px on a ${m.wide} px screen. ${m.outside.join(' | ')}`);
    }
    if (said.length) { failed += 1; console.log(`FAIL ${job.width} ${job.path}  ${said.join('  ')}`); }
    if (process.env.ADMIN_WIDTH_SHOTS) await page.screenshot({ path: join(process.env.ADMIN_WIDTH_SHOTS, `${job.width}${job.path.replace(/[^a-z0-9-]+/gi, '_')}.png`) });
    await page.context().close();
  }
};
await Promise.all([one(), one()]);
await browser.close();
server.close();
console.log(`${pages.length} pages at 360 and 412 px: ${failed === 0 ? 'none is wider than the screen' : `${failed} failed`}${blank ? `, ${blank} showed nothing` : ''}`);
process.exit(failed ? 1 : 0);
