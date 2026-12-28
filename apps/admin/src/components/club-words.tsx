'use client';

import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { Button, Input } from '@askalert/ui';
import { claimsSchema, clubError, nairaToKobo, requestsSchema, reviewsSchema } from '../lib/club';
import { can } from '../lib/permissions';
import { useAdminStore } from '../lib/admin-store';
import { clubAdminCall } from './club-admin-shared';
import { PictureRow } from './club-images';
import { EmptyState, ErrorState, FilterChips, LoadingRows, Notice, Panel, StatusBadge } from './admin-ui';
import { Gate } from './gate';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });

/** Reads a list, and reads it again after each answer. */
function useList<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, fn: string) {
  const [state, setState] = useState<{ rows: T | null; error: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await clubAdminCall(fn);
    const parsed = schema.safeParse(res.data);
    setState(parsed.success ? { rows: parsed.data, error: null } : { rows: null, error: clubError(res.error ?? '') });
  }, [fn, schema]);
  useEffect(() => {
    void load();
  }, [load]);
  const send = async (args: Record<string, unknown>, call = fn) => {
    const res = await clubAdminCall(call, args);
    setNotice(res.error ? clubError(res.error) : 'Saved.');
    if (!res.error) await load();
    return !res.error;
  };
  return { state, notice, load, send };
}
const item = 'space-y-3 rounded-2xl border border-border p-4 text-sm';

