import { z } from 'zod';
import { countOf } from '@askalert/core';
import { adminRpc } from './admin-rpc';
import { adminBrowserClient } from './supabase-browser';
import { AUDIT_WORDS, CHECK_WORDS, READ_WORDS, plainWords, type AuditKind } from './audit-words';
import { formatNairaFromKobo } from './format-naira';
import { maskNotificationText } from './notification-logic';
import { bookingHref, paymentHref, payoutHref, requestHref, userHref, vendorHref, REFUNDS_HREF } from './payment-links';
import { featureName } from './phase14';
import { maskedPayload } from './staff-admin';
import { showSetting, type UsageSetting } from './usage-settings';

const entrySchema = z.object({
  id: z.string(), at: z.string(), since: z.string(), n: z.number(), records: z.number(),
  by: z.enum(['staff', 'vendor', 'person', 'system']), who: z.string().nullable(), actor: z.string(),
  action: z.string(), table: z.string().nullable(), record_id: z.string().nullable(), payload: z.record(z.unknown()).nullable(),
  label: z.string().nullish(), unit: z.string().nullish(),
});
export type AuditEntry = z.infer<typeof entrySchema>;
const pageSchema = z.object({
  rows: z.array(entrySchema), next: z.object({ at: z.string(), id: z.string() }).nullable(),
  people: z.array(z.object({ id: z.string(), email: z.string() })).nullable(),
  system: z.number().nullable(),
});
export type AuditPage = z.infer<typeof pageSchema>;

// ── Masking ──────────────────────────────────────────────────────────────────

const HIDDEN = 'Hidden';
const SECRET_KEY = /token|secret|password|passcode|otp|api_?key|bearer|authori[sz]ation|cookie|session|signature|pin$|(^|_)(nin|bvn)(_|$)|account_(number|name)|nuban|iban|card_|date_of_birth|dob$|address|transcript|(^|_)body$|(^|_)text$|path$|file_?name|(^|_)url$|(^|_)link$|whatsapp_(code|id)|wa_id|verification_code|recovery/i;
const PHONE_KEY = /phone|msisdn|(^|_)mobile/i;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
/** A record number or a date: never mistaken for a phone number. */
const SAFE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?)/i;

/** Emails keep the first letter and the domain, long numbers the last four digits, and long random text is not shown. */
export function maskText(text: string): string {
  return text.split(SAFE).map((part, i) => i % 2 ? part : part
    .replace(EMAIL, (m) => `${m.slice(0, 1)}***@${m.split('@')[1] ?? ''}`)
    .replace(/\b(?=[A-Za-z0-9_\-.]*\d)(?=[A-Za-z0-9_\-.]*[A-Za-z])[A-Za-z0-9_\-.]{32,}\b/g, HIDDEN)
    .replace(/\+?\d[\d\s().-]{6,}\d/g, (m) => (m.replace(/\D/g, '').length < 8 ? m : maskNotificationText(m)))).join('');
}

/** A copy of what was stored that is safe to show. The stored row is not changed. */
export function safeValue(value: unknown, key = ''): unknown {
  if (value === null || value === undefined || typeof value === 'boolean') return value;
  if (SECRET_KEY.test(key)) return HIDDEN;
  if (Array.isArray(value)) return value.map((v) => safeValue(v, key));
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, safeValue(v, k)]));
  if (typeof value === 'number') return PHONE_KEY.test(key) || (Math.abs(value) >= 1e9 && !/minor|kobo|bytes|size/.test(key)) ? maskText(String(value)) : value;
  return PHONE_KEY.test(key) ? maskText(String(value).replace(/[^\d+]/g, '')) || HIDDEN : maskText(String(value));
}
export const safePayload = (e: AuditEntry): Record<string, unknown> => safeValue(maskedPayload(e.action, e.payload ?? {})) as Record<string, unknown>;

// ── The sentence ─────────────────────────────────────────────────────────────

