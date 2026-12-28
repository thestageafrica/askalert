import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { MAX_PIXELS, findQr, processPhoto } from './photo.js';
import { runPhoto } from './run-photo.js';

/** A real QR code (https://askalert.example/t), one character for each square. */
const QR = [
  '1111111000100011001111111',
  '1000001001000111001000001',
  '1011101010010001001011101',
  '1011101001001010001011101',
  '1011101001001101101011101',
  '1000001000111101001000001',
  '1111111010101010101111111',
  '0000000010010101100000000',
  '1110111110001100011000100',
  '0010010001011100101000001',
  '1011111010111010101110111',
  '0011010111101110001100010',
  '1100101000111100011001011',
  '0000010011110000111001001',
  '1000001001001000000100111',
  '0101100100111111101010010',
  '1010101100100100111111000',
  '0000000010101111100011011',
  '1111111011000011101011011',
  '1000001010101100100011011',
  '1011101011011100111111000',
  '1011101001000001000111100',
  '1011101011100001000010001',
  '1000001010011101110011010',
  '1111111010001101111100011',
];

/** A made-up scene: a colour ramp with texture and blocks. No photo of a person or a place is used in these tests. */
function scene(width: number, height: number) {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 3;
      const block = (Math.floor(x / 90) + Math.floor(y / 70)) % 3;
      data[at] = (x * 255) / width;
      data[at + 1] = 60 + block * 50 + ((x * 7 + y * 13) % 17);
      data[at + 2] = (y * 255) / height;
    }
  }
  return sharp(data, { raw: { width, height, channels: 3 } });
}

async function qrImage(size: number, { dark = '#000000', light = '#ffffff' } = {}) {
  const cells = QR.length + 8;
  const squares = QR.flatMap((row, y) => [...row].map((bit, x) => (bit === '1' ? `<rect x="${x + 4}" y="${y + 4}" width="1" height="1"/>` : ''))).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${cells} ${cells}" shape-rendering="crispEdges"><rect width="${cells}" height="${cells}" fill="${light}"/><g fill="${dark}">${squares}</g></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function withQr(options: { angle?: number; size?: number; dark?: string; light?: string } = {}) {
  const code = await sharp(await qrImage(options.size ?? 330, options)).rotate(options.angle ?? 0, { background: '#777777' }).png().toBuffer();
  return scene(1600, 1200).composite([{ input: code, left: 620, top: 380 }]).jpeg({ quality: 80 }).toBuffer();
}

const soon = () => Date.now() + 20_000;
const work = (bytes: Uint8Array) => processPhoto(bytes, soon());
const holds = (bytes: Uint8Array, text: string) => Buffer.from(bytes).includes(text);

describe('photos drawn again', () => {
  it('makes a photo at most 1600 px and a small copy at most 400 px, with no QR code found', async () => {
    const made = await work(await scene(3000, 2000).jpeg().toBuffer());
    const [image, thumb] = [await sharp(made.image).metadata(), await sharp(made.thumb).metadata()];
    expect([made.mimeType, image.width, image.height, thumb.format, thumb.width, thumb.height, made.hasQr]).toEqual(['image/jpeg', 1600, 1067, 'jpeg', 400, 267, false]);
  }, 15_000);

  it('takes out location, camera and anything after the picture, and keeps it the right way up', async () => {
    const tagged = await scene(800, 600).jpeg().withMetadata({ orientation: 6 })
      .withExifMerge({ IFD0: { Make: 'CAMERA-MAKER' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '6/1 26/1 0/1' } }).toBuffer();
    expect((await sharp(tagged).metadata()).orientation).toBe(6);
    const made = await work(Buffer.concat([tagged, Buffer.from('HIDDEN-TAIL')]));
    const image = await sharp(made.image).metadata();
    expect([image.exif, image.xmp, image.iptc, image.orientation]).toEqual([undefined, undefined, undefined, undefined]);
    expect([image.width, image.height]).toEqual([600, 800]);
    expect([holds(tagged, 'CAMERA-MAKER'), holds(made.image, 'CAMERA-MAKER'), holds(made.image, 'HIDDEN-TAIL')]).toEqual([true, false, false]);
  }, 15_000);

  it('keeps a WebP a WebP and a PNG a PNG', async () => {
    for (const [mime, bytes] of [['image/webp', await scene(500, 500).webp().toBuffer()], ['image/png', await scene(300, 300).png().toBuffer()]] as const) {
      const made = await work(bytes);
      expect(made.mimeType).toBe(mime);
      expect(`image/${(await sharp(made.image).metadata()).format}`).toBe(mime);
    }
  }, 15_000);

  it('keeps only the first frame of an animated picture', async () => {
    const frames = await Promise.all(['#ff0000', '#0000ff'].map((background) => sharp({ create: { width: 40, height: 40, channels: 3, background } }).png().toBuffer()));
    const moving = await sharp(frames, { join: { animated: true } }).webp({ loop: 0, delay: [100, 100] }).toBuffer();
    expect((await sharp(moving, { animated: true }).metadata()).pages).toBe(2);
    const made = await work(moving);
    expect((await sharp(made.image, { animated: true }).metadata()).pages ?? 1).toBe(1);
  }, 15_000);
});

describe('QR codes', () => {
  it.each([
    ['straight', {}],
    ['turned a little', { angle: 20 }],
    ['turned 45 degrees', { angle: 45 }],
    ['upside down', { angle: 180 }],
    ['faint', { dark: '#8a8a8a', light: '#b4b4b4' }],
    ['small', { size: 170 }],
    ['light on dark', { dark: '#ffffff', light: '#111111' }],
  ])('finds one that is %s', async (_name, options) => {
    expect((await work(await withQr(options))).hasQr).toBe(true);
  }, 15_000);

  it('out of time is an error, not "none found"', async () => {
    await expect(findQr(await scene(400, 300).png().toBuffer(), Date.now() - 1)).rejects.toMatchObject({ code: 'photo_timeout' });
  });
});

describe('files it will not draw', () => {
  it('refuses a small file that claims a huge picture', async () => {
    const bomb = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: '#000' } }).png().toBuffer();
    expect(bomb.length).toBeLessThan(400_000);
    expect(9000 * 9000).toBeGreaterThan(MAX_PIXELS);
    await expect(work(bomb)).rejects.toMatchObject({ code: 'too_many_pixels' });
  }, 15_000);

  it('refuses a cut-off photo and a file that is no photo', async () => {
    const whole = await scene(800, 600).jpeg().toBuffer();
    await expect(work(whole.subarray(0, whole.length / 2))).rejects.toMatchObject({ code: 'photo_error' });
    await expect(work(Buffer.from('not a picture at all'))).rejects.toMatchObject({ name: 'PhotoError' });
    await expect(work(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'))).rejects.toMatchObject({ code: 'not_a_photo' });
  });

  it('ends the thread when a photo takes too long, or when it dies', async () => {
    const thread = (code: string) => new URL(`data:text/javascript,${encodeURIComponent(code)}`);
    await expect(runPhoto(new Uint8Array(1), { worker: thread('for(;;){}'), stopMs: 300 })).rejects.toMatchObject({ code: 'photo_timeout' });
    await expect(runPhoto(new Uint8Array(1), { worker: thread('throw new Error("broken")') })).rejects.toMatchObject({ code: 'photo_error' });
  });
});