const REQUEST = { all: 'All', new: 'New', reviewing: 'Looking into it', planned: 'Planned', declined: 'Declined' } as const;
export function ClubRequestsPanel() {
  const { state, notice, load, send } = useList(requestsSchema, 'admin_club_requests');
  const [show, setShow] = useState<keyof typeof REQUEST>('all');
  const rows = state?.rows?.filter((r) => show === 'all' || r.status === show) ?? [];
  return (
    <Panel title="Product requests" description="A member’s own budget is never shown here.">
      <div className="space-y-4">
        <FilterChips label="Status" value={show} onChange={setShow} options={(Object.keys(REQUEST) as (keyof typeof REQUEST)[]).map((value) => ({ value, label: REQUEST[value], count: value === 'all' ? state?.rows?.length : state?.rows?.filter((r) => r.status === value).length }))} />
        {notice ? <Notice>{notice}</Notice> : null}
        {!state ? <LoadingRows /> : state.error ? <ErrorState message={state.error} onRetry={() => void load()} /> : rows.length === 0 ? <EmptyState title="No requests" /> : (
          <ul className="space-y-3">
            {rows.map((r) => (
              <li key={r.id} className={item}>
                <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-extrabold">{r.name} × {r.quantity}</p><StatusBadge status={r.status}>{REQUEST[r.status as keyof typeof REQUEST] ?? r.status}</StatusBadge></div>
                {r.details ? <p className="whitespace-pre-line">{r.details}</p> : null}
                <p className="text-muted-foreground">{day(r.created_at)}{r.link_url && r.link_url.startsWith('https://') ? <>. <a className="inline-flex min-h-11 items-center font-semibold underline" href={r.link_url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer">Open {r.link_domain}</a> (a link from a member: take care)</> : null}</p>
                <PictureRow images={r.images} onChange={() => void load()} />
                <Gate rpc="admin_move_club_batch"><div className="flex flex-wrap gap-2">{(['reviewing', 'planned', 'declined'] as const).filter((s) => s !== r.status).map((s) => <Button key={s} type="button" variant="secondary" onClick={() => void send({ p_id: r.id, p_status: s })}>{REQUEST[s]}</Button>)}</div></Gate>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

const businessSchema = z.array(z.object({ user_id: z.string(), business_name: z.string(), cac_number: z.string().nullable(), verified: z.boolean() }));
export function ClubBusinessesPanel() {
  const { state, notice, load, send } = useList(businessSchema, 'admin_list_club_businesses');
  const [typed, setTyped] = useState<Record<string, { max: string; reason: string }>>({});
  return (
    <Panel title="Businesses" description="A checked business may order more units.">
      {notice ? <Notice>{notice}</Notice> : null}
      {!state ? <LoadingRows rows={2} /> : state.error ? <ErrorState message={state.error} onRetry={() => void load()} /> : !state.rows?.length ? <EmptyState title="No business details yet" /> : (
        <ul className="space-y-3 pt-2">
          {state.rows.map((b) => {
            const v = typed[b.user_id] ?? { max: '', reason: '' };
            const put = (part: Partial<typeof v>) => setTyped({ ...typed, [b.user_id]: { ...v, ...part } });
            return (
              <li key={b.user_id} className={item}>
                <p className="font-bold">{b.business_name} <StatusBadge tone={b.verified ? 'success' : 'warning'}>{b.verified ? 'Checked' : 'Waiting'}</StatusBadge></p>
                <p className="text-muted-foreground">CAC {b.cac_number ?? 'not given'}</p>
                <div className="grid gap-3 sm:grid-cols-2"><Input label="Most units (empty for the usual limit)" type="number" min={1} value={v.max} onChange={(event) => put({ max: event.target.value })} /><Input label="Reason" value={v.reason} onChange={(event) => put({ reason: event.target.value })} /></div>
                <Gate rpc="admin_verify_club_business"><div className="flex flex-wrap gap-2">
                  <Button type="button" variant="secondary" disabled={v.reason.trim().length < 5} onClick={() => void send({ p_user_id: b.user_id, p_verified: true, p_max_units: Number(v.max) || null, p_reason: v.reason }, 'admin_verify_club_business')}>{b.verified ? 'Change the limit' : 'Mark as checked'}</Button>
                  {b.verified ? <Button type="button" variant="ghost" disabled={v.reason.trim().length < 5} onClick={() => void send({ p_user_id: b.user_id, p_verified: false, p_max_units: null, p_reason: v.reason }, 'admin_verify_club_business')}>Take the check away</Button> : null}
                </div></Gate>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

export function ClubReviewsPanel() {
  const { state, notice, load, send } = useList(reviewsSchema, 'admin_club_reviews');
  const [reason, setReason] = useState<Record<string, string>>({});
  return (
    <Panel title="Reviews" description="Written by members who collected an order. A hidden review shows its writer “being checked”.">
      {notice ? <Notice>{notice}</Notice> : null}
      {!state ? <LoadingRows rows={2} /> : state.error ? <ErrorState message={state.error} onRetry={() => void load()} /> : !state.rows?.length ? <EmptyState title="No reviews yet" /> : (
        <ul className="space-y-3 pt-2">
          {state.rows.map((r) => (
            <li key={r.id} className={item}>
              <p className="font-bold">{r.product}: {r.rating} out of 5 <span className="font-normal text-muted-foreground">{day(r.at)}</span> {r.hidden ? <StatusBadge tone="warning">Hidden</StatusBadge> : null}</p>
              {r.text ? <p className="whitespace-pre-line">{r.text}</p> : null}
              <PictureRow images={r.images} onChange={() => void load()} />
              <Gate rpc="admin_move_club_batch"><div className="flex flex-wrap items-end gap-2"><div className="min-w-56 flex-1"><Input label="Reason" value={reason[r.id] ?? ''} onChange={(event) => setReason({ ...reason, [r.id]: event.target.value })} /></div><Button type="button" variant="secondary" disabled={(reason[r.id] ?? '').trim().length < 5} onClick={() => void send({ p_id: r.id, p_hide: !r.hidden, p_reason: reason[r.id] })}>{r.hidden ? 'Show again' : 'Hide'}</Button></div></Gate>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const CLAIM: Record<string, string> = { damaged: 'Damaged', missing: 'Missing', wrong: 'Wrong item' };
export function ClubClaimsPanel() {
  const { role } = useAdminStore();
  const { state, notice, load, send } = useList(claimsSchema, 'admin_club_claims');
  const [amount, setAmount] = useState<Record<string, string>>({});
  const boss = can(role, 'admin_close_club_window');
  return (
    <Panel title="Problems reported" description="Money back needs a super admin.">
      {notice ? <Notice>{notice}</Notice> : null}
      {!state ? <LoadingRows rows={2} /> : state.error ? <ErrorState message={state.error} onRetry={() => void load()} /> : !state.rows?.length ? <EmptyState title="Nothing reported" /> : (
        <ul className="space-y-3 pt-2">
          {state.rows.map((c) => (
            <li key={c.id} className={item}>
              <p className="font-bold">{CLAIM[c.kind] ?? c.kind} <span className="font-normal text-muted-foreground">{day(c.created_at)}</span> <StatusBadge status={c.status} /></p>
              <p className="whitespace-pre-line">{c.details}</p>
              <PictureRow images={c.images} onChange={() => void load()} />
              {c.status === 'open' ? (
                <Gate rpc="admin_move_club_batch">
                  <div className="flex flex-wrap items-end gap-2">
                    {boss ? <><div className="w-48"><Input label="Refund, naira" inputMode="numeric" value={amount[c.id] ?? ''} onChange={(event) => setAmount({ ...amount, [c.id]: event.target.value })} /></div><Button type="button" disabled={!nairaToKobo(amount[c.id] ?? '')} onClick={() => window.confirm(`Refund ₦${amount[c.id]}?`) && void send({ p_id: c.id, p_outcome: 'refunded', p_refund_minor: nairaToKobo(amount[c.id] ?? '') })}>Refund</Button></> : null}
                    <Button type="button" variant="secondary" onClick={() => void send({ p_id: c.id, p_outcome: 'replaced', p_refund_minor: null })}>Replaced</Button>
                    <Button type="button" variant="ghost" onClick={() => window.confirm('Refuse this report?') && void send({ p_id: c.id, p_outcome: 'rejected', p_refund_minor: null })}>Refuse</Button>
                  </div>
                </Gate>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
