const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_PER_THREAD = 20;

export type PreparedChatImage = {
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  url: string;
  bytes: number;
};

export function countThreadImages(mediaCounts: number[]): number {
  return mediaCounts.reduce((sum, n) => sum + n, 0);
}

/** Shrinks a photo to a size that is quick to send. Returns the file itself, not a link to it. */
export async function compressChatImage(
  file: File,
  existingCount: number,
): Promise<{ ok: true; blob: Blob; mime: PreparedChatImage['mime'] } | { ok: false; error: string }> {
  if (existingCount >= MAX_PER_THREAD) {
    return { ok: false, error: 'This chat already has the most photos it can hold.' };
  }
  if (!ALLOWED.has(file.type)) {
    return { ok: false, error: 'Use JPEG, PNG or WebP only.' };
  }
  if (file.size > MAX_BYTES * 2) {
    return { ok: false, error: 'Photo is too large. Max 3 MB after compress.' };
  }

  try {
    const bitmap = await createImageBitmap(file);
    const maxEdge = 1280;
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { ok: false, error: 'Could not compress that photo.' };
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const mime: PreparedChatImage['mime'] =
      file.type === 'image/png' ? 'image/png' : file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, mime, mime === 'image/jpeg' ? 0.82 : 0.92),
    );
    if (!blob) {
      return { ok: false, error: 'Could not compress that photo.' };
    }
    if (blob.size > MAX_BYTES) {
      return { ok: false, error: 'Photo is still over 3 MB after compress.' };
    }
    return { ok: true, blob, mime };
  } catch {
    return { ok: false, error: 'Could not read that photo.' };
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
