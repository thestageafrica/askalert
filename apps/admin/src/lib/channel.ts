import { z } from 'zod';

export const SOURCES = ['welcome', 'signup', 'home', 'vendor_approved', 'website', 'flyer', 'other'] as const;
export const SOURCE_NAMES: Record<(typeof SOURCES)[number], string> = {
  welcome: 'WhatsApp message', signup: 'Sign-up screen', home: 'App home card', vendor_approved: 'Vendor approved', website: 'Website', flyer: 'Flyer or QR code', other: 'Other',
};
const SETTING_NAMES: Record<string, string> = { channel_enabled: 'Switch', channel_link: 'Channel link', community_link: 'Community link', invite_text: 'WhatsApp invitation' };
export const settingName = (key: string): string => SETTING_NAMES[key] ?? key;

export const channelSettingsSchema = z.object({
  enabled: z.boolean(),
  channel_link: z.string(),
  community_link: z.string(),
  invite_text: z.string(),
  can_edit: z.boolean(),
  history: z.array(z.object({ id: z.number(), setting: z.string(), old: z.string(), new: z.string(), reason: z.string(), at: z.string(), by: z.string() })),
  clicks: z.array(z.object({ day: z.string(), source: z.enum(SOURCES), clicks: z.number().int() })),
});
export type ChannelSettings = z.infer<typeof channelSettingsSchema>;

const PROBLEMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/channel_link_invalid/, 'That is not a Channel link. It must be https://whatsapp.com/channel/ and the code after it. Copy it from the Channel, Share, Copy link.'],
  [/community_link_invalid/, 'That is not a group invite link. It must be https://chat.whatsapp.com/ and the code after it. Copy it from the group, Invite via link.'],
  [/channel_link_required/, 'Save the Channel link first. Then turn it on.'],
  [/switch_off_first/, 'Turn the switch off before you remove the Channel link.'],
  [/invite_text_invalid/, 'The message needs askalert.com/channel in it, no WhatsApp link, and 20 to 500 characters.'],
  [/reason_required/, 'Write a reason of at least 10 characters.'],
  [/permission_denied|super_admin_required/, 'Only a super admin can change this.'],
  [/requires a WHERE clause/, 'The database refused the change (21000). It needs migration 537. Tell the developer.'],
  [/setting_unknown/, 'The server does not know this setting. Reload the page.'],
  [/check constraint/, 'The database did not take this link. Copy it again from WhatsApp.'],
  [/jwt|not_signed_in|expired/i, 'Your sign-in has ended. Sign in again, then save.'],
  [/fetch|network|timeout/i, 'The server could not be reached. Check your connection and try again.'],
];
/** The true reason. One nobody has named yet is shown with its code, so it can be looked up. */
export const channelProblem = (message: string, code?: string): string =>
  PROBLEMS.find(([test]) => test.test(message))?.[1] ?? `The server refused the change. Reason: ${message.slice(0, 160) || 'none given'}${code ? ` (${code})` : ''}.`;

/** What will be saved: spaces and everything after ? or # go. The server does the same and then checks it. */
export const cleanLink = (text: string): string => text.replace(/[\s\u200B-\u200F\u2060\uFEFF]/g, '').replace(/[?#].*$/, '');

/** One line per place, with the total of the last 30 days, and one line per day. */
export function clickTable(clicks: ChannelSettings['clicks']): { bySource: Array<{ source: string; clicks: number }>; days: Array<{ day: string; clicks: number }> } {
  const days = new Map<string, number>();
  for (const c of clicks) days.set(c.day, (days.get(c.day) ?? 0) + c.clicks);
  return {
    bySource: SOURCES.map((s) => ({ source: SOURCE_NAMES[s], clicks: clicks.filter((c) => c.source === s).reduce((n, c) => n + c.clicks, 0) })),
    days: [...days].sort((a, b) => b[0].localeCompare(a[0])).map(([day, n]) => ({ day, clicks: n })),
  };
}

export const numbersSchema = z.discriminatedUnion('enough', [
  z.object({ enough: z.literal(false) }),
  z.object({ enough: z.literal(true), groups: z.array(z.object({ name: z.string(), count: z.number().int().min(5) })), other: z.number().int().min(5).nullable() }),
]);
export type ChannelNumbers = z.infer<typeof numbersSchema>;

const DAY_MS = 86_400_000;
const isoDay = (at: number): string => new Date(at).toISOString().slice(0, 10);
/** The last whole week, Monday to Sunday, by the clock in Lagos. */
export function lastWeek(now: number): { from: string; to: string } {
  const today = Date.parse(`${new Date(now).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })}T00:00:00Z`);
  const sinceMonday = (new Date(today).getUTCDay() + 6) % 7;
  return { from: isoDay(today - (sinceMonday + 7) * DAY_MS), to: isoDay(today - (sinceMonday + 1) * DAY_MS) };
}

/** The post, ready to copy. At most five kinds by name, so it stays under 60 words; the rest go with "other services". */
export function channelPost(numbers: Extract<ChannelNumbers, { enough: true }>, isLastWeek = true): string {
  const named = numbers.groups.slice(0, 5);
  const other = numbers.groups.slice(5).reduce((n, g) => n + g.count, 0) + (numbers.other ?? 0);
  const list = [...named.map((g) => `${g.name}: ${g.count}`), ...(other ? [`Other services: ${other}`] : [])];
  return `[Everyone]\nWhat people asked for on AskAlert ${isLastWeek ? 'last week' : 'lately'}:\n${list.join('\n')}\n\nNeed something done? Ask at askalert.com`;
}

const CHECKS: ReadonlyArray<readonly [RegExp, string]> = [
  // Ten or more digits, with the spaces and signs people put between them, or the short local form.
  [/(?:\+|00)?\d(?:[\s().-]*\d){9,}/, 'It looks like it has a phone number.'],
  [/[^\s@]+@[^\s@]+\.[a-z]{2,}/i, 'It has an email address.'],
  [/ivy\s*(?:business\s*)?club/i, 'It names Ivy Club.'],
  [/prize\s*draw/i, 'It names the Prize Draw.'],
  [/\bsavings?\b/i, 'It speaks of savings.'],
  [/\bdollars?\b|\bUSD\b|\$\s*\d/i, 'It speaks of dollars.'],
  [/\bpay(?:ing|ment|ments)?\s+in\s+(?:two\s+)?(?:parts|stages)\b|\btwo[- ]part\b/i, 'It speaks of paying in parts.'],
];
const LINK = /\b(?:https?:\/\/)?((?:[a-z0-9-]+\.)+(?:com|net|org|ng|co|me|io|app|link|shop|store|info|biz|ly|gle))\b/gi;

/** What to look at again before a post goes out. It warns and never blocks. */
export function checkPost(text: string): string[] {
  const found = CHECKS.filter(([test]) => test.test(text)).map(([, say]) => say);
  const bare = text.replace(/[^\s@]+@[^\s@]+/g, ' ');
  const foreign = [...bare.matchAll(LINK)].map((m) => (m[1] ?? '').toLowerCase()).filter((host) => host !== 'askalert.com' && !host.endsWith('.askalert.com'));
  if (foreign.length) found.push('It has a link that is not askalert.com.');
  return found;
}