const DOCUMENT_WORDS: Record<string, string> = {
  id: 'an **ID document**', government_id: 'an **ID document**', selfie_with_id: 'a **photo with their ID**', passport_photo: 'a **passport photo**', live_face: 'a **live face photo**',
  proof_of_address: 'a **proof of address**', business_address_proof: 'a **proof of the business address**', business_proof: 'a **proof of the business**', business_registration: 'a **business registration**',
  guarantor_id: 'the **ID of a guarantor**', licence: 'a **licence**', portfolio: 'a **work photo**', work_sample: 'a **work sample**',
};
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** One stored value in plain words. Money is in kobo. */
function say(key: string, value: unknown, e?: AuditEntry): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return ['enabled', 'on', 'active'].includes(key) ? (value ? 'On' : 'Off') : value ? 'Yes' : 'No';
  if (typeof value === 'number') {
    if (e?.unit && ['old', 'new'].includes(key)) return showSetting(e.unit as UsageSetting['unit'], value, String(e.payload?.key ?? ''));
    return /minor|kobo/.test(key) ? formatNairaFromKobo(value) : value.toLocaleString('en-NG');
  }
  if (Array.isArray(value)) return value.length === 0 ? 'None' : value.every((v) => typeof v !== 'object') ? value.map((v) => say('', v)).join(', ') : countOf(value.length, 'item');
  if (typeof value === 'object') return countOf(Object.keys(value).length, 'value');
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}T/.test(text) && !Number.isNaN(Date.parse(text))) return `${dayOf(text)}, ${timeOf(text)}`;
  // A code such as "under_review" or "READY_FOR_PICKUP" reads as words. Anything a person wrote stays as written.
  return /^[a-z0-9]+(?:_[a-z0-9]+)+$|^[A-Z]+(?:_[A-Z]+)*$/.test(text) ? plainWords(text) : text;
}

