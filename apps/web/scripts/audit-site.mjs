/**
 * `pnpm audit:site`: Lighthouse on the local build for Home, Plans, How it works and Contact, as a phone, and prints the four
 * scores for each. Targets: Performance 85+, Accessibility 95+, SEO 95+. Needs `pnpm --filter @askalert/web build` first, and
 * the Lighthouse package (not installed: the owner decides whether to add it). Never run against the live site.
 */
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'out');
if (!existsSync(out)) throw new Error('No apps/web/out: run `pnpm --filter @askalert/web build` first.');

let lighthouse;
let launch;
try {
  ({ default: lighthouse } = await import('lighthouse'));
  ({ launch } = await import('chrome-launcher'));
} catch {
  console.error('Lighthouse is not installed. Ask the owner before adding it: pnpm --filter @askalert/web add -D lighthouse chrome-launcher');
  process.exit(2);
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.mp4': 'video/mp4', '.webm': 'video/webm', '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.txt': 'text/plain', '.xml': 'application/xml' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0])).replace(/^([/\\])+/, '');
  let file = join(out, path);
  if (!file.startsWith(out)) return res.writeHead(403).end();
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) file = join(out, '404.html');
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'public, max-age=3600' });
  createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(4173, resolve));

const PAGES = ['/', '/plans/', '/how-it-works/', '/contact/'];
const chrome = await launch({ chromeFlags: ['--headless=new'] });
const rows = [];
for (const page of PAGES) {
  const result = await lighthouse(`http://localhost:4173${page}`, { port: chrome.port, output: 'json', formFactor: 'mobile', screenEmulation: { mobile: true, width: 390, height: 844, deviceScaleFactor: 2, disabled: false }, onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'] });
  const c = result.lhr.categories;
  const score = (k) => Math.round((c[k]?.score ?? 0) * 100);
  rows.push({ page, performance: score('performance'), accessibility: score('accessibility'), 'best-practices': score('best-practices'), seo: score('seo') });
}
await chrome.kill();
server.close();
console.table(rows);
const miss = rows.filter((r) => r.performance < 85 || r.accessibility < 95 || r.seo < 95);
if (miss.length) {
  console.log(`Below target: ${miss.map((r) => r.page).join(', ')}`);
  process.exitCode = 1;
}
