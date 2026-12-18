import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import manifest from '../app/manifest';

const PUBLIC_DIR = join(process.cwd(), 'public');
const REPO_ROOT = join(process.cwd(), '..', '..');

function publicFile(servedPath: string): string {
  return join(PUBLIC_DIR, servedPath.split('?')[0]!);
}

type Png = { width: number; height: number; rgba: Uint8Array };

/** Minimal 8-bit RGBA, non-interlaced PNG decoder (no dependency). */
function decodePng(buf: Buffer): Png {
  expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  let pos = 8;
  let width = 0;
  let height = 0;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      expect(data[8]).toBe(8);
      expect(data[9]).toBe(6); // RGBA
      expect(data[12]).toBe(0); // not interlaced
    } else if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const cur = raw[y * (stride + 1) + 1 + x]!;
      const a = x >= 4 ? out[y * stride + x - 4]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + x]! : 0;
      const c = x >= 4 && y > 0 ? out[(y - 1) * stride + x - 4]! : 0;
      let v = cur;
      if (filter === 1) v = cur + a;
      else if (filter === 2) v = cur + b;
      else if (filter === 3) v = cur + ((a + b) >> 1);
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v = cur + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      out[y * stride + x] = v & 255;
    }
  }
  return { width, height, rgba: out };
}

const PNG_FILES: Array<[string, number]> = [
  ['icons/favicon-32.png', 32],
  ['icons/icon-192.png', 192],
  ['icons/icon-512.png', 512],
  ['icons/icon-maskable-512.png', 512],
  ['icons/badge-96.png', 96],
];

describe('push and app icon files', () => {
  it.each(PNG_FILES)('%s exists and is %ipx square', (file, size) => {
    const path = join(PUBLIC_DIR, file);
    expect(existsSync(path)).toBe(true);
    const png = decodePng(readFileSync(path));
    expect(png.width).toBe(size);
    expect(png.height).toBe(size);
  });

  it('favicon.ico exists and embeds 16, 32 and 48px frames', () => {
    const ico = readFileSync(join(PUBLIC_DIR, 'favicon.ico'));
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    const count = ico.readUInt16LE(4);
    const sizes = Array.from({ length: count }, (_, i) => ico[6 + i * 16]);
    expect(sizes).toEqual([16, 32, 48]);
  });

  it('badge is white on a transparent background with real transparency', () => {
    const { rgba, width, height } = decodePng(readFileSync(join(PUBLIC_DIR, 'icons/badge-96.png')));
    let transparent = 0;
    let visible = 0;
    for (let i = 0; i < width * height; i++) {
      const a = rgba[i * 4 + 3]!;
      if (a === 0) transparent += 1;
      if (a > 0) {
        visible += 1;
        // No colour: every visible pixel is white (only alpha carries the shape).
        expect([rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]]).toEqual([255, 255, 255]);
      }
    }
    const total = width * height;
    expect(transparent).toBeGreaterThan(0);
    expect(visible).toBeGreaterThan(0);
    // Not a solid square: a good share is empty, and corners are clear.
    expect(transparent / total).toBeGreaterThan(0.3);
    for (const [x, y] of [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]]) {
      expect(rgba[(y! * width + x!) * 4 + 3]).toBe(0);
    }
  });
});

describe('references point at files that exist', () => {
  it('manifest icons are served files', () => {
    const icons = manifest().icons ?? [];
    expect(icons.length).toBeGreaterThanOrEqual(3);
    for (const icon of icons) {
      expect(icon.src.startsWith('/')).toBe(true);
      expect(existsSync(publicFile(icon.src)), icon.src).toBe(true);
    }
    expect(icons.some((i) => i.purpose === 'maskable' && i.sizes === '512x512')).toBe(true);
  });

  it.each([
    ['supabase/functions/send-push/index.ts'],
    ['packages/channels/src/push-payload.ts'],
  ])('%s uses the 192px icon and the 96px badge', (file) => {
    const src = readFileSync(join(REPO_ROOT, file), 'utf8');
    const icon = /PUSH_ICON_PATH = '([^']+)'/.exec(src)?.[1];
    const badge = /PUSH_BADGE_PATH = '([^']+)'/.exec(src)?.[1];
    expect(icon).toBe('/icons/icon-192.png');
    expect(badge).toBe('/icons/badge-96.png');
    expect(existsSync(publicFile(icon!))).toBe(true);
    expect(existsSync(publicFile(badge!))).toBe(true);
    expect(src).toMatch(/icon: PUSH_ICON_PATH/);
    expect(src).toMatch(/badge: PUSH_BADGE_PATH/);
  });

  it('service worker defaults to the same icon and badge', () => {
    const sw = readFileSync(join(process.cwd(), 'src/app/sw.ts'), 'utf8');
    expect(sw).toContain("'/icons/badge-96.png'");
    expect(sw).toContain("'/icons/icon-192.png'");
    expect(sw).not.toMatch(/badge: '\/icons\/icon-192/);
  });
});
