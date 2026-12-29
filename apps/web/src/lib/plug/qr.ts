/**
 * A QR code for the invite link, drawn here so that no code is sent to a drawing service and no package is needed. Byte mode, version 3,
 * error correction M: up to 42 characters, which is enough for https://www.askalert.com/p/ and a code.
 */
const SIZE = 29;
const DATA = 44;
const ECC = 26;
export const QR_MAX = 42;

const EXP: number[] = [];
const LOG: number[] = [];
for (let i = 0, x = 1; i < 255; i += 1) {
  EXP[i] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x & 128 ? 0x11d : 0);
}
const mul = (a: number, b: number): number => (a && b ? (EXP[((LOG[a] ?? 0) + (LOG[b] ?? 0)) % 255] ?? 0) : 0);

function codewords(text: string): number[] {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > QR_MAX) throw new Error('qr_too_long');
  const bits = ['0100', bytes.length.toString(2).padStart(8, '0'), ...Array.from(bytes, (b) => b.toString(2).padStart(8, '0')), '0000'].join('');
  const data = (bits.match(/.{1,8}/g) ?? []).map((b) => parseInt(b.padEnd(8, '0'), 2));
  for (let pad = 0xec; data.length < DATA; pad ^= 0xec ^ 0x11) data.push(pad);
  let generator = [1];
  for (let i = 0; i < ECC; i += 1) {
    const next = [...generator, 0];
    generator.forEach((c, j) => { next[j + 1] = (next[j + 1] ?? 0) ^ mul(c, EXP[i] ?? 0); });
    generator = next;
  }
  const rest = [...data, ...new Array<number>(ECC).fill(0)];
  for (let i = 0; i < DATA; i += 1) {
    const lead = rest[i] ?? 0;
    generator.forEach((c, j) => { rest[i + j] = (rest[i + j] ?? 0) ^ mul(c, lead); });
  }
  return [...data, ...rest.slice(DATA)];
}

/** Rows of dark (true) and light modules. */
export function qrMatrix(text: string): boolean[][] {
  const grid: (boolean | null)[][] = Array.from({ length: SIZE }, () => new Array<boolean | null>(SIZE).fill(null));
  const set = (r: number, c: number, dark: boolean) => { const row = grid[r]; if (row && c >= 0 && c < SIZE) row[c] = dark; };
  const square = (r0: number, c0: number, half: number, dark: (d: number) => boolean) => {
    for (let r = -half; r <= half; r += 1) for (let c = -half; c <= half; c += 1) set(r0 + r, c0 + c, dark(Math.max(Math.abs(r), Math.abs(c))));
  };
  for (const [r, c] of [[3, 3], [3, SIZE - 4], [SIZE - 4, 3]] as const) square(r, c, 4, (d) => d !== 2 && d !== 4);
  square(22, 22, 2, (d) => d !== 1);
  for (let i = 8; i < SIZE - 8; i += 1) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // Correction level M with mask 0, and its check bits.
  const format = 0b101010000010010;
  const bit = (i: number) => ((format >> i) & 1) === 1;
  for (let i = 0; i < 15; i += 1) {
    if (i < 6) set(i, 8, bit(i)); else if (i < 8) set(i + 1, 8, bit(i)); else set(SIZE - 15 + i, 8, bit(i));
    if (i < 8) set(8, SIZE - 1 - i, bit(i)); else if (i === 8) set(8, 7, bit(i)); else set(8, 14 - i, bit(i));
  }
  set(SIZE - 8, 8, true);

  const words = codewords(text);
  let at = 0;
  let up = true;
  for (let right = SIZE - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < SIZE; step += 1) {
      const r = up ? SIZE - 1 - step : step;
      for (const c of [right, right - 1]) {
        if (grid[r]?.[c] !== null) continue;
        const dark = (((words[at >> 3] ?? 0) >> (7 - (at & 7))) & 1) === 1;
        at += 1;
        set(r, c, dark !== ((r + c) % 2 === 0));
      }
    }
    up = !up;
  }
  return grid.map((row) => row.map((cell) => cell === true));
}
/** One path for all dark modules, on a grid of `size`, with the four light modules around it that readers need. */
export function qrPath(text: string): { path: string; size: number } {
  const path = qrMatrix(text).flatMap((row, r) => row.flatMap((dark, c) => (dark ? [`M${c + 4} ${r + 4}h1v1h-1z`] : []))).join('');
  return { path, size: SIZE + 8 };
}
