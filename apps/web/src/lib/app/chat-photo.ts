import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';
import { compressChatImage } from './chat-media';
import type { ChatPhoto } from './types';

const BUCKET = 'chat-media';
const STATUSES = new Set(['scanning', 'clean', 'rejected', 'not_scanned']);

/** The photos on a message, as the chat function returns them. Anything odd is dropped. */
export function parseChatPhotos(value: unknown): ChatPhoto[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const photos: ChatPhoto[] = [];
  for (const row of value) {
    const item = row as Record<string, unknown> | null;
    if (!item || typeof item.id !== 'string' || typeof item.status !== 'string' || !STATUSES.has(item.status)) {
      continue;
    }
    photos.push({
      id: item.id,
      status: item.status as ChatPhoto['status'],
      path: typeof item.path === 'string' && item.path ? item.path : null,
      thumb: typeof item.thumb === 'string' && item.thumb ? item.thumb : null,
    });
  }
  return photos;
}

/** A message that is only a photo carries this placeholder text, which the chat does not show. */
export const PHOTO_ONLY_TEXT = 'Photo';

function sendError(message: string): string {
  if (/photos_off/i.test(message)) return 'Photos are switched off for now.';
  if (/photo_rate_limited/i.test(message)) return 'You have sent a lot of photos. Try again in a little while.';
  if (/photo_limit/i.test(message)) return 'This chat already has the most photos you can send.';
  if (/chat_closed|chat_locked/i.test(message)) return 'This chat is closed, so photos cannot be sent.';
  if (/chat_restricted/i.test(message)) return 'Only ready-made replies can be sent in this chat now.';
  if (/rate_limited|plan_limit|entitlement/i.test(message)) return 'You have used your messages for now. Check your plan.';
  if (/photo_type/i.test(message)) return 'Use a JPEG, PNG or WebP photo.';
  if (/not_authori[sz]ed/i.test(message)) return 'You cannot send photos in this chat.';
  return 'The photo did not send. Check your connection and try again.';
}

/** Compress, upload and send one photo as a chat message. */
export async function sendChatPhoto(input: {
  conversationId: string;
  file: File;
  caption?: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const client = authClient();
  if (!client) {
    return { ok: false, error: 'Sign in again to send photos.' };
  }
  const db = client as unknown as SupabaseClient;
  const compressed = await compressChatImage(input.file, 0);
  if (!compressed.ok) {
    return compressed;
  }
  const started = await db.rpc('chat_start_photo', {
    p_conversation_id: input.conversationId,
    p_content_type: compressed.mime,
  });
  const slot = started.data as { photo_id?: string; path?: string; thumb_path?: string } | null;
  if (started.error || !slot?.photo_id || !slot.path) {
    return { ok: false, error: sendError(started.error?.message ?? '') };
  }
  const uploaded = await db.storage.from(BUCKET).upload(slot.path, compressed.blob, { contentType: compressed.mime });
  if (uploaded.error) {
    return { ok: false, error: 'The photo did not upload. Check your connection and try again.' };
  }
  if (compressed.thumb && slot.thumb_path) {
    // The photo sends without it too.
    await db.storage.from(BUCKET).upload(slot.thumb_path, compressed.thumb, { contentType: 'image/jpeg' });
  }
  const submitted = await db.rpc('chat_submit_photo', {
    p_photo_id: slot.photo_id,
    p_caption: input.caption?.trim() || null,
  });
  return submitted.error ? { ok: false, error: sendError(submitted.error.message) } : { ok: true };
}

const urlCache = new Map<string, { url: string; until: number }>();

/** A link that works for a few minutes. Null if the photo cannot be opened. */
export async function chatPhotoUrl(path: string): Promise<string | null> {
  const cached = urlCache.get(path);
  if (cached && cached.until > Date.now()) {
    return cached.url;
  }
  const client = authClient();
  if (!client) {
    return null;
  }
  const { data, error } = await (client as unknown as SupabaseClient).storage.from(BUCKET).createSignedUrl(path, 600);
  if (error || !data?.signedUrl) {
    return null;
  }
  urlCache.set(path, { url: data.signedUrl, until: Date.now() + 8 * 60 * 1000 });
  return data.signedUrl;
}

/** Deletes a photo you sent. It goes from the chat at once and from storage shortly after. */
export async function deleteChatPhoto(photoId: string): Promise<{ ok: boolean; message: string }> {
  const client = authClient() as unknown as SupabaseClient | null;
  if (!client) return { ok: false, message: 'Connect your account to continue.' };
  const { error } = await client.rpc('chat_delete_photo', { p_photo_id: photoId });
  if (!error) return { ok: true, message: 'You deleted this photo.' };
  return { ok: false, message: /photo_claim_open/i.test(error.message) ? 'This photo is part of an open claim, so it cannot be deleted yet.' : 'That did not work. Try again.' };
}
