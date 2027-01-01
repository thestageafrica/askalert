/** Reads public/site-shots/get-app-qr.svg back with a QR reader (jsQR, already in the repo for the scanner) and prints what it says. */
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const store = join(here, '..', '..', '..', 'node_modules', '.pnpm');
const jsqrDir = readdirSync(store).find((d) => d.startsWith('jsqr@'));
if (!jsqrDir) throw new Error('jsqr is not in the pnpm store');
const jsQR = createRequire(import.meta.url)(join(store, jsqrDir, 'node_modules', 'jsqr'));
const svg = readFileSync(join(here, '..', 'public', 'site-shots', 'get-app-qr.svg'), 'utf8');

const browser = await chromium.launch();
const page = await browser.newPage();
const { w, h, px } = await page.evaluate(async (markup) => {
  const img = new Image();
  img.src = `data:image/svg+xml;base64,${btoa(markup)}`;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  return { w: c.width, h: c.height, px: Array.from(g.getImageData(0, 0, c.width, c.height).data) };
}, svg);
await browser.close();
const found = jsQR(Uint8ClampedArray.from(px), w, h);
console.log(found ? `QR reads: ${found.data}` : 'QR could not be read');
process.exit(found ? 0 : 1);