function fill(text: string, e: AuditEntry): string {
  const p = safePayload(e);
  return text.replace(/\{([a-z_]+)(?:\|(\{key\}|[^}]*))?\}/g, (_all, key: string, other: string | undefined) => {
    if (key === 'table') return READ_WORDS[e.table ?? ''] ?? `**${plainWords(e.table ?? '') || 'a record'}**`;
    if (key === 'label' && e.label) return e.label;
    const value = p[key];
    if (key === 'key' && typeof value === 'string') return e.action === 'feature_switch_changed' ? shortSwitch(value) : plainWords(value);
    if (key === 'kind' && e.action === 'vendor_document_uploaded' && typeof value === 'string') return DOCUMENT_WORDS[value] ?? `a **${plainWords(value)}**`;
    if (key === 'service') return typeof value === 'string' && value ? `, ${plainWords(value)}` : '';
    if (key === 'category' && typeof value === 'string') return plainWords(value);
    if (['enabled', 'on'].includes(key)) return typeof value === 'boolean' ? (value ? 'ON' : 'OFF') : 'on or off';
    // An amount is added to the end only when there is one.
    if (key.endsWith('_minor')) return typeof value === 'number' && value > 0 ? `, ${formatNairaFromKobo(value)}` : '';
    if (other === '{key}') return plainWords(String(p.key ?? 'a setting'));
    return say(key, value) || (other ?? '');
  });
}
/** "Ivy Business Club payments (sandbox only)": the part before the explanation. */
const shortSwitch = (key: string): string => featureName(key).split(/ \(|: |\. /)[0] ?? plainWords(key);

/** The sentence, with the key words between two stars. */
export function entryText(e: AuditEntry): string {
  if (e.n > 1 && e.action === 'watchdog_run') return `**Health check** ran ${e.n.toLocaleString('en-NG')} times. No change.`;
  if (e.n > 1 && e.action === 'watchdog_second_wave') return `Tried a **second group of vendors** ${e.n.toLocaleString('en-NG')} times for ${countOf(e.records, 'request')}`;
  const known = AUDIT_WORDS.get(e.action);
  const text = known ? fill(known.text, e) : `**${capital(plainWords(e.action)) || 'An entry'}**${e.table ? `, in ${plainWords(e.table)}` : ''}`;
  // An old entry can lack the name of its setting.
  return capital(text.replace(/ ?“”/g, ''));
}
export const entryKind = (e: Pick<AuditEntry, 'action'>): AuditKind => AUDIT_WORDS.get(e.action)?.kind ?? 'other';

/** Parts of a sentence: every second one is strong. */
export const sentenceParts = (text: string): { text: string; strong: boolean }[] => text.split('**').map((part, i) => ({ text: part, strong: i % 2 === 1 })).filter((part) => part.text);

export const whoText = (e: AuditEntry): string => e.by === 'system' ? 'System' : e.who ?? (e.by === 'vendor' ? 'A vendor' : e.by === 'staff' ? 'A staff member' : 'A person using the app');

// ── The day and the time, always in Lagos ────────────────────────────────────

const lagos = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', ...options });
const TIME = lagos({ hour: '2-digit', minute: '2-digit' });
const DAY = lagos({ day: 'numeric', month: 'long' });
const DAY_YEAR = lagos({ day: 'numeric', month: 'long', year: 'numeric' });
const KEY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' });
export const timeOf = (iso: string): string => TIME.format(new Date(iso));
export const dayOf = (iso: string): string => DAY_YEAR.format(new Date(iso));
/** "2027-01-01": the day in Lagos. */
export const dayKey = (at: string | number | Date): string => KEY.format(new Date(at));
export function dayHeading(iso: string, now = Date.now()): string {
  const key = dayKey(iso);
  const day = (key.slice(0, 4) === dayKey(now).slice(0, 4) ? DAY : DAY_YEAR).format(new Date(iso));
  return key === dayKey(now) ? `Today · ${day}` : key === dayKey(now - 86_400_000) ? `Yesterday · ${day}` : day;
}
/** The start of a day in Lagos, which has no summer time. */
export const dayStart = (key: string): string => `${key}T00:00:00+01:00`;

// ── The opened entry ─────────────────────────────────────────────────────────

/** From the table to the Admin page where it is done. Each name is the one in the menu. */
const PLACES: Record<string, string> = {
  feature_switches: 'Settings, Features', service_switches: 'Service switches', price_settings: 'Pricing and plans, or Usage costs and limits', payments: 'Payments', payouts: 'Payouts', refunds: 'Payments, Refunds',
  refund_attempts: 'Payments, Refunds', refund_requests: 'Payments, Refunds', late_payments: 'Payments', booking_paid_twice: 'Payments', payout_fee_settings: 'Payouts', payout_approval_settings: 'Payouts', refund_send_settings: 'Payments, Refunds',
  payout_approvals: 'Payouts', credit_packs: 'Pricing and plans', plan_versions: 'Pricing and plans', vendor_profiles: 'Vendors', vendor_documents: 'Vendors', vendor_notes: 'Vendors', vendor_profile_changes: 'Vendors',
  vendor_portfolio: 'Vendors', vendor_bank_checks: 'Vendors', profiles: 'Users', user_roles: 'Users', subscriptions: 'Users', credit_ledger: 'Users', usage_events: 'Users', verified_phones: 'Users', account_actions: 'Users', account_freezes: 'Users',
  requests: 'Requests', bookings: 'Bookings', claims: 'Dispute/Support', booking_appeals: 'Appeals', visit_cases: 'Inspections', job_price_cases: 'Inspections', visit_safety_checks: 'Visit photos', support_tickets: 'Dispute/Support', support_ready_replies: 'Dispute/Support',
  threads: 'Live WhatsApp', message_media: 'Live WhatsApp', messages: 'Live WhatsApp', desk_settings: 'Settings', desk_escalation_emails: 'Live WhatsApp', admin_notifications: 'Notifications', moderation_reviews: 'Messages under review', chat_attachments: 'Media being checked',
  conversation_abuse_reports: 'Dispute/Support', profile_avatars: 'Profile photos', reviews: 'Ratings', catalog_drafts: 'Catalog', catalog_versions: 'Catalog', catalog_service_rules: 'Catalog', geo_drafts: 'Geography', geo_versions: 'Geography',
  trust_flags: 'Trust center', trust_rules: 'Trust center', trust_safe: 'Trust center', posts: 'Posts', mails: 'Mail', mail_templates: 'Mail', announcements: 'Announcements', admin_invitations: 'Staff', staff_permissions: 'Staff', mfa_reset_requests: 'Users', health_settings: 'Health',
  audit_log: 'Health, Background jobs and load', watchdog_runs: 'Health', agent_models: 'Agent', agent_model_prices: 'Agent', prospects: 'Finding vendors', recruit_tasks: 'Finding vendors', recruiter_rewards: 'Finding vendors', prize_campaigns: 'Prize Draw', prize_entries: 'Prize Draw',
};
function placeOf(e: AuditEntry): string {
  if (e.by === 'vendor') return 'The vendor app';
  if (e.by === 'person') return 'The app';
  if (e.by === 'system') return 'By itself, in the background';
  const table = e.table ?? '';
  const name = PLACES[table] ?? (table.startsWith('club') ? 'Ivy Club' : table.startsWith('plug') ? 'Plug Track' : table.startsWith('prize') ? 'Prize Draw' : table === 'app_settings' || entryKind(e) === 'settings' ? 'Settings' : '');
  return name ? `Admin, ${name}` : 'Admin';
}

const PAIRS: readonly [string, string][] = [['old', 'new'], ['before', 'after'], ['from', 'to'], ['old_status', 'status'], ['old_price', 'new_price'], ['old_fee_minor', 'new_fee_minor'], ['from_status', 'to_status'], ['from_stage', 'to_stage'], ['table_fee_minor', 'fee_minor'], ['was', 'decision']];
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Before and after. For a group of settings, only the ones that are not the same. */
function change(e: AuditEntry): { label: string; value: string }[] {
  const p = safePayload(e);
  if (['feature_switch_changed', 'service_switch_changed'].includes(e.action) && typeof p.enabled === 'boolean') {
    return [{ label: 'Before', value: p.enabled ? 'Off' : 'On' }, { label: 'After', value: p.enabled ? 'On' : 'Off' }];
  }
  const pair = PAIRS.find(([a, b]) => a in p && b in p);
  if (!pair) {
    const now = ['enabled', 'on', 'value'].find((k) => k in p);
    return now ? [{ label: 'After', value: say(now, p[now], e) || 'Empty' }] : [];
  }
  const [a, b] = [p[pair[0]], p[pair[1]]];
  if (isRecord(a) && isRecord(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !/^(id|created_at|updated_at|updated_by)$/.test(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k])).slice(0, 12);
    return keys.flatMap((k) => [{ label: `${capital(plainWords(k))}, before`, value: say(k, a[k]) || 'Empty' }, { label: `${capital(plainWords(k))}, after`, value: say(k, b[k]) || 'Empty' }]);
  }
  return [{ label: 'Before', value: say(pair[0], a, e) || 'Empty' }, { label: 'After', value: say(pair[1], b, e) || 'Empty' }];
}

