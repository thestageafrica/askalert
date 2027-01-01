/** Settings, Website: what admin_website_settings returns, and the checks run in the browser before a save (migration 555). */
import { z } from 'zod';

const text = z.string().nullable().transform((v) => v ?? '');
export const websiteSettingsSchema = z.object({
  legal_name: text,
  rc_number: text,
  whatsapp: text,
  support_email: text,
  phone: text,
  office_address: text,
  opening_hours: text,
  reply_time: text,
  instagram: text,
  x: text,
  facebook: text,
  linkedin: text,
  tiktok: text,
  youtube: text,
  hero_message: z.string(),
  fab_text: z.string(),
  fab_message: text,
  fab_side: z.enum(['left', 'right']),
  fab_delay: z.number().int(),
  fab_motion: z.boolean(),
  fab_hide: z.array(z.string()),
  updated_at: z.string().nullable(),
  can_edit: z.boolean(),
  switches: z.object({
    floating_whatsapp_enabled: z.boolean(),
    newsletter_enabled: z.boolean(),
    contact_draft_banner: z.boolean(),
    install_prompt_enabled: z.boolean(),
    buyer_banner_art: z.boolean(),
  }),
});
export type WebsiteSettings = z.infer<typeof websiteSettingsSchema>;

export const CONTACT_FIELDS = [
  { key: 'legal_name', label: 'Company legal name', hint: 'As registered with CAC.' },
  { key: 'rc_number', label: 'RC number', hint: 'For example RC1234567. Leave empty to hide it.' },
  { key: 'whatsapp', label: 'WhatsApp number', hint: 'Any form: 0802 604 7303 is saved as +2348026047303. The site opens WhatsApp on this number.' },
  { key: 'support_email', label: 'Support email' },
  { key: 'phone', label: 'Phone number', hint: 'For calls. Saved in international form.' },
  { key: 'office_address', label: 'Office address', hint: 'Shown in the footer and in newsletter emails. The newsletter cannot go on without it.' },
  { key: 'opening_hours', label: 'Opening hours', hint: 'For example: Monday to Saturday, 8am to 6pm' },
  { key: 'reply_time', label: 'Expected reply time', hint: 'For example: We reply within a few hours' },
] as const;

export const SOCIAL_FIELDS = [
  { key: 'instagram', label: 'Instagram' },
  { key: 'x', label: 'X' },
  { key: 'facebook', label: 'Facebook' },
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'tiktok', label: 'TikTok' },
  { key: 'youtube', label: 'YouTube' },
] as const;

/** Pages the floating button can be hidden on. Sign-in, checkout and the legal pages never show it. */
export const HIDE_PAGES = [
  { path: '/', label: 'Homepage' },
  { path: '/how-it-works', label: 'How it works' },
  { path: '/plans', label: 'Plans' },
  { path: '/contact', label: 'Contact' },
  { path: '/blog', label: 'Blog' },
  { path: '/export', label: 'Export' },
  { path: '/import', label: 'Import' },
  { path: '/join', label: 'Join as a vendor' },
] as const;

/** The same rule as website_phone in the database: a leading 0 is Nigeria. Null when it cannot be a phone number. */
export function toInternational(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const digits = trimmed.replace(/[^0-9]/g, '');
  let out: string;
  if (trimmed.startsWith('+')) out = `+${digits}`;
  else if (digits.startsWith('00')) out = `+${digits.slice(2)}`;
  else if (digits.startsWith('0')) out = `+234${digits.slice(1)}`;
  else out = `+${digits}`;
  return /^\+[1-9][0-9]{7,14}$/.test(out) ? out : null;
}

export function fieldProblem(key: string, value: string): string | null {
  const v = value.trim();
  if (!v) return key === 'legal_name' ? 'The company name cannot be empty.' : null;
  if ((key === 'whatsapp' || key === 'phone') && toInternational(v) === null) return 'This does not look like a phone number.';
  if (key === 'support_email' && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v)) return 'This does not look like an email address.';
  if (key === 'rc_number' && !/^(RC|BN)?\s*[0-9]{4,10}$/i.test(v)) return 'Use the letters RC or BN and the number, for example RC1234567.';
  if (SOCIAL_FIELDS.some((f) => f.key === key) && !/^https:\/\/[^\s<>"]{4,200}$/.test(v)) return 'Use the full link starting with https://';
  if (key === 'office_address' && v.length > 300) return 'Keep the address under 300 characters.';
  return null;
}
