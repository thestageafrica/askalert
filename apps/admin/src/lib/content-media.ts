/** Pictures for announcements, emails and posts: made small in the browser, checked again by the server. */
import type { AskAlertSupabase } from '@askalert/db';

type StorageApi = { storage: { from: (bucket: string) => { upload: (path: string, body: Blob, options: { contentType: string; upsert: boolean }) => Promise<{ error: { message?: string } | null }> } } };
export type ContentKind = 'announcement' | 'mail' | 'blog';

export const contentUrl = (path: string): string => `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''}/storage/v1/object/public/content-media/${path}`;

/** Tries smaller sizes and lower quality until the picture fits. Null when the file is not a picture. */
async function shrink(file: File, maxBytes: number, maxSide: number, type: 'image/webp' | 'image/jpeg'): Promise<Blob | null> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return null;
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!bitmap) return null;
  for (const side of [maxSide, maxSide * 0.75, maxSide * 0.5]) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.82, 0.7, 0.55]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
      if (blob && blob.size <= maxBytes) return blob;
    }
  }
  return null;
}

/** Email programs do not all show WebP, so mail pictures are JPEG. */
export async function uploadContent(client: AskAlertSupabase, kind: ContentKind, file: File, maxBytes: number, type: 'image/webp' | 'image/jpeg' = kind === 'mail' ? 'image/jpeg' : 'image/webp'): Promise<{ path: string } | { problem: string }> {
  const blob = await shrink(file, maxBytes, kind === 'blog' ? 1280 : 1000, type);
  if (!blob) return { problem: 'Choose a JPG, PNG or WebP picture.' };
  // Some browsers cannot write WebP and give back PNG.
  const path = `${kind}/${crypto.randomUUID()}.${blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg'}`;
  const { error } = await (client as unknown as StorageApi).storage.from('content-media').upload(path, blob, { contentType: blob.type, upsert: false });
  return error ? { problem: 'The picture was not saved. Your role may not add pictures here, or the connection was lost.' } : { path };
}
