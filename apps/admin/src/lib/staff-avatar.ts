/** The signed-in staff member's own photo, shown beside their replies in Dispute/Support. */
import type { AskAlertSupabase } from '@askalert/db';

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

export async function fetchMyStaffAvatar(db: AskAlertSupabase): Promise<string | null> {
  const { data, error } = await api(db).rpc('my_staff_avatar');
  return error || typeof data !== 'string' ? null : data;
}

/** Squares the picture to 256 px and saves it as WebP, so the file is small and the face is centred. */
export async function squarePhoto(file: File): Promise<Blob | null> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return null;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return null;
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 256, 256);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/webp', 0.85));
}

export async function saveMyStaffAvatar(db: AskAlertSupabase, userId: string, photo: Blob): Promise<string | null> {
  const path = `admin/${userId}/${Date.now()}.webp`;
  const up = await api(db).storage.from('avatars').upload(path, photo, { contentType: 'image/webp', upsert: false });
  if (up.error) return null;
  const url = api(db).storage.from('avatars').getPublicUrl(path).data.publicUrl;
  const { data, error } = await api(db).rpc('set_my_staff_avatar', { p_url: url });
  return error || typeof data !== 'string' ? null : data;
}

export async function removeMyStaffAvatar(db: AskAlertSupabase): Promise<boolean> {
  const { error } = await api(db).rpc('set_my_staff_avatar', { p_url: null });
  return !error;
}
