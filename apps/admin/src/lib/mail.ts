/** Admin, Mail: what the server answers and the words staff read. */
import { countOf, plainFields, type MergeField } from '@askalert/core';
import { z } from 'zod';
import type { AskAlertSupabase } from '@askalert/db';
import { adminRpc } from './admin-rpc';

const n = z.coerce.number();
const category = z.enum(['account', 'offer']);
export type MailCategory = z.infer<typeof category>;
export const CATEGORY: Record<MailCategory, string> = { account: 'Account message', offer: 'Offers and news' };
export const MAIL_STATUS: Record<string, { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger' }> = {
  scheduled: { label: 'Scheduled', tone: 'info' }, sending: { label: 'Sending', tone: 'warning' }, queued: { label: 'Queued', tone: 'neutral' }, sent: { label: 'Sent', tone: 'success' }, failed: { label: 'Failed', tone: 'danger' }, bounced: { label: 'Bounced', tone: 'danger' },
  skipped: { label: 'Not sent', tone: 'neutral' }, cancelled: { label: 'Stopped', tone: 'neutral' },
};
const REASONS: Record<string, string> = {
  no_email: 'no email address', no_offers: 'does not accept offers and news', account_stopped: 'the account is stopped', cancelled: 'stopped by staff', bounced: 'the address does not take mail', complained: 'marked as spam', suppressed: 'blocked after an earlier bounce',
  resend_http_429: 'the email limit was reached', resend_http_422: 'the address is not valid', resend_timeout: 'the email company did not answer', unsubscribe_not_set_up: 'the unsubscribe secret is not set', render_failed: 'the text could not be made into an email', placeholder_left: 'a field was not filled in',
};
export const mailReason = (code: string): string => (code ? (REASONS[code] ?? code) : '');

const templateSchema = z.object({ id: z.string(), name: z.string(), subject: z.string(), body: z.string(), category });
export type MailTemplate = z.infer<typeof templateSchema>;
export const homeSchema = z.object({
  on: z.boolean(), can_write: z.boolean(), can_offer: z.boolean(), super: z.boolean(), sent_today: n, queued: n, settings: z.object({ daily_cap: n, staff_hour: n, many_people: n, address: z.string() }).nullable(), templates: z.array(templateSchema),
  rows: z.array(z.object({ id: z.string(), subject: z.string(), category, who: z.string(), status: z.string(), starts_at: z.string(), at: z.string(), by: z.string().nullable(), counts: z.record(n) })),
});
export type MailHome = z.infer<typeof homeSchema>;
export const mailSchema = z.object({
  id: z.string(), subject: z.string(), body: z.string(), category, status: z.string(), starts_at: z.string(), at: z.string(), by: z.string().nullable(),
  people: z.array(z.object({ user_id: z.string(), name: z.string(), code: z.string(), email: z.string(), status: z.string(), reason: z.string(), at: z.string().nullable() })),
});
export type SentMail = z.infer<typeof mailSchema>;
export const historySchema = z.object({ on: z.boolean(), can_write: z.boolean(), rows: z.array(z.object({ id: z.string(), subject: z.string(), category, status: z.string(), reason: z.string(), at: z.string(), by: z.string().nullable() })) });
export type MailHistory = z.infer<typeof historySchema>;
export const FIELD_NAMES: Record<MergeField, string> = { first_name: 'First Name', full_name: 'Full Name', business_name: 'Business Name', email: 'Email', user_id: 'User ID', membership_id: 'Membership ID', plan: 'Plan', city: 'City', platform_name: 'Platform Name' };
/** What someone reads when we do not have the value. The database has the same words. Our own name is never missing. */
export const MISSING: Record<Exclude<MergeField, 'platform_name'>, string> = { first_name: 'there', full_name: 'there', business_name: 'your business', email: 'your email address', user_id: 'not set yet', membership_id: 'not set yet', plan: 'Free', city: 'your area' };
export type Fallbacks = Partial<Record<MergeField, string>>;
export const sampleSchema = z.object({ fields: z.record(z.string()).nullable() });
/** The fields used in an email that someone may not have. */
export const usedFields = (subject: string, body: string): (keyof typeof MISSING)[] => { const text = plainFields(`${subject}\n${body}`); return (Object.keys(MISSING) as (keyof typeof MISSING)[]).filter((field) => text.includes(`{${field}}`)); };

export const mailReachSchema = z.object({ chosen: n, gets: n, left_today: n });
export type MailReach = z.infer<typeof mailReachSchema>;

export function mailReachLine(reach: MailReach): string {
  const skipped = reach.chosen - reach.gets;
  return [
    `${countOf(reach.gets, 'person', 'people')} ${reach.gets === 1 ? 'gets' : 'get'} this email.`, skipped > 0 ? `${countOf(skipped, 'person', 'people')} left out: no email address, or no to offers and news.` : null,
    reach.gets > reach.left_today ? `The daily limit lets ${countOf(reach.left_today, 'more email')} go today. The rest go on the next days.` : null,
  ].filter(Boolean).join(' ');
}

const PROBLEMS: Record<string, string> = {
  mail_off: 'Admin mail is switched off. Turn it on under Settings, Features.', text_invalid: 'Write a subject (up to 120 characters) and a message.', word_not_allowed: 'The text has a word that our wording rules do not allow. Say it another way.', image_not_ours: 'Add the picture with the picture button.', one_picture: 'An email can have one picture.',
  link_invalid: 'One link is not allowed. Use a full https:// address, or a page such as /app/plan/.', field_unknown: 'One field is not known. Choose it from Merge fields.', placeholder_left: 'Something in square or curly brackets, or a pair of stars, would show as written. Correct it first.', fallback_invalid: 'The words for a missing value must be 1 to 60 characters, without brackets or stars.', too_many_for_role: 'That is more people than your role can write to at once. Ask a super admin.', staff_limit: 'You have reached the number of emails one person may send in an hour. Try again later.',
  super_admin_required: 'Only a super admin can send to an audience or change this.', not_authorised: 'Your role cannot do this.', people_invalid: 'Choose at least one person.', audience_invalid: 'This audience is not valid.', mail_closed: 'It has already gone, or it is not yours to stop.', note_required: 'Say why in at least 5 characters.', settings_invalid: 'The address is too long.',
  second_step_required: 'Your sign-in needs its second step again.',
};
export async function askMail<T>(client: AskAlertSupabase | null, fn: string, args: Record<string, unknown>, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<{ data: T } | { problem: string }> {
  if (!client) return { problem: 'You are not signed in.' };
  const { data, error } = await adminRpc(client, fn, args);
  if (error) return { problem: PROBLEMS[Object.keys(PROBLEMS).find((code) => error.message.includes(code)) ?? ''] ?? 'It did not work. Check your connection and try again.' };
  const parsed = schema.safeParse(data);
  return parsed.success ? { data: parsed.data } : { problem: 'The answer could not be read. Refresh the page.' };
}
