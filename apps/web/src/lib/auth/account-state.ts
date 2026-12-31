/** What staff have paused on this account, as the server reports it, and the words for it. */
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from './supabase-auth';

const appeal = z.object({ status: z.enum(['open', 'upheld', 'overturned', 'closed']), sent_at: z.string(), decided_at: z.string().nullable(), answer: z.string() }).nullable();
const stateSchema = z.object({
  state: z.enum(['active', 'suspended', 'banned']), case_id: z.string().nullable(), reason: z.string().nullable(), since: z.string().nullable(), until: z.string().nullable(), appeal,
  // Older databases do not send these.
  appeal_text: z.number().int().default(1000), appeal_photos: z.number().int().default(3),
  restrictions: z.array(z.object({ feature: z.string(), name: z.string(), until: z.string(), case_id: z.string(), reason: z.string(), appeal })),
});
export type AccountState = z.infer<typeof stateSchema>;
export type AppealStatus = z.infer<typeof appeal>;

const client = () => authClient() as unknown as SupabaseClient | null;

/** Null when it could not be read. */
export async function loadAccountState(): Promise<AccountState | null> {
  const result = await client()?.rpc('my_account_state').then((r) => r.data, () => null);
  const parsed = stateSchema.safeParse(result);
  return parsed.success ? parsed.data : null;
}

export const pauseDay = (iso: string): string => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' });

const PROBLEMS: Record<string, string> = {
  appeal_exists: 'You already sent an appeal for this. We will tell you the result here and by email.',
  appeal_length: 'The text is too short or too long. Write at least 10 characters.',
  appeal_photos: 'One of the photos could not be used. Remove it and try again.',
  case_closed: 'This is already over. Close the app and open it again.',
};
export const appealProblem = (message: string): string => PROBLEMS[Object.keys(PROBLEMS).find((code) => message.includes(code)) ?? ''] ?? 'Your appeal was not sent. Check your connection and try again.';

/** Sends the words and the photos. Null when it went, else what to tell the person. */
export async function sendAppeal(caseId: string, body: string, photos: readonly { blob: Blob; mime: string }[]): Promise<string | null> {
  const c = client();
  const { data } = (await c?.auth.getUser()) ?? { data: null };
  if (!c || !data?.user) return appealProblem('');
  const paths: string[] = [];
  for (const photo of photos) {
    const path = `${data.user.id}/${crypto.randomUUID()}.${photo.mime === 'image/png' ? 'png' : photo.mime === 'image/webp' ? 'webp' : 'jpg'}`;
    const { error } = await c.storage.from('appeal-photos').upload(path, photo.blob, { contentType: photo.mime });
    if (error) return 'A photo did not upload. Check your connection, or send the appeal without it.';
    paths.push(path);
  }
  const { error } = await c.rpc('my_appeal_send', { p_case: caseId, p_body: body, p_photos: paths });
  return error ? appealProblem(error.message) : null;
}

/** "This feature is paused on your account until 14 January 2027." Null when the server refused for another reason. */
export function pausedNotice(error: { message?: string; details?: string | null } | null | undefined): string | null {
  if (!error?.message?.includes('feature_paused')) return null;
  try {
    const { until } = JSON.parse(error.details ?? '{}') as { until?: string };
    if (until) return `This feature is paused on your account until ${pauseDay(until)}.`;
  } catch {
    // The reason alone is enough.
  }
  return 'This feature is paused on your account.';
}
