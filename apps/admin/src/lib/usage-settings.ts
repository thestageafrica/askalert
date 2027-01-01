import { z } from 'zod';

export const usageSettingsSchema = z.object({
  settings: z.array(z.object({
    key: z.string(),
    group: z.string(),
    unit: z.enum(['naira', 'count', 'percent', 'mb', 'kb', 'seconds', 'minutes', 'hours', 'days', 'months', 'choice']),
    label: z.string(),
    /** Money is in kobo; everything else is in its own unit. */
    value: z.number().int(),
    min: z.number().int(),
    max: z.number().int(),
    default: z.number().int().nullish(),
    /** A lighter value for a small database. Only under Background jobs and load. */
    low: z.number().int().nullish(),
    help: z.string().nullish(),
    previous: z.string().nullable(),
    changed_by: z.string().nullable(),
    changed_at: z.string().nullable(),
  })),
  history: z.array(z.object({
    id: z.number(), key: z.string(), old: z.string().nullable(), new: z.string(), reason: z.string(), by: z.string().nullable(), at: z.string(),
  })),
});
export type UsageSettings = z.infer<typeof usageSettingsSchema>;
export type UsageSetting = UsageSettings['settings'][number];

export const USAGE_GROUPS: readonly [string, string][] = [
  ['load', 'Background jobs and load'],
  ['chat', 'Chat'], ['leads', 'Requests and leads'], ['credit', 'Credit and plans'], ['media', 'Media'], ['retention', 'Retention'], ['safety', 'Safety limits'],
  ['club', 'Ivy Club'], ['disputes', 'Disputes'], ['support', 'Support'], ['ratings', 'Ratings'], ['portfolio', 'Work photos'], ['staged', 'Paying in two parts'], ['plug', 'Plug Track'], ['window', 'WhatsApp window'], ['supply', 'Finding vendors'], ['places', 'Google Places'], ['recruiter', 'Recruiter rewards'], ['mail', 'Admin mail'], ['announcements', 'Announcements'], ['accounts', 'Restrictions and appeals'], ['trust', 'Trust signals'], ['blog', 'Posts'], ['lists', 'Home pages and lists'], ['refunds', 'Refunds'],
];

/** Settings of the payout plans that the two-part choice replaced. Nothing new reads them, so they are not offered for change. */
export const OLD_SETTINGS: ReadonlySet<string> = new Set(['staged_min_booking', 'staged_min_stage', 'staged_auto_release_days', 'staged_after_done_days', 'staged_buyer_release', 'staged_auto_release']);

/** Settings that are a choice, not a number. The stored value is the position, from 1. */
export const CHOICES: Record<string, readonly string[]> = {
  photos_before_payment: ['Every photo goes to staff', 'Only flagged photos go to staff, plus the random sample'],
  staged_staff_release: ['No', 'Yes'],
  staged_refund_sent_parts: ['No', 'Yes'],
  plug_step5_plan: ['No', 'Yes'],
  match_counts_allowance: ['No', 'Yes'],
  plug_activity: ['A request or a booking', 'A booking'],
};

const UNIT_WORDS: Record<Exclude<UsageSetting['unit'], 'naira' | 'choice'>, string> = {
  count: '', percent: '%', mb: ' MB', kb: ' KB', seconds: ' seconds', minutes: ' minutes', hours: ' hours', days: ' days', months: ' months',
};

/** The stored value as people read it. Kobo show, because some costs are below one naira. */
export function showSetting(unit: UsageSetting['unit'], value: number, key = ''): string {
  if (unit === 'choice') return CHOICES[key]?.[value - 1] ?? `Choice ${value}`;
  if (unit === 'naira') return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', minimumFractionDigits: value % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(value / 100);
  const word = UNIT_WORDS[unit];
  return `${value.toLocaleString('en-NG')}${value === 1 && word.endsWith('s') ? word.slice(0, -1) : word}`;
}

/** The value as it stands in the input box: naira for money. */
export const inputValue = (unit: UsageSetting['unit'], value: number): string =>
  unit === 'naira' ? (value % 100 ? (value / 100).toFixed(2) : String(value / 100)) : String(value);

/** What was typed, as the stored value. Null when it is not a number this unit can take. */
export function readSetting(unit: UsageSetting['unit'], text: string): number | null {
  const t = text.replaceAll(',', '').trim();
  if (unit !== 'naira') return /^\d{1,9}$/.test(t) ? Number(t) : null;
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(t);
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}

export const settingAllowed = (s: Pick<UsageSetting, 'min' | 'max' | 'value'>, value: number | null): value is number =>
  value !== null && value >= s.min && value <= s.max && value !== s.value;

const PROBLEMS: readonly [string, string][] = [
  ['permission_denied', 'Only a super admin can change this.'],
  ['reason_required', 'Write a reason of at least 10 characters.'],
  ['out_of_bounds', 'That value is outside the limits. The five prices shared with Pricing and plans take whole naira only.'],
  ['wrong_order', 'That does not fit with a related setting, for example a second reminder before the first. Change the other one first.'],
  ['over_provider_limit', 'Your email provider does not allow that many a day. Raise “Emails a day your email provider allows” first, or choose a lower number.'],
  ['no_default', 'This setting has no default. Use Undo.'],
  ['nothing_to_undo', 'This setting has not been changed, so there is nothing to undo.'],
];
export const usageProblem = (message: string) => PROBLEMS.find(([code]) => message.includes(code))?.[1] ?? 'Not saved. Try again.';
