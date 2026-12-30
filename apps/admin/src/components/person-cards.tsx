'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { z } from 'zod';
import { PERSON_ID_WORDS as W, peopleCount } from '@askalert/core';
import { adminRpc } from '../lib/admin-rpc';
import { onceMore } from '../lib/once-more';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ErrorState, KeyFacts, LoadingRows, Panel, StatusBadge } from './admin-ui';

const planSchema = z.object({ name: z.string(), ends_at: z.string().nullable() }).nullable();
export const personCardsSchema = z.object({
  buyer: z.object({
    name: z.string(), user_code: z.string(), club_code: z.string().nullish(), old_code: z.string(), joined_at: z.string(), deleted: z.boolean(), email_verified: z.boolean().nullable(), photo_url: z.string().nullable(), plan: planSchema,
    requests: z.number(), bookings: z.number(), disputes: z.number(), suspended: z.boolean(), blocked_in_chat: z.number(), last_active_at: z.string().nullable(),
  }),
  vendor: z.object({
    id: z.string(), name: z.string(), code: z.string(), status: z.string(), submitted: z.boolean(), photo_url: z.string().nullable(), categories: z.array(z.string()), areas: z.array(z.string()),
    rating: z.object({ count: z.number(), average: z.number().nullable() }), steps: z.array(z.object({ key: z.string(), done: z.boolean() })), documents: z.enum(['none', 'valid', 'expiring', 'expired']).nullable(),
    payout_last4: z.string().nullable(), plan: planSchema, suspended: z.boolean(),
  }).nullable(),
});
export type PersonCardsData = z.infer<typeof personCardsSchema>;

const STEP: Record<string, string> = { details: 'Personal details', services: 'Services', areas: 'Areas', hours: 'Working hours', documents: 'Documents', payout: 'Bank account', sent: 'Application sent' };
const DOCUMENTS = { none: 'None sent', valid: 'Valid', expiring: 'One runs out within 30 days', expired: 'One has expired' };
const STATUS: Record<string, string> = { draft: 'Draft, application not submitted', pending_review: 'Waiting for review', needs_info: 'Waiting for the vendor', approved: 'Approved', rejected: 'Refused', suspended: 'Suspended' };
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }) : 'Not known');
const plan = (p: z.infer<typeof planSchema>) => (p ? `${p.name}${p.ends_at ? `, until ${day(p.ends_at)}` : ''}` : 'Free');
const some = (list: string[], none: string) => (list.length === 0 ? none : list.length > 4 ? `${list.slice(0, 4).join(', ')} and ${list.length - 4} more` : list.join(', '));

/** The approved photo, or the first letters of the name. */
export function Avatar({ name, url, large = false }: { name: string; url: string | null; large?: boolean }) {
  const size = large ? 'size-20' : 'size-14';
  const letters = name.split(/\s+/).map((word) => word[0] ?? '').slice(0, 2).join('').toUpperCase() || '?';
  return url
    // eslint-disable-next-line @next/next/no-img-element -- a public, approved photo of any size
    ? <img src={url} alt="" className={`${size} shrink-0 rounded-full object-cover`} />
    : <span aria-hidden className={`grid ${size} shrink-0 place-items-center rounded-full bg-orange-500 ${large ? 'text-2xl' : 'text-lg'} font-extrabold text-navy-900`}>{letters}</span>;
}

export function PersonCardsView({ data, whatsapp }: { data: PersonCardsData; whatsapp: string }) {
  const { buyer: b, vendor: v } = data;
  const missing = v?.steps.filter((s) => !s.done).map((s) => STEP[s.key] ?? s.key) ?? [];
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel id="buyer-card" title="Buyer profile">
        <div className="mb-4 flex items-center gap-3">
          <Avatar name={b.name} url={b.photo_url} />
          <div className="min-w-0">
            <p className="break-words text-base font-extrabold">{b.name}</p>
            <p className="select-all font-mono text-sm font-bold">{b.user_code}</p>
            <p className="text-xs text-muted-foreground">{W.staffOld}: {b.old_code}</p>
          </div>
          {b.deleted ? <StatusBadge tone="danger">Account deleted</StatusBadge> : b.suspended ? <StatusBadge tone="danger">Suspended</StatusBadge> : null}
        </div>
        <KeyFacts
          columns={2}
          items={[
            { label: 'Email', value: b.email_verified ? 'Verified' : 'Not verified' },
            { label: 'WhatsApp', value: whatsapp },
            { label: 'Joined', value: day(b.joined_at) },
            { label: 'Last active', value: day(b.last_active_at) },
            { label: 'Plan', value: plan(b.plan) },
            { label: 'Requests', value: b.requests },
            { label: 'Bookings', value: b.bookings },
            { label: 'Disputes and claims', value: b.disputes },
            { label: 'Blocked in chat', value: b.blocked_in_chat ? `By ${peopleCount(b.blocked_in_chat)}` : 'No' },
          ]}
        />
      </Panel>
      <Panel id="vendor-card" title="Vendor profile">
        {!v ? <p className="text-sm text-muted-foreground">This person has no vendor application.</p> : (
          <>
            <div className="mb-4 flex items-center gap-3">
              <Avatar name={v.name} url={v.photo_url} />
              <div className="min-w-0">
                <p className="break-words text-base font-extrabold">{v.name}</p>
                <Link href={`/vendors/detail/?id=${v.id}`} className="inline-flex min-h-11 items-center text-sm font-bold underline">Open the vendor file</Link>
              </div>
            </div>
            <KeyFacts
              columns={2}
              items={[
                { label: 'Status', value: v.suspended ? 'Suspended' : v.status === 'draft' && v.submitted ? 'Sent back to the vendor' : (STATUS[v.status] ?? v.status) },
                { label: 'Plan', value: plan(v.plan) },
                { label: 'Categories', value: some(v.categories, 'None chosen') },
                { label: 'Areas', value: some(v.areas, 'None chosen') },
                { label: 'Rating', value: v.rating.count === 0 ? 'No ratings yet' : `${v.rating.average ?? 'New'} from ${v.rating.count} ${v.rating.count === 1 ? 'rating' : 'ratings'}` },
                { label: 'Documents', value: v.documents ? DOCUMENTS[v.documents] : 'Not shown to your role' },
                { label: 'Payout account', value: v.payout_last4 ? `Set, ending ${v.payout_last4}` : 'Not set' },
                { label: 'Sign-up steps', value: `${v.steps.length - missing.length} of ${v.steps.length} done${missing.length ? `. Missing: ${missing.join(', ')}` : ''}` },
              ]}
            />
          </>
        )}
      </Panel>
    </div>
  );
}

/** Both cards of one person. Nothing here can be changed. */
export function PersonCards({ userId, whatsapp, onLoaded }: { userId: string; whatsapp: string; onLoaded?: (data: PersonCardsData) => void }) {
  const [data, setData] = useState<PersonCardsData | null | 'failed'>(null);
  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return;
    setData(null);
    const res = await onceMore(() => adminRpc(client, 'admin_person_cards', { p_user_id: userId }));
    const parsed = personCardsSchema.safeParse(res.data);
    setData(parsed.success ? parsed.data : 'failed');
    if (parsed.success) onLoaded?.(parsed.data);
  }, [onLoaded, userId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (data === null) return <LoadingRows rows={2} label="Loading the profile" />;
  if (data === 'failed') return <ErrorState message="The profile did not load." onRetry={() => void load()} />;
  return <PersonCardsView data={data} whatsapp={whatsapp} />;
}
