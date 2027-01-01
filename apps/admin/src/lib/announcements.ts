import type { AnnouncementType } from '@askalert/ui';
import { z } from 'zod';
import type { AskAlertSupabase } from '@askalert/db';
import { adminRpc } from './admin-rpc';
import { audienceSchema } from './audience';

const n = z.coerce.number();
export const KINDS = { bell: 'Bell notice', banner: 'Banner', popup: 'Popup', whatsapp: 'WhatsApp' } as const;
export type Kind = keyof typeof KINDS;
export const STATUS: Record<string, { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' }> = {
  draft: { label: 'Draft', tone: 'neutral' }, waiting: { label: 'Needs a second person', tone: 'warning' }, scheduled: { label: 'Scheduled', tone: 'info' }, live: { label: 'Live', tone: 'success' }, paused: { label: 'Paused', tone: 'warning' }, ended: { label: 'Ended', tone: 'neutral' },
};
export const ROUTES: Record<string, string> = {
  home: 'Home', new_request: 'Post a request', requests: 'Requests or leads', plug: 'Plug Track', prize_draw: 'Prize Draw', club: 'Ivy Club', plan: 'Plan', credits: 'Credits', saved: 'Saved vendors', account: 'Account', settings: 'Notification settings', help: 'Help', channel: 'WhatsApp Channel', blog: 'Blog and updates',
};
const rowSchema = z.object({
  id: z.string(), title: z.string(), body: z.string(), kinds: z.array(z.enum(['bell', 'banner', 'popup', 'whatsapp'])), category: z.enum(['service', 'offer']), image_path: z.string().nullable(), image_alt: z.string(), audience: audienceSchema, link: z.string(), button: z.string(),
  starts_at: z.string().nullable(), ends_at: z.string().nullable(), status: z.string(), sent_all: z.boolean(), reach_app: n.nullable(), reach_whatsapp: n.nullable(), in_app: n, on_whatsapp: n, seen: n, clicked: n, dismissed: n, mine: z.boolean(),
  pop_type: z.enum(['post', 'promo', 'update', 'event', 'security']).nullable().default(null), pop_times: n.nullable().default(null), pop_gap_minutes: n.nullable().default(null), pop_stop: z.boolean().default(true), pop_home: z.boolean().default(false), pop_priority: n.default(0),
});
export type Announcement = z.infer<typeof rowSchema>;
export const listSchema = z.object({
  on: z.boolean(), promo_on: z.boolean(), can_write: z.boolean(), can_set: z.boolean(), counts: z.record(n), rows: z.array(rowSchema),
  settings: z.object({ popup_days: n, approval_over: n, whatsapp_days: n, banner_days: n, domains: z.array(z.string()) }).nullable(),
});
export type AnnouncementList = z.infer<typeof listSchema>;
export const reachSchema = z.object({ app: n, whatsapp: n, promo_on: z.boolean() });
export type Reach = z.infer<typeof reachSchema>;
export type Draft = Pick<Announcement, 'title' | 'body' | 'kinds' | 'category' | 'image_path' | 'image_alt' | 'audience' | 'link' | 'button' | 'starts_at' | 'ends_at' | 'pop_type' | 'pop_times' | 'pop_gap_minutes' | 'pop_stop' | 'pop_home' | 'pop_priority'>;
export const EMPTY: Draft = { title: '', body: '', kinds: ['bell'], category: 'offer', image_path: null, image_alt: '', audience: { who: 'everyone' }, link: '', button: '', starts_at: null, ends_at: null, pop_type: null, pop_times: 3, pop_gap_minutes: 1440, pop_stop: true, pop_home: true, pop_priority: 0 };

