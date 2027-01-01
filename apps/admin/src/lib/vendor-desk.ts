/** The admin vendor list, the top of a vendor's page, their records and staff notes (migration 525). */
import { z } from 'zod';
import { countOf } from '@askalert/core';
import { adminRpc } from './admin-rpc';
import { onceMore } from './once-more';
import { adminBrowserClient } from './supabase-browser';

const lineSchema = z.object({
  id: z.string(), user_id: z.string(), name: z.string(), person: z.string(), code: z.string().nullable(), user_code: z.string().nullable(),
  entity_type: z.string(), status: z.string(), categories: z.array(z.string()), areas: z.array(z.string()), avatar_url: z.string().nullable(),
  changes_open: z.number().nullable(), submitted_at: z.string().nullable(), waiting_since: z.string().nullable(),
  documents: z.enum(['none', 'valid', 'expiring', 'expired']).nullable(), documents_missing: z.number().nullable(), identity: z.string().nullable(),
  checks_done: z.number().nullable(), checks_needed: z.number().nullable(), plan: z.string().nullable(),
  rating: z.object({ count: z.number(), stars: z.number().nullable() }), jobs: z.number(), last_active_at: z.string().nullable(),
});
export type VendorLine = z.infer<typeof lineSchema>;

export const DESK_STATUSES = ['pending_review', 'needs_info', 'approved', 'rejected', 'suspended', 'changed', 'all'] as const;
export type DeskStatus = (typeof DESK_STATUSES)[number];
const deskSchema = z.object({
  counts: z.record(z.number()), total: z.number(), can_see_sensitive: z.boolean(), rows: z.array(lineSchema),
});
export type VendorDesk = z.infer<typeof deskSchema>;

const summarySchema = lineSchema.extend({
  joined_at: z.string(), tiers: z.array(z.string()), reply_minutes: z.number().nullable(), quotes: z.number(), quotes_won: z.number(),
  counts: z.object({ files: z.number().nullable(), photos: z.number().nullable(), notes: z.number().nullable(), payments: z.number(), leads: z.number(), requests: z.number(), bookings: z.number() }),
  money: z.object({ paid_out_minor: z.number(), to_pay_minor: z.number(), frozen: z.number() }).optional(),
});
export type VendorSummary = z.infer<typeof summarySchema>;

export const RECORD_KINDS = ['payments', 'leads', 'requests', 'bookings'] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];
const recordsSchema = z.object({
  total: z.number(), vendor: z.string().nullable(),
  rows: z.array(z.object({ id: z.string(), code: z.string().nullable(), title: z.string(), status: z.string(), at: z.string(), amount_minor: z.number().nullish() })),
});
export type VendorRecords = z.infer<typeof recordsSchema>;

const notesSchema = z.object({
  notes: z.array(z.object({ id: z.string(), body: z.string(), at: z.string(), by: z.string().nullable() })),
  history: z.array(z.object({ action: z.string(), at: z.string(), by: z.string().nullable() })),
});
export type VendorNotes = z.infer<typeof notesSchema>;

const changesSchema = z.array(z.object({
  id: z.string(), field: z.enum(['legal_name', 'business_name', 'home_address', 'business_address', 'rc_or_bn_number']), old: z.string(), new: z.string(),
  at: z.string(), last_at: z.string(), reviewed_at: z.string().nullable(), reviewed_by: z.string().nullable(),
}));
export type VendorChange = z.infer<typeof changesSchema>[number];
export const CHANGE_WORDS: Record<VendorChange['field'], string> = { legal_name: 'Legal name', business_name: 'Business name', home_address: 'Home address', business_address: 'Business address', rc_or_bn_number: 'RC or BN number' };

