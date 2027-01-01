/**
 * `pnpm og:build`: the share pictures (1200 x 630 PNG, under 300 KB) and the banner art, drawn by a browser from the HTML below.
 * The logo is the real file public/brand/askalert-logo-reversed.png (orange and white, made for navy). The font is the site's own
 * Plus Jakarta Sans, read from the last `next build` (apps/web/out), so run `pnpm --filter @askalert/web build` first.
 * Writes public/og/<variant>-v2.png and public/site-shots/banner-bg.webp. Change the -v2 in lib/share-image.ts with the pictures.
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(web, 'public');
const css = join(web, 'out', '_next', 'static', 'css');
const media = join(web, 'out', '_next', 'static', 'media');

function siteFont() {
  let files;
  try {
    files = readdirSync(css).filter((f) => f.endsWith('.css'));
  } catch {
    throw new Error('No apps/web/out: run `pnpm --filter @askalert/web build` first, so the site font can be used.');
  }
  for (const f of files) {
    const text = readFileSync(join(css, f), 'utf8');
    // The Latin part of the variable font (unicode-range starting u+00??).
    const m = /@font-face\{font-family:Plus Jakarta Sans;[^}]*src:url\(\/_next\/static\/media\/([^)]+\.woff2)\)[^}]*unicode-range:u\+00\?\?/.exec(text);
    if (m) return readFileSync(join(media, m[1]));
  }
  throw new Error('Plus Jakarta Sans was not found in the built CSS.');
}

const VARIANTS = {
  default: { headline: 'Tell AskAlert what you need.', sub: 'Verified vendors in Lagos. Compare offers. Choose who to hire.' },
  plans: { headline: 'Plans that start free', sub: 'Clear monthly limits for buyers and vendors in Lagos, Nigeria.' },
  'how-it-works': { headline: 'Ask once. Compare offers. Choose.', sub: 'How AskAlert works, from your first message to a booked job.' },
  blog: { headline: 'From the AskAlert blog', sub: 'Tips and news for getting jobs done in Lagos, Nigeria.' },
};

const NAVY = '#0A1A5C';
const ORANGE = '#FF7500';

function page({ headline, sub }, text = true) {
  return `<!doctype html><html><head><style>
@font-face { font-family: 'Site'; src: url('https://og.local/font.woff2') format('woff2'); font-weight: 200 800; }
* { margin: 0; box-sizing: border-box; }
html, body { width: 1200px; height: 630px; }
body { position: relative; overflow: hidden; background: ${NAVY}; font-family: 'Site', system-ui, sans-serif; color: #fff; -webkit-font-smoothing: antialiased; }
.c { position: absolute; border-radius: 50%; }
.c1 { width: 620px; height: 620px; right: -190px; top: -260px; background: radial-gradient(circle at 40% 60%, #1b2f86 0%, #13237240 60%, transparent 72%); }
.c2 { width: 520px; height: 520px; left: -220px; bottom: -300px; background: radial-gradient(circle, #15267a 0%, #10205f80 55%, transparent 72%); }
.c3 { width: 240px; height: 240px; right: 140px; bottom: -120px; border: 2px solid #ffffff12; }
.glow { position: absolute; width: 420px; height: 420px; right: 80px; top: 120px; border-radius: 50%; background: radial-gradient(circle, ${ORANGE}26, transparent 65%); }
.safe { position: absolute; inset: 64px 80px 60px 80px; display: flex; flex-direction: column; }
.logo { height: 74px; width: auto; align-self: flex-start; }
h1 { margin-top: 84px; font-size: 70px; line-height: 1.04; font-weight: 800; letter-spacing: -0.035em; max-width: 1040px; }
p.sub { margin-top: 24px; font-size: 31px; line-height: 1.3; font-weight: 500; color: #ffffffd9; max-width: 1040px; }
.rule { margin-top: 30px; width: 96px; height: 7px; border-radius: 4px; background: ${ORANGE}; }
.foot { margin-top: auto; display: flex; justify-content: space-between; align-items: flex-end; }
.tag { font-size: 30px; font-weight: 800; color: ${ORANGE}; letter-spacing: -0.01em; }
.url { font-size: 24px; font-weight: 600; color: #ffffffb3; }
</style></head><body>
<div class="c c1"></div><div class="c c2"></div><div class="c c3"></div><div class="glow"></div>
${text ? `<div class="safe">
  <img class="logo" src="https://og.local/logo.png" alt="">
  <h1>${headline}</h1>
  <p class="sub">${sub}</p>
  <div class="rule"></div>
  <div class="foot"><span class="tag">Ask. Alert. Delivered.</span><span class="url">askalert.com</span></div>
</div>` : ''}
</body></html>`;
}

const font = siteFont();
const logo = readFileSync(join(pub, 'brand', 'askalert-logo-reversed.png'));
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
const tab = await context.newPage();
await tab.route('https://og.local/**', (route) => {
  const url = route.request().url();
  if (url.endsWith('font.woff2')) return route.fulfill({ body: font, contentType: 'font/woff2' });
  if (url.endsWith('logo.png')) return route.fulfill({ body: logo, contentType: 'image/png' });
  return route.fulfill({ status: 404, body: '' });
});

mkdirSync(join(pub, 'og'), { recursive: true });
for (const [name, words] of Object.entries(VARIANTS)) {
  await tab.goto('https://og.local/blank');
  await tab.setContent(page(words), { waitUntil: 'load' });
  await tab.evaluate(() => document.fonts.ready);
  const file = join(pub, 'og', `${name}-v2.png`);
  writeFileSync(file, await tab.screenshot({ type: 'png', clip: { x: 0, y: 0, width: 1200, height: 630 } }));
  const kb = Math.round(statSync(file).size / 1024);
  console.log(`og/${name}-v2.png  1200x630  ${kb} KB${kb > 300 ? '  TOO BIG' : ''}`);
  if (kb > 300) process.exitCode = 1;
}

// The banner art: the same shapes with no words, 1200 x 600 (600 x 300 at 2x), WebP from the browser's own encoder.
await tab.setViewportSize({ width: 1200, height: 600 });
await tab.setContent(page(VARIANTS.default, false).replace('height: 630px', 'height: 600px'), { waitUntil: 'load' });
const png = await tab.screenshot({ type: 'png' });
const webp = await tab.evaluate(async (b64) => {
  const img = new Image();
  img.src = `data:image/png;base64,${b64}`;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  c.getContext('2d').drawImage(img, 0, 0);
  return c.toDataURL('image/webp', 0.72).split(',')[1];
}, png.toString('base64'));
mkdirSync(join(pub, 'site-shots'), { recursive: true });
const bannerFile = join(pub, 'site-shots', 'banner-bg.webp');
writeFileSync(bannerFile, Buffer.from(webp, 'base64'));
const bkb = Math.round(statSync(bannerFile).size / 1024);
console.log(`site-shots/banner-bg.webp  1200x600  ${bkb} KB${bkb > 60 ? '  TOO BIG' : ''}`);
if (bkb > 60) process.exitCode = 1;
await browser.close();
