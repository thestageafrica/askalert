/**
 * Writes public/site-shots/get-app-qr.svg: a QR code for https://askalert.com/#get-app (or the address given), so no QR package
 * is needed. Byte mode, error correction M, the smallest version that fits, the mask with the lowest penalty (ISO/IEC 18004).
 * `pnpm --filter @askalert/web qr:site [url]`. scripts/site-qr.check.mjs reads the file back with a QR reader.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Error correction M: [data codewords per block group..] per version 1-10: total codewords, ecc per block, blocks (g1 count, g1 size, g2 count, g2 size).
const TABLE = {
  1: [26, 10, 1, 16, 0, 0], 2: [44, 16, 1, 28, 0, 0], 3: [70, 26, 1, 44, 0, 0], 4: [100, 18, 2, 32, 0, 0], 5: [134, 24, 2, 43, 0, 0],
  6: [172, 16, 4, 27, 0, 0], 7: [196, 18, 4, 31, 0, 0], 8: [242, 22, 2, 38, 2, 39], 9: [292, 22, 3, 36, 2, 37], 10: [346, 26, 4, 43, 1, 44],
};
const ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };

// GF(256) with 0x11d.
const EXP = new Array(512);
const LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i += 1) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) { next[j] ^= poly[j]; next[j + 1] ^= mul(poly[j], EXP[i]); }
    poly = next;
  }
  return poly;
}
function rsRemainder(data, degree) {
  const gen = rsGenerator(degree);
  const out = [...data, ...new Array(degree).fill(0)];
  for (let i = 0; i < data.length; i += 1) {
    const f = out[i];
    if (f !== 0) for (let j = 0; j < gen.length; j += 1) out[i + j] ^= mul(gen[j], f);
  }
  return out.slice(data.length);
}

export function encode(text) {
  const bytes = [...Buffer.from(text, 'utf8')];
  let version = 1;
  for (; version <= 10; version += 1) {
    const [, , c1, s1, c2, s2] = TABLE[version];
    const capacity = c1 * s1 + c2 * s2;
    const countBits = version < 10 ? 8 : 16;
    if (4 + countBits + bytes.length * 8 <= capacity * 8) break;
  }
  if (version > 10) throw new Error('text too long for this small encoder');
  const [, eccLen, c1, s1, c2, s2] = TABLE[version];
  const dataLen = c1 * s1 + c2 * s2;

  // Bit stream: mode 0100, count, bytes, terminator, pad to bytes, pad codewords.
  const bits = [];
  const put = (value, n) => { for (let i = n - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1); };
  put(0b0100, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, dataLen * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < dataLen; pad ^= 0xec ^ 0x11) data.push(pad);

  // Blocks, error correction, interleave.
  const blocks = [];
  let at = 0;
  for (const [count, size] of [[c1, s1], [c2, s2]]) {
    for (let i = 0; i < count; i += 1) { const d = data.slice(at, at + size); at += size; blocks.push({ d, e: rsRemainder(d, eccLen) }); }
  }
  const stream = [];
  const longest = Math.max(...blocks.map((b) => b.d.length));
  for (let i = 0; i < longest; i += 1) for (const b of blocks) if (i < b.d.length) stream.push(b.d[i]);
  for (let i = 0; i < eccLen; i += 1) for (const b of blocks) stream.push(b.e[i]);

  const size = version * 4 + 17;
  const grid = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => { grid[y][x] = dark; fixed[y][x] = true; };

  // Finders and separators.
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy += 1) for (let dx = -4; dx <= 4; dx += 1) {
      const x = cx + dx; const y = cy + dy;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      set(x, y, d !== 2 && d !== 4);
    }
  }
  // Timing.
  for (let i = 8; i < size - 8; i += 1) { set(i, 6, i % 2 === 0); set(6, i, i % 2 === 0); }
  // Alignment.
  const centres = ALIGN[version];
  for (const cy of centres) for (const cx of centres) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === size - 7) || (cx === size - 7 && cy === 6)) continue;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  // Reserve format areas and the dark module.
  for (let i = 0; i < 9; i += 1) { fixed[8][i] = true; fixed[i][8] = true; }
  for (let i = 0; i < 8; i += 1) { fixed[8][size - 1 - i] = true; fixed[size - 1 - i][8] = true; }
  set(8, size - 8, true);
  // Version info is only for version 7 and up.
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const info = (version << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const dark = ((info >>> i) & 1) === 1;
      const a = size - 11 + (i % 3); const b = Math.floor(i / 3);
      set(a, b, dark); set(b, a, dark);
    }
  }

  // Data, zig-zag from the bottom right.
  const all = [];
  for (const cw of stream) for (let i = 7; i >= 0; i -= 1) all.push(((cw >>> i) & 1) === 1);
  let k = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!fixed[y][x]) { grid[y][x] = k < all.length ? all[k] : false; k += 1; }
      }
    }
  }

  const MASKS = [
    (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];
  const withFormat = (g, mask) => {
    const data5 = (0b00 << 3) | mask; // M = 00
    let rem = data5;
    for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const info = ((data5 << 10) | rem) ^ 0x5412;
    const bit = (i) => ((info >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i += 1) g[i][8] = bit(i);
    g[7][8] = bit(6); g[8][8] = bit(7); g[8][7] = bit(8);
    for (let i = 9; i < 15; i += 1) g[8][14 - i] = bit(i);
    for (let i = 0; i < 8; i += 1) g[8][size - 1 - i] = bit(i);
    for (let i = 8; i < 15; i += 1) g[size - 15 + i][8] = bit(i);
    g[size - 8][8] = true;
  };
  const penalty = (g) => {
    let score = 0;
    const lines = [...g, ...g[0].map((_, x) => g.map((row) => row[x]))];
    for (const line of lines) {
      let run = 1;
      for (let i = 1; i <= line.length; i += 1) {
        if (i < line.length && line[i] === line[i - 1]) run += 1;
        else { if (run >= 5) score += run - 2; run = 1; }
      }
      const s = line.map((v) => (v ? 1 : 0)).join('');
      score += 40 * ((s.match(/(?=10111010000)/g) ?? []).length + (s.match(/(?=00001011101)/g) ?? []).length);
    }
    for (let y = 0; y < size - 1; y += 1) for (let x = 0; x < size - 1; x += 1) {
      const v = g[y][x];
      if (v === g[y][x + 1] && v === g[y + 1][x] && v === g[y + 1][x + 1]) score += 3;
    }
    const dark = g.flat().filter(Boolean).length;
    score += Math.floor(Math.abs((dark * 20) / (size * size) - 10)) * 10;
    return score;
  };

  let best = null;
  for (let m = 0; m < 8; m += 1) {
    const g = grid.map((row, y) => row.map((v, x) => (fixed[y][x] ? v : v !== MASKS[m](x, y))));
    withFormat(g, m);
    const p = penalty(g);
    if (!best || p < best.p) best = { g, p };
  }
  return best.g;
}

export function toSvg(modules, { quiet = 4, dark = '#0A1A5C', light = '#FFFFFF' } = {}) {
  const n = modules.length + quiet * 2;
  let path = '';
  modules.forEach((row, y) => row.forEach((on, x) => { if (on) path += `M${x + quiet} ${y + quiet}h1v1h-1z`; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${n * 8}" height="${n * 8}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="${light}"/><path fill="${dark}" d="${path}"/></svg>\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const url = process.argv[2] ?? 'https://askalert.com/#get-app';
  const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'site-shots', 'get-app-qr.svg');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, toSvg(encode(url)));
  console.log(`wrote ${out} for ${url}`);
}
