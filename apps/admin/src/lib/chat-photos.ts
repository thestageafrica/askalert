/** Photos and voice notes sent in buyer and vendor chats, as the admin functions return them. */
import { z } from 'zod';
import { adminRpc } from './admin-rpc';
import { adminBrowserClient } from './supabase-browser';

export const photoSchema = z.object({
  id: z.string(),
  kind: z.enum(['image', 'voice']).default('image'),
  status: z.enum(['scanning', 'clean', 'rejected', 'not_scanned', 'review']),
  path: z.string().nullable().default(null),
  /** The small copy. This is what staff see first. */
  thumb: z.string().nullable().default(null),
});
export type ChatPhoto = z.infer<typeof photoSchema>;
export const photosSchema = z.array(photoSchema).nullish().transform((v) => v ?? []);

export const mediaQueueSchema = z.array(z.object({
  id: z.string(), kind: z.enum(['image', 'voice']), status: z.enum(['review', 'not_scanned']), reason: z.string().nullable(),
  from: z.enum(['buyer', 'vendor']).nullable(), place: z.enum(['chat', 'request', 'portfolio']).default('chat'), source: z.enum(['in_app', 'whatsapp']),
  seconds: z.number().nullable(), at: z.string(), thumb: z.string().nullable(),
}));
export type MediaCheck = z.infer<typeof mediaQueueSchema>[number];

export const WAITING_FOR: Record<string, string> = {
  not_scanned: 'The virus scanner could not check it',
  qr: 'It shows a QR code',
  qr_not_checked: 'It was not checked for a QR code',
  text: 'It may show contact details',
  every_photo: 'Every photo sent before payment is checked by staff',
  sample: 'Picked at random for a check',
  no_transcript: 'It could not be written down',
  rules: 'What was said may break the chat rules',
};
export const REFUSE_REASONS = [
  { value: 'contact_details', label: 'Shows contact or payment details' },
  { value: 'not_clear', label: 'Not clear enough' },
  { value: 'chat_rules', label: 'Does not follow the chat rules' },
] as const;

export function waitingAge(at: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(at)) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  return minutes < 2880 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 1440)} days`;
}

const PROBLEMS: readonly [string, string][] = [
  ['permission_denied', 'Your role cannot do this.'],
  ['already_decided', 'Someone has already decided this one. Reload the page.'],
  ['transcript_required', 'Listen to it and write down what was said before you approve it.'],
  ['not_scanned', 'It has not passed the virus check, so it cannot be approved. Try the check again.'],
  ['open_chat_first', 'Open the chat first.'],
  ['reason_required', 'Give a reason of at least 10 characters.'],
];
export const mediaProblem = (message: string): string => PROBLEMS.find(([code]) => message.includes(code))?.[1] ?? 'That did not work. Try again.';

type Storage = { storage: { from: (b: string) => { createSignedUrl: (p: string, s: number) => Promise<{ data: { signedUrl: string } | null; error: unknown }> } } };
/** A link that works for five minutes, or null. */
export async function mediaUrl(path: string, bucket = 'chat-media'): Promise<string | null> {
  const db = adminBrowserClient() as unknown as Storage | null;
  if (!db) return null;
  const { data, error } = await db.storage.from(bucket).createSignedUrl(path, 300);
  return error ? null : (data?.signedUrl ?? null);
}

/** The full file. The reason is kept in the audit log. */
export async function openOriginal(id: string, reason: string): Promise<{ url: string } | { problem: string }> {
  const client = adminBrowserClient();
  if (!client) return { problem: 'Sign in required.' };
  const { data, error } = await adminRpc(client, 'admin_open_media_original', { p_id: id, p_reason: reason });
  if (error) return { problem: mediaProblem(error.message) };
  const row = z.object({ path: z.string(), bucket: z.string().default('chat-media') }).safeParse(data);
  const url = row.success ? await mediaUrl(row.data.path, row.data.bucket) : null;
  return url ? { url } : { problem: 'The file could not be opened.' };
}

/** A message that is only a photo or a voice note carries one of these texts. */
const MEDIA_ONLY_TEXT = new Set(['Photo', 'Voice note']);
export const showsText = (body: string | null | undefined, photos: ChatPhoto[]): boolean =>
  Boolean(body) && !(photos.length > 0 && MEDIA_ONLY_TEXT.has(body?.trim() ?? ''));
