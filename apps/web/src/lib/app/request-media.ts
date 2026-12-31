/** Photos on a request, and a voice note that becomes the buyer's own words. Nothing here is kept in the browser. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { authClient } from '../auth/supabase-auth';
import { bucketStore } from './media-links';

export const REQUEST_BUCKET = 'message-media';
const POLL_MS = 2000;
const MAX_POLLS = 45;

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
const ERRORS: ReadonlyArray<[RegExp, string]> = [
  [/photo_limit/, 'This request already has the most photos it can have.'],
  [/request_closed/, 'This request is closed, so photos cannot be added.'],
  [/file_type/, 'That kind of file cannot be used.'],
  [/voice_not_in_plan/, 'Voice notes come with a paid plan. You can type it instead.'],
  [/too_many_requests/, 'That is a lot of voice notes. Please type it, or try again in an hour.'],
];
const VOICE_REASONS: Readonly<Record<string, string>> = {
  too_long: 'That voice note is too long. Make a shorter one, or type it.',
  too_large: 'That voice note is too large. Make a shorter one, or type it.',
};
const NOT_HEARD = 'We could not make out the words. Please try again or type it.';

async function call<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, fn: string, args: Record<string, unknown> = {}): Promise<Result<T>> {
  const client = authClient() as unknown as SupabaseClient | null;
  if (!client) return { ok: false, error: 'Please sign in to continue.' };
  const { data, error } = await client.rpc(fn, args);
  if (error) return { ok: false, error: ERRORS.find(([test]) => test.test(error.message))?.[1] ?? 'That did not work. Please try again.' };
  const parsed = schema.safeParse(data);
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, error: 'That did not work. Please try again.' };
}

const optionsSchema = z.object({ photos: z.number().int(), voice: z.boolean(), voice_seconds: z.number().int() });
export type RequestMediaOptions = z.infer<typeof optionsSchema>;
export const loadMediaOptions = () => call(optionsSchema, 'request_media_options');

const photosSchema = z.array(z.object({ id: z.string(), status: z.string(), path: z.string().nullable().optional() }));
export type RequestPhoto = z.infer<typeof photosSchema>[number];
export const loadRequestPhotos = (requestId: string) => call(photosSchema, 'request_photos', { p_request_id: requestId });

async function put(kind: 'image' | 'voice', file: Blob, mime: string, requestId: string | null): Promise<Result<string>> {
  const slot = await call(z.object({ id: z.string(), path: z.string() }), 'request_media_start', { p_kind: kind, p_content_type: mime, p_request_id: requestId });
  if (!slot.ok) return slot;
  const up = await bucketStore(REQUEST_BUCKET)?.upload(slot.data.path, file, { contentType: mime, upsert: false });
  if (!up || up.error) return { ok: false, error: kind === 'voice' ? 'We could not reach the service that writes down your voice. Check your connection and try again.' : 'The file did not arrive. Check your connection and try again.' };
  const sent = await call(z.object({ ok: z.boolean(), reason: z.string().optional() }).passthrough(), 'request_media_submit', { p_id: slot.data.id });
  if (!sent.ok) return sent;
  return sent.data.ok ? { ok: true, data: slot.data.id } : { ok: false, error: kind === 'voice' ? (VOICE_REASONS.too_large ?? NOT_HEARD) : 'That photo is too large.' };
}

/** Null when it worked. */
export async function addRequestPhoto(requestId: string, photo: { blob: Blob; mime: string }): Promise<string | null> {
  const res = await put('image', photo.blob, photo.mime, requestId);
  return res.ok ? null : res.error;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Sends a recording to be written out and waits for the words. The recording itself is deleted soon after. */
export async function voiceToWords(recording: Blob, mime: string, wait: (ms: number) => Promise<void> = pause): Promise<Result<string>> {
  const res = await put('voice', recording, mime, null);
  if (!res.ok) return res;
  for (let i = 0; i < MAX_POLLS; i += 1) {
    await wait(POLL_MS);
    const now = await call(z.object({ status: z.string(), reason: z.string().nullable().optional(), words: z.string().nullable().optional() }), 'request_voice_words', { p_id: res.data });
    // One failed look is not the end; the next one may work.
    if (!now.ok || now.data.status === 'scanning') continue;
    if (now.data.status === 'clean' && now.data.words) return { ok: true, data: now.data.words };
    return { ok: false, error: VOICE_REASONS[now.data.reason ?? ''] ?? NOT_HEARD };
  }
  return { ok: false, error: 'The service that writes down your voice did not answer. Try again in a few minutes, or type it instead.' };
}

/** What this browser can record, as the server names it. Null when it cannot. */
export function recordingType(supported: (mime: string) => boolean): { recorder: string; mime: string } | null {
  for (const mime of ['audio/webm', 'audio/ogg', 'audio/mp4']) if (supported(mime)) return { recorder: mime, mime };
  return null;
}

/** New words go under what is already there, up to the longest the request takes. */
export const addWords = (before: string, words: string, max = 500): string => [before.trim(), words.trim()].filter(Boolean).join('\n').slice(0, max);
