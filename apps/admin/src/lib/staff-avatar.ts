/** The signed-in staff member's own photo, shown beside their replies and in the admin app. */
import type { AskAlertSupabase } from '@askalert/db';
import { cropSquare } from './staff-profile';

type StorageApi = {
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
  storage: {
    from: (bucket: string) => {
      upload: (path: string, body: Blob, options: { contentType: string; upsert: boolean }) => Promise<{ error: { message?: string } | null }>;
      getPublicUrl: (path: string) => { data: { publicUrl: string } };
    };
  };
};

const api = (db: AskAlertSupabase): StorageApi => db as unknown as StorageApi;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const SIDE = 512;

export function photoProblem(file: Pick<File, 'type' | 'size'>): string | null {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return 'Use a JPEG, PNG or WebP picture.';
  return file.size > MAX_PHOTO_BYTES ? 'That picture is larger than 5 MB. Choose a smaller one.' : null;
}

/** Cuts the chosen square out and saves it as a 512 by 512 WebP. */
export async function squarePhoto(picture: ImageBitmap, zoom: number, x: number, y: number): Promise<Blob | null> {
  const { left, top, side } = cropSquare(picture.width, picture.height, zoom, x, y);
  const canvas = document.createElement('canvas');
  canvas.width = SIDE;
  canvas.height = SIDE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture, left, top, side, side, 0, 0, SIDE, SIDE);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.86));
  // A browser that cannot write WebP gives a PNG instead, which the storage refuses.
  return blob?.type === 'image/webp' ? blob : null;
}

export async function saveMyStaffAvatar(db: AskAlertSupabase, userId: string, photo: Blob): Promise<string | null> {
  const path = `${userId}/${Date.now()}.webp`;
  const up = await api(db).storage.from('staff-photos').upload(path, photo, { contentType: 'image/webp', upsert: false });
  if (up.error) return null;
  const url = api(db).storage.from('staff-photos').getPublicUrl(path).data.publicUrl;
  const { data, error } = await api(db).rpc('set_my_staff_avatar', { p_url: url });
  return error || typeof data !== 'string' ? null : data;
}

export async function removeMyStaffAvatar(db: AskAlertSupabase): Promise<boolean> {
  const { error } = await api(db).rpc('set_my_staff_avatar', { p_url: null });
  return !error;
}