const USER_TABLES = new Set(['profiles', 'user_roles', 'subscriptions', 'credit_ledger', 'usage_events', 'account_freezes', 'account_actions', 'staff_permissions', 'user_plan', 'wallet_ledger', 'user_phone', 'person_cards']);
const VENDOR_TABLES = new Set(['vendor_profiles', 'vendor_notes', 'vendor_profile_changes', 'vendor_bank_accounts', 'vendor_record']);
/** The page of the record an entry is about, when there is one. */
export function recordLink(e: AuditEntry): { label: string; href: string } | null {
  const p = e.payload ?? {};
  const id = e.record_id;
  const named = (key: string) => (typeof p[key] === 'string' ? (p[key] as string) : null);
  const t = e.table ?? '';
  const choices: [string, string | null][] = [
    ['Open the payment', t === 'payments' || t === 'payment_record' ? id && paymentHref(id) : named('payment_id') && paymentHref(named('payment_id') ?? '')],
    ['Open the payout', t === 'payouts' ? id && payoutHref(id) : null],
    ['Open the refunds', /^refund/.test(t) ? REFUNDS_HREF : null],
    ['Open the request', /^(requests|request_record|request_chat)$/.test(t) ? requestHref(id) : null],
    ['Open the booking', t === 'bookings' ? bookingHref(id) : bookingHref(named('booking_id'))],
    ['Open the vendor', VENDOR_TABLES.has(t) || e.action === 'vendor_documents_listed' ? vendorHref(id) : vendorHref(named('vendor_profile_id'))],
    ['Open the account', USER_TABLES.has(t) ? userHref(id) : null],
  ];
  const found = choices.find(([, href]) => href);
  return found?.[1] ? { label: found[0], href: found[1] } : null;
}