async function read<T>(fn: string, args: Record<string, unknown>, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<T | null> {
  const client = adminBrowserClient();
  if (!client) return null;
  const { data, error } = await onceMore(() => adminRpc(client, fn, args));
  const parsed = schema.safeParse(data);
  return error || !parsed.success ? null : parsed.data;
}

export const loadVendorDesk = (filters: Record<string, string | number>) => read('admin_vendor_desk', { p_filters: filters }, deskSchema);
export const loadVendorSummary = (id: string) => read('admin_vendor_summary', { p_vendor: id }, summarySchema);
export const loadVendorRecords = (id: string, kind: RecordKind, limit: number, offset: number) => read('admin_vendor_records', { p_vendor: id, p_kind: kind, p_limit: limit, p_offset: offset }, recordsSchema);
export const loadVendorNotes = (id: string) => read('admin_vendor_notes', { p_vendor: id }, notesSchema);

export const loadVendorChanges = (id: string) => read('admin_vendor_changes', { p_vendor: id }, changesSchema);

/** Null when it is done. Otherwise what went wrong, in plain words. */
export async function reviewVendorChange(change: Pick<VendorChange, 'id' | 'last_at'>): Promise<string | null> {
  const client = adminBrowserClient();
  const { error } = client ? await adminRpc(client, 'admin_review_vendor_change', { p_id: change.id, p_seen: change.last_at }) : { error: { message: '' } };
  if (!error) return null;
  return /changed_again/.test(error.message) ? 'The vendor changed it again just now. Look at the new value, then press Reviewed.' : 'It was not saved. Try again.';
}

export async function addVendorNote(id: string, body: string): Promise<boolean> {
  const client = adminBrowserClient();
  return client ? !(await adminRpc(client, 'admin_add_vendor_note', { p_vendor: id, p_body: body })).error : false;
}

export const vendorHref = (id: string, tab = '') => `/vendors/detail/?id=${encodeURIComponent(id)}${tab ? `&tab=${tab}` : ''}`;
/** The list page of each kind, narrowed to one vendor. Leads are requests, so they open there too. */
export const recordsHref = (id: string, kind: RecordKind) => `/${kind === 'leads' ? 'requests' : kind}/?vendor=${encodeURIComponent(id)}${kind === 'leads' ? '&kind=leads' : ''}`;
export const recordHref = (kind: RecordKind, id: string) => `/${kind === 'leads' ? 'requests' : kind}/detail/?id=${encodeURIComponent(id)}`;

const DAY = 86_400_000;
/** "today", "1 day", "9 days". */
export function waitedText(since: string | null, now = Date.now()): string | null {
  const at = since ? Date.parse(since) : Number.NaN;
  if (Number.isNaN(at)) return null;
  const days = Math.max(0, Math.floor((now - at) / DAY));
  return days === 0 ? 'since today' : days === 1 ? '1 day' : `${days} days`;
}

export const DOCUMENT_WORDS = { none: 'None sent', valid: 'Valid', expiring: 'One runs out within 30 days', expired: 'One has expired' } as const;
const NEEDS_A_PERSON = ['manual', 'mismatch_final'];

export type VendorAlert = { tone: 'danger' | 'warning' | 'info'; text: string; button: string; tab: string };
/** What staff should do about this vendor now, most pressing first. */
export function vendorAlerts(v: Pick<VendorSummary, 'status' | 'changes_open' | 'identity' | 'documents' | 'documents_missing' | 'checks_done' | 'checks_needed'>): VendorAlert[] {
  const out: VendorAlert[] = [];
  const open = v.status === 'pending_review' || v.status === 'needs_info';
  if (v.changes_open) out.push({ tone: 'warning', text: `Changed after approval: ${countOf(v.changes_open, 'detail')} to look at.`, button: 'See what changed', tab: 'profile' });
  if (v.status !== 'rejected' && v.identity && NEEDS_A_PERSON.includes(v.identity) && v.status !== 'approved') out.push({ tone: 'danger', text: v.identity === 'manual' ? 'Needs a person to check the face.' : 'The face did not match. Needs a person to look.', button: 'Check the face', tab: 'identity' });
  if (v.documents === 'expired') out.push({ tone: 'danger', text: 'A document has expired.', button: 'See the files', tab: 'files' });
  if (v.documents === 'expiring') out.push({ tone: 'warning', text: 'A document runs out within 30 days.', button: 'See the files', tab: 'files' });
  if (open && (v.documents_missing ?? 0) > 0) out.push({ tone: 'warning', text: v.documents_missing === 1 ? 'One document is missing.' : `${v.documents_missing} documents are missing.`, button: 'See the files', tab: 'files' });
  if (v.status === 'pending_review' && out.length === 0 && v.checks_needed !== null) {
    out.push((v.checks_done ?? 0) < v.checks_needed
      ? { tone: 'info', text: `${v.checks_needed - (v.checks_done ?? 0)} checks to tick before a decision.`, button: 'Open the checklist', tab: 'checklist' }
      : { tone: 'info', text: 'Everything is checked. Waiting for a decision.', button: 'Decide', tab: 'decision' });
  }
  return out;
}

const ACTION_WORDS: Record<string, string> = {
  vendor_note_added: 'Note added', vendor_change_reviewed: 'Change after approval reviewed', vendor_approve: 'Approved', vendor_request_info: 'Asked for more information', vendor_reject: 'Rejected', vendor_suspend: 'Suspended', vendor_unsuspend: 'Suspension lifted',
};
export const actionWords = (action: string): string => ACTION_WORDS[action] ?? (action.charAt(0).toUpperCase() + action.slice(1)).replace(/[_.]+/g, ' ');
