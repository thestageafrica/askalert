import jsqr from 'jsqr';
import sharp from 'sharp';

// The package is one CommonJS function; its types describe a module around it.
const jsQR = jsqr as unknown as typeof jsqr.default;

/**
 * One photo: decoded, drawn again at 1600 px at most, a 400 px copy made, and searched for a QR code. Nothing of the first
 * file is kept but its pixels, so location, camera data and anything hidden after the picture are gone. An animated file
 * keeps its first frame only. Any problem throws: the caller must treat that as "not checked", never as "nothing found".
 */
export type PhotoType = 'image/jpeg' | 'image/png' | 'image/webp';
export type PhotoResult = { mimeType: PhotoType; image: Uint8Array; thumb: Uint8Array; hasQr: boolean };
export type PhotoErrorCode = 'not_a_photo' | 'too_many_pixels' | 'too_large_after' | 'photo_timeout' | 'photo_error';

export class PhotoError extends Error {
  readonly code: PhotoErrorCode;
  constructor(code: PhotoErrorCode) {
    super(code);
    this.name = 'PhotoError';
    this.code = code;
  }
}

/** Room for a 48 megapixel phone camera. A small file that claims more is a decompression bomb. */
export const MAX_PIXELS = 50_000_000;
export const PHOTO_EDGE = 1600;
export const THUMB_EDGE = 400;
const MAX_OUTPUT_BYTES = 5 * 1024 * 1024;
const DECODE_SECONDS = 10;
const TYPES: Record<string, PhotoType> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

// One picture at a time on a small machine that ClamAV shares.
sharp.cache(false);
sharp.concurrency(1);

const open = (bytes: Uint8Array) =>
  sharp(bytes, { limitInputPixels: MAX_PIXELS, pages: 1, failOn: 'error' }).timeout({ seconds: DECODE_SECONDS });

async function encode(bytes: Uint8Array, mimeType: PhotoType): Promise<Uint8Array> {
  // autoOrient turns the picture the way the camera said, because that note is about to be removed.
  const drawn = () => open(bytes).autoOrient().resize({ width: PHOTO_EDGE, height: PHOTO_EDGE, fit: 'inside', withoutEnlargement: true });
  if (mimeType === 'image/jpeg') return drawn().jpeg({ quality: 82 }).toBuffer();
  if (mimeType === 'image/webp') return drawn().webp({ quality: 82 }).toBuffer();
  const exact = await drawn().png({ compressionLevel: 9 }).toBuffer();
  return exact.length <= MAX_OUTPUT_BYTES ? exact : drawn().png({ palette: true, compressionLevel: 9 }).toBuffer();
}

/** Sizes, turns and contrast that together found every test code, cheapest first. About 1.5 seconds when there is none. */
const LOOKS = [
  { edge: 500, boost: false, angle: 0 },
  { edge: 500, boost: true, angle: 45 },
  { edge: 1000, boost: true, angle: 0 },
  { edge: 1000, boost: false, angle: 45 },
  { edge: PHOTO_EDGE, boost: false, angle: 0 },
];

/** True when any look finds a code. No reader finds every code. Out of time: throws, because the rest was not looked at. */
export async function findQr(image: Uint8Array, deadline: number): Promise<boolean> {
  for (const { edge, boost, angle } of LOOKS) {
    if (Date.now() > deadline) throw new PhotoError('photo_timeout');
    let look = sharp(image).flatten({ background: '#ffffff' }).greyscale().resize({ width: edge, height: edge, fit: 'inside' });
    if (boost) look = look.normalise().linear(1.8, -100);
    let { data, info } = await look.raw().toBuffer({ resolveWithObject: true });
    if (angle) {
      ({ data, info } = await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
        .rotate(angle, { background: '#ffffff' }).raw().toBuffer({ resolveWithObject: true }));
    }
    const pixels = new Uint8ClampedArray(info.width * info.height * 4).fill(255);
    for (let i = 0; i < info.width * info.height; i += 1) pixels.fill(data[i * info.channels] ?? 255, i * 4, i * 4 + 3);
    if (jsQR(pixels, info.width, info.height)) return true;
  }
  return false;
}

export async function processPhoto(bytes: Uint8Array, deadline: number): Promise<PhotoResult> {
  try {
    const { format, width, height } = await sharp(bytes, { limitInputPixels: false, pages: 1 }).metadata();
    const mimeType = TYPES[format ?? ''];
    if (!mimeType || !width || !height) throw new PhotoError('not_a_photo');
    if (width * height > MAX_PIXELS) throw new PhotoError('too_many_pixels');
    const image = await encode(bytes, mimeType);
    if (image.length > MAX_OUTPUT_BYTES) throw new PhotoError('too_large_after');
    const thumb = await sharp(image).flatten({ background: '#ffffff' }).resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 70 }).toBuffer();
    return { mimeType, image, thumb, hasQr: await findQr(image, deadline) };
  } catch (error) {
    if (error instanceof PhotoError) throw error;
    throw new PhotoError(error instanceof Error && /timeout/i.test(error.message) ? 'photo_timeout' : 'photo_error');
  }
}
