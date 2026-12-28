import { appLimit, overMb } from './app-limits';

const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp']);

export type PreparedChatImage = {
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  url: string;
  bytes: number;
};

export function countThreadImages(mediaCounts: number[]): number {
  return mediaCounts.reduce((sum, n) => sum + n, 0);
}

export const PHOTO_EDGE = 1600;
export const THUMB_EDGE = 400;

/** The size that fits inside `edge` on its longest side. Never larger than the original. */
export function fitWithin(width: number, height: number, edge: number): { width: number; height: number } {
  const scale = Math.min(1, edge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Drawing to a canvas and encoding again leaves out location and camera data. */
function redraw(bitmap: ImageBitmap, edge: number, mime: 'image/jpeg' | 'image/png', quality?: number): Promise<Blob | null> {
  const size = fitWithin(bitmap.width, bitmap.height, edge);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  if (mime === 'image/jpeg') {
    // A JPEG has no see-through parts; without this they turn black.
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, size.width, size.height);
  }
  ctx.drawImage(bitmap, 0, 0, size.width, size.height);
  return new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
}

/**
 * Makes a photo ready to send: it is scaled to at most 1600 px and encoded again, a WebP as a JPEG. Also makes the small picture for the chat list; the photo still sends if that fails.
 */
export async function compressChatImage(
  file: File,
  existingCount: number,
): Promise<{ ok: true; blob: Blob; mime: PreparedChatImage['mime']; thumb: Blob | null } | { ok: false; error: string }> {
  if (existingCount >= (appLimit('chat_photos_per_chat') ?? Infinity)) {
    return { ok: false, error: 'This chat already has the most photos it can hold.' };
  }
  if (!ALLOWED.has(file.type)) {
    return { ok: false, error: 'Use JPEG, PNG or WebP only.' };
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { ok: false, error: 'Could not read that photo.' };
  }
  try {
    let blob: Blob | null;
    // Every photo is drawn again, WebP too, so no location or camera data leaves the phone.
    let mime: 'image/jpeg' | 'image/png' = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    blob = await redraw(bitmap, PHOTO_EDGE, mime, mime === 'image/jpeg' ? 0.82 : undefined);
    // A camera picture saved as PNG stays large at any size; as a JPEG it fits.
    if (mime === 'image/png' && blob && overMb(blob.size, 'chat_photo_mb')) {
      mime = 'image/jpeg';
      blob = await redraw(bitmap, PHOTO_EDGE, mime, 0.82);
    }
    if (!blob) {
      return { ok: false, error: 'Could not make that photo smaller.' };
    }
    if (overMb(blob.size, 'chat_photo_mb')) {
      return { ok: false, error: `That photo is still over ${appLimit('chat_photo_mb')} MB. Pick a smaller one.` };
    }
    const thumb = await redraw(bitmap, THUMB_EDGE, 'image/jpeg', 0.7).catch(() => null);
    return { ok: true, blob, mime, thumb };
  } catch {
    return { ok: false, error: 'Could not make that photo smaller.' };
  } finally {
    bitmap.close();
  }
}

export async function prepareChatImage(
  file: File,
  existingCount: number,
): Promise<{ ok: true; image: PreparedChatImage } | { ok: false; error: string }> {
  const compressed = await compressChatImage(file, existingCount);
  if (!compressed.ok) {
    return compressed;
  }
  return {
    ok: true,
    image: { mime: compressed.mime, url: URL.createObjectURL(compressed.blob), bytes: compressed.blob.size },
  };
}