const SHOWN_ELSEWHERE = new Set(['source', 'record_ref', 'key', 'enabled', 'on', 'value', 'old', 'new', 'before', 'after', 'from', 'to']);
export function entryDetails(e: AuditEntry): { label: string; value: string }[] {
  const p = safePayload(e);
  const checks = e.action === 'watchdog_run';
  const extra = checks ? [] : Object.entries(p).filter(([k, v]) => !SHOWN_ELSEWHERE.has(k) && !/(^|_)ids?$|hash|commitment/.test(k) && typeof v !== 'object' && v !== '' && v !== HIDDEN && !PAIRS.some(([a, b]) => (k === a || k === b) && a in p && b in p)).slice(0, 6);
  return [
    ...change(e),
    // A reason the system wrote about itself is a code; what a person wrote is shown as written.
    ...extra.map(([k, v]) => ({ label: capital(plainWords(k)), value: say(k, v, e) })),
    { label: 'Where', value: placeOf(e) }, { label: 'Who', value: whoText(e) },
    { label: 'When', value: e.n > 1 ? `${dayOf(e.at)}, ${timeOf(e.since)} to ${timeOf(e.at)}` : `${dayOf(e.at)}, ${timeOf(e.at)}` },
  ];
}

/** The parts of a health check: what needs a look, and how many are clear. */
export function checkResult(e: AuditEntry): { open: { label: string; value: number }[]; clear: number } {
  const counts = Object.entries(e.payload ?? {}).filter((x): x is [string, number] => typeof x[1] === 'number' && !['notified', 'remedied'].includes(x[0]));
  return {
    open: counts.filter(([, n]) => n !== 0).map(([key, value]) => ({ label: CHECK_WORDS[key] ?? capital(plainWords(key)), value })),
    clear: counts.filter(([, n]) => n === 0).length,
  };
}

// ── Asking the server ────────────────────────────────────────────────────────

export type AuditFilters = { view: 'staff' | 'system' | 'all'; from: string; to: string | null; kind: string; person: string; q: string; action: string; table: string; record: string };
const bare = (text: string) => text.replace(/\{[^}]*\}/g, ' ').replaceAll('*', '').toLowerCase();

/** What the server is asked. It knows codes only, so the words of a search are turned into the codes whose sentence has them. */
export function auditQuery(f: AuditFilters, before: AuditPage['next']): Record<string, unknown> {
  const q = f.q.trim().toLowerCase();
  const codes = [...AUDIT_WORDS];
  return {
    // One record: all there is about it, whoever did it and whenever.
    ...(f.record ? { view: 'all', from: '2020-01-01T00:00:00Z', record: f.record } : { view: f.view, from: f.from, ...(f.to ? { to: f.to } : {}) }),
    ...(f.kind === 'other' ? { not_actions: codes.filter(([, w]) => w.kind !== 'other').map(([a]) => a) } : f.kind ? { actions: codes.filter(([, w]) => w.kind === f.kind).map(([a]) => a) } : {}),
    ...(f.person ? { person: f.person } : {}), ...(f.action.trim() ? { action: f.action.trim() } : {}), ...(f.table.trim() ? { table: f.table.trim() } : {}),
    ...(q.length > 1 ? { q: f.q.trim(), said: codes.filter(([a, w]) => a !== 'staff_read' && bare(w.text).includes(q)).map(([a]) => a), said_opened: Object.entries(READ_WORDS).filter(([, w]) => `opened ${bare(w)}`.includes(q)).map(([t]) => t) } : {}),
    ...(before ? { before_at: before.at, before_id: before.id } : {}),
  };
}

export async function loadAudit(f: AuditFilters, before: AuditPage['next']): Promise<AuditPage | null> {
  const client = adminBrowserClient();
  if (!client) return null;
  const res = await adminRpc(client, 'admin_audit_page', { p: auditQuery(f, before) });
  const parsed = pageSchema.safeParse(res.data);
  return parsed.success ? parsed.data : null;
}