/** The type people see: the one staff chose, else from the link and the category. The server does the same. */
export const popupType = (draft: Pick<Draft, 'pop_type' | 'link' | 'category'>): AnnouncementType => draft.pop_type ?? (draft.link.startsWith('blog:') ? 'post' : draft.category === 'offer' ? 'promo' : 'update');
const span = (minutes: number): string => {
  const [size, word] = minutes % 1440 === 0 ? [1440, 'day'] : minutes % 60 === 0 ? [60, 'hour'] : [1, 'minute'];
  return `${minutes / size} ${word}${minutes === size ? '' : 's'}`;
};
/** What the chosen behaviour means, in one line. */
export function popupLine(draft: Pick<Draft, 'pop_times' | 'pop_gap_minutes' | 'pop_stop' | 'link' | 'button'>): string {
  if (draft.pop_times === null) return 'Shows once, and only when no other popup was shown in the last days (the earlier rule).';
  const tap = draft.link && draft.pop_stop ? `they tap “${draft.button.trim() || 'Open'}”` : '';
  if (draft.pop_times === 1) return 'Shows once.';
  const apart = `at least ${span(draft.pop_gap_minutes ?? 1440)} apart`;
  return draft.pop_times === 0 ? `Shows again and again, ${apart}, until they close it${tap ? ` or ${tap}` : ''}.` : `Shows up to ${draft.pop_times} times, ${apart}${tap ? `, until ${tap}` : ''}.`;
}

export const linkLine = (link: string): string =>
  !link ? 'No link' : link.startsWith('https://') ? `Opens another site: ${link.split('/')[2] ?? ''}` : link.startsWith('blog:') ? `Opens in the app: the post ${link.slice(5)}` : `Opens in the app: ${ROUTES[link] ?? link}`;
/** The same idea as the server's check, so the mistake shows while typing. The server decides. */
export const linkOk = (link: string): boolean => link === '' || link in ROUTES || /^blog:[a-z0-9-]{1,80}$/.test(link) || /^https:\/\/([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(\/[^\s<>"'\\]*)?$/.test(link);

export function reachLine(reach: Reach, draft: Pick<Draft, 'kinds' | 'category'>): string {
  const app = `Reaches ${reach.app.toLocaleString('en-NG')} ${reach.app === 1 ? 'person' : 'people'} in the app.`;
  if (!draft.kinds.includes('whatsapp')) return app;
  const offer = draft.category === 'offer';
  if (offer && !reach.promo_on) return `${app} WhatsApp: nobody, because offers on WhatsApp are switched off.`;
  return `${app} WhatsApp: ${reach.whatsapp.toLocaleString('en-NG')} of them ${reach.whatsapp === 1 ? 'has' : 'have'} the 24-hour window open${offer ? ` and ${reach.whatsapp === 1 ? 'accepts' : 'accept'} offers and news` : ''}.`;
}

const PROBLEMS: Record<string, string> = {
  popup_invalid: 'Check the popup: 1 to 10 times or until closed, and from 15 minutes to 30 days apart.',
  announcements_off: 'Announcements are switched off. Turn them on under Settings, Features.', announcement_started: 'It has already started. Make a new one instead.', second_person_required: 'Another person must approve it, not the one who wrote it.',
  nobody_reached: 'Nobody matches this audience.', end_invalid: 'The end must be after the start.', kinds_invalid: 'Choose at least one way to show it.', text_invalid: 'Write a title (up to 80 characters) and a message (up to 400).', link_invalid: 'This link is not allowed. Use a page of the app or a full https:// address.',
  alt_required: 'Say in a few words what the picture shows.', photo_too_large: 'The picture is over 150 KB.', photo_missing_file: 'The picture was not found. Add it again.', people_invalid: 'Choose 1 to 500 people.', audience_invalid: 'This audience is not valid.',
  super_admin_required: 'Only a super admin can do this.', not_authorised: 'Your role can look but not change this.', note_required: 'Say why in at least 5 characters.', settings_invalid: 'One of the sites is not valid.', second_step_required: 'Your sign-in needs its second step again.',
};
export const announcementProblem = (message: string): string => PROBLEMS[Object.keys(PROBLEMS).find((code) => message.includes(code)) ?? ''] ?? 'It was not saved. Check your connection and try again.';

export async function ask<T>(client: AskAlertSupabase | null, fn: string, args: Record<string, unknown>, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<{ data: T } | { problem: string }> {
  if (!client) return { problem: 'You are not signed in.' };
  const { data, error } = await adminRpc(client, fn, args);
  if (error) return { problem: announcementProblem(error.message) };
  const parsed = schema.safeParse(data);
  return parsed.success ? { data: parsed.data } : { problem: 'The answer could not be read. Refresh the page.' };
}
