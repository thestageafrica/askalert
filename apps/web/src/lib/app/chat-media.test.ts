import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAppLimits } from './app-limits';
import { compressChatImage, fitWithin } from './chat-media';

setAppLimits({ chat_photo_mb: 3, chat_photos_per_chat: 20 });

type Encoded = { width: number; height: number; mime: string; quality: number | undefined };
let encoded: Encoded[];
let sizeOf: (e: Encoded) => number;

/** A browser with a camera picture of the given size. */
function browser(width: number, height: number) {
  const close = vi.fn();
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width, height, close })));
  vi.stubGlobal('document', {
    createElement: () => {
      const canvas = {
        width: 0,
        height: 0,
        getContext: () => ({ fillRect: vi.fn(), drawImage: vi.fn(), fillStyle: '' }),
        toBlob: (done: (b: Blob) => void, mime: string, quality?: number) => {
          const e = { width: canvas.width, height: canvas.height, mime, quality };
          encoded.push(e);
          done(new Blob([new Uint8Array(sizeOf(e))], { type: mime }));
        },
      };
      return canvas;
    },
  });
  return close;
}
const file = (type: string, bytes = 9_000_000) => new File([new Uint8Array(bytes)], 'x', { type });

describe('chat photos before upload', () => {
  beforeEach(() => { encoded = []; sizeOf = () => 1000; });
  afterEach(() => vi.unstubAllGlobals());

  it('fits the longest side and never makes a picture larger', () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000, 400)).toEqual({ width: 300, height: 400 });
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(5000, 1, 400)).toEqual({ width: 400, height: 1 });
  });

  it('scales a JPEG to 1600 px, encodes it again, and makes a 400 px picture for the list', async () => {
    const close = browser(4032, 3024);
    const original = file('image/jpeg');
    const out = await compressChatImage(original, 0);
    expect(out.ok && out.mime).toBe('image/jpeg');
    expect(out.ok && out.blob).not.toBe(original);
    expect(encoded).toEqual([
      { width: 1600, height: 1200, mime: 'image/jpeg', quality: 0.82 },
      { width: 400, height: 300, mime: 'image/jpeg', quality: 0.7 },
    ]);
    expect(close).toHaveBeenCalledOnce();
  });

  it('keeps a PNG a PNG, unless it is still over the limit', async () => {
    browser(2000, 1000);
    const small = await compressChatImage(file('image/png'), 0);
    expect(small.ok && small.mime).toBe('image/png');
    sizeOf = (e) => (e.mime === 'image/png' ? 4_000_000 : 1000);
    const large = await compressChatImage(file('image/png'), 0);
    expect(large.ok && large.mime).toBe('image/jpeg');
  });

  it('draws a WebP again as a JPEG, which leaves its location behind, with a small picture for the list', async () => {
    browser(1000, 1000);
    const original = file('image/webp', 5000);
    const out = await compressChatImage(original, 0);
    expect(out.ok && out.mime).toBe('image/jpeg');
    expect(out.ok && out.blob).not.toBe(original);
    expect(encoded.at(-1)).toEqual({ width: 400, height: 400, mime: 'image/jpeg', quality: 0.7 });
  });

  it('refuses other files, and one the browser cannot read', async () => {
    expect((await compressChatImage(file('application/pdf', 10), 0)).ok).toBe(false);
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('bad'); }));
    expect((await compressChatImage(file('image/jpeg', 10), 0)).ok).toBe(false);
  });
});
