'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { z } from 'zod';
import { countOf } from '@askalert/core';
import { Button, Input } from '@askalert/ui';
import { clubError } from '../lib/club';
import { csvCell } from '../lib/payout-handling';
import { clubAdminCall } from './club-admin-shared';
import { ConfirmDialog, DataTable, EmptyState, ErrorState, FilterChips, LoadingRows, Notice, Pagination, Panel, StatusBadge, type Column } from './admin-ui';

const rowSchema = z.object({
  user_id: z.string(), role: z.enum(['producer', 'exporter']), categories: z.array(z.string()), volume_band: z.string(), state: z.string(), business_name: z.string().nullable(),
  consented_at: z.string(), vendor_id: z.string().nullable(), name: z.string().nullable(), phone: z.string().nullable(), email: z.string().nullable(), told_at: z.string().nullable(), plan_active: z.boolean(),
});
export type ExportInterest = z.infer<typeof rowSchema>;
export const exportInterestSchema = z.object({ total: z.number(), page_size: z.number(), rows: z.array(rowSchema) });
const accessSchema = z.array(z.object({ user_id: z.string(), name: z.string(), role: z.string(), on: z.boolean() }));
export const exportNoticeSchema = z.object({ on: z.boolean(), waiting: z.number(), sent: z.number(), failed: z.number(), told: z.number() });
type ExportNotice = z.infer<typeof exportNoticeSchema>;

const ROLE = { producer: 'Producer', exporter: 'Exporter' } as const;
const VOLUME: Record<string, string> = { small: 'Small', medium: 'Medium', large: 'Large', unsure: 'Not sure' };
const STAFF: Record<string, string> = { admin_operations: 'Operations', admin_finance: 'Finance', admin_support: 'Support', admin_readonly: 'Read only' };
const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });

export function exportInterestCsv(rows: readonly ExportInterest[]): string {
  const head = ['Vendor', 'Phone', 'Email', 'Role', 'What they offer', 'Volume', 'State', 'Business name', 'Agreed to be contacted', 'Told that Export is open', 'Plan active now'];
  const lines = rows.map((r) => [r.name ?? '', r.phone ?? '', r.email ?? '', ROLE[r.role], r.categories.join(', '), VOLUME[r.volume_band] ?? r.volume_band, r.state, r.business_name ?? '', r.consented_at.slice(0, 10), r.told_at?.slice(0, 10) ?? '', r.plan_active ? 'Yes' : 'No']);
  return [head, ...lines].map((line) => line.map(csvCell).join(',')).join('\r\n');
}

type PlanFilter = 'all' | 'yes' | 'no';
const PLAN_FILTERS = [{ value: 'all', label: 'Everyone' }, { value: 'yes', label: 'Plan active now' }, { value: 'no', label: 'No active plan' }] as const;

const COLUMNS: Column<ExportInterest>[] = [
  { key: 'name', header: 'Vendor', primary: true, cell: (r) => (r.vendor_id ? <Link className="inline-flex min-h-11 items-center underline" href={`/vendors/detail/?id=${r.vendor_id}`}>{r.name ?? 'No name'}</Link> : r.name ?? 'No name') },
  { key: 'contact', header: 'Contact', cell: (r) => <span className="block break-all text-sm">{r.phone ?? 'No number'}<br />{r.email ?? 'No email'}</span> },
  { key: 'role', header: 'Role', cell: (r) => ROLE[r.role] },
  { key: 'offers', header: 'What they offer', cell: (r) => r.categories.join(', ') },
  { key: 'volume', header: 'Volume', cell: (r) => VOLUME[r.volume_band] ?? r.volume_band },
  { key: 'state', header: 'State', cell: (r) => r.state },
  { key: 'business', header: 'Business name', cell: (r) => r.business_name ?? '' },
  { key: 'plan', header: 'Plan active now', cell: (r) => <StatusBadge tone={r.plan_active ? 'success' : 'neutral'}>{r.plan_active ? 'Yes' : 'No'}</StatusBadge> },
  { key: 'at', header: 'Agreed on', cell: (r) => <>{day(r.consented_at)}{r.told_at ? <span className="block"><StatusBadge tone="success">Told</StatusBadge></span> : null}</> },
];

/** People who asked about Export. It is loaded only when somebody opens it: it has phone numbers and emails, and each look is recorded. */
export function ExportInterestList() {
  const [page, setPage] = useState<number | null>(null);
  const [plan, setPlan] = useState<PlanFilter>('all');
  const [state, setState] = useState<{ data: z.infer<typeof exportInterestSchema> | null; error: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const ask = useCallback(async (at: number, all: boolean, which: PlanFilter) => {
    const res = await clubAdminCall('admin_export_interest', { p_page: at + 1, p_export: all, p_plan: which === 'all' ? null : which === 'yes' });
    const parsed = exportInterestSchema.safeParse(res.data);
    return parsed.success ? { data: parsed.data, error: null } : { data: null, error: clubError(res.error ?? '') };
  }, []);
  const show = async (at: number, which = plan) => {
    setPlan(which);
    setPage(at);
    setState(null);
    setState(await ask(at, false, which));
  };
  const download = async () => {
    const { data, error } = await ask(0, true, plan);
    if (!data) return setNotice(error);
    const url = URL.createObjectURL(new Blob(['\uFEFF', exportInterestCsv(data.rows)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'ivy-club-export-interest.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setNotice(`${data.rows.length < data.total ? `The newest ${data.rows.length} of ${data.total}` : countOf(data.rows.length, 'row')} downloaded. This was recorded. The file has phone numbers and emails: keep it safe and delete it after use.`);
  };
  const data = state?.data;
  return (
    <Panel title="Who asked about Export" description="Names, phone numbers and emails. Each time you open a page or download the file, it is recorded."
      actions={page === null ? <Button type="button" variant="secondary" onClick={() => void show(0)}>Open the list</Button> : <Button type="button" variant="secondary" disabled={!data?.total} onClick={() => void download()}>Download CSV</Button>}>
      {notice ? <Notice className="mb-3">{notice}</Notice> : null}
      {page === null ? null : <div className="mb-3"><FilterChips label="Plan active now" value={plan} options={PLAN_FILTERS} onChange={(which) => void show(0, which)} /></div>}
      {page === null ? null : !state ? <LoadingRows /> : !data ? <ErrorState message={state.error ?? ''} onRetry={() => void show(page)} /> : data.total === 0 ? <EmptyState title={plan === 'all' ? 'No interest yet' : 'Nobody here with this filter'} /> : (
        <div className="space-y-3">
          <DataTable caption="Who asked about Export" columns={COLUMNS} rows={data.rows} rowKey={(r) => `${r.user_id}:${r.role}`} />
          {data.total > data.page_size ? <Pagination page={page} lastPage={Math.ceil(data.total / data.page_size) - 1} onPrev={() => void show(page - 1)} onNext={() => void show(page + 1)} /> : null}
        </div>
      )}
    </Panel>
  );
}

/** Super admin only: which members of staff may open the list. */
export function ExportInterestAccess() {
  const [staff, setStaff] = useState<z.infer<typeof accessSchema> | null>(null);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await clubAdminCall('admin_export_interest_access');
    setStaff(accessSchema.safeParse(res.data).data ?? []);
    if (res.error) setNotice(clubError(res.error));
  }, []);
  useEffect(() => { void load(); }, [load]);
  const change = async (user: string, on: boolean) => {
    const res = await clubAdminCall('admin_set_export_interest_access', { p_user: user, p_on: on, p_reason: reason });
    setNotice(res.error ? clubError(res.error) : on ? 'They can open the list now.' : 'They can no longer open the list.');
    if (res.error) return;
    setReason('');
    await load();
  };
  return (
    <Panel title="Who may open this list" description="Super admins always can. Give it to one person at a time, with a reason.">
      <div className="space-y-3">
        <Input label="Reason" value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} />
        {!staff ? <LoadingRows rows={2} /> : staff.length === 0 ? <EmptyState title="No other staff" /> : (
          <ul className="divide-y divide-border text-sm">
            {staff.map((s) => (
              <li key={s.user_id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span><span className="font-semibold">{s.name}</span>, {STAFF[s.role] ?? s.role}{s.on ? <span className="ml-2"><StatusBadge tone="success">Can open it</StatusBadge></span> : null}</span>
                <Button type="button" variant={s.on ? 'ghost' : 'secondary'} disabled={reason.trim().length < 5} aria-label={`${s.on ? 'Take away from' : 'Give to'} ${s.name}`} onClick={() => void change(s.user_id, !s.on)}>{s.on ? 'Take away' : 'Give access'}</Button>
              </li>
            ))}
          </ul>
        )}
        {notice ? <Notice>{notice}</Notice> : null}
      </div>
    </Panel>
  );
}

type Who = 'vendor' | 'buyer';
const TELL = {
  vendor: { rpc: 'admin_export_open_notice', title: 'Tell them Export is open', button: 'Tell interested vendors Export is open', asked: 'agreed to be contacted', page: 'the vendor page still says “Coming soon”', body: 'Open Ivy Club to see the next step and the terms.' },
  buyer: { rpc: 'admin_export_open_buyer_notice', title: 'Tell buyers Export is open', button: 'Tell interested buyers Export is open', asked: 'tapped “Tell me when Export opens”', page: 'there must be products buyers can really order', body: 'Open Ivy Club to see the products.' },
} as const;

export function NoticeWords({ state, who }: { state: ExportNotice; who: Who }) {
  return <p className="text-sm">{state.waiting === 0 ? 'Nobody is waiting to be told.' : `${countOf(state.waiting, who)} ${TELL[who].asked} and ${state.waiting === 1 ? 'has' : 'have'} not been told.`} {state.told ? `${state.told} told already.` : ''}</p>;
}

/** Vendors: super admin only. Buyers: everyone who may open the list. It counts first; sending needs the switch, and a yes to that exact number. */
export function ExportOpenNotice({ who }: { who: Who }) {
  const words = TELL[who];
  const [state, setState] = useState<ExportNotice | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const call = useCallback(async (expected: number | null) => {
    const res = await clubAdminCall(words.rpc, { p_expected: expected });
    const parsed = exportNoticeSchema.safeParse(res.data);
    if (parsed.success) setState(parsed.data);
    return { data: parsed.success ? parsed.data : null, error: res.error };
  }, [words]);
  useEffect(() => { void call(null); }, [call]);
  const send = async () => {
    setBusy(true);
    const { data, error } = await call(state?.waiting ?? 0);
    setBusy(false);
    setAsking(false);
    setNotice(data ? `${countOf(data.sent, 'message')} sent.${data.failed ? ` ${data.failed} did not go out; you can try again.` : ''}` : clubError(error ?? ''));
    if (!data) await call(null);
  };
  return (
    <Panel title={words.title} description={`One notice inside the app, once for each person. No WhatsApp, email or push. It is off until a super admin turns on “Export: tell interested ${who}s” under Settings, Features.`}>
      <div className="space-y-3">
        {state ? <NoticeWords state={state} who={who} /> : <LoadingRows rows={1} />}
        <Button type="button" disabled={!state?.on || state.waiting === 0} onClick={() => setAsking(true)}>{words.button}</Button>
        {state && !state.on ? <p className="text-sm text-muted-foreground">The switch is off, so nothing can be sent. Before you turn it on, make sure Export really is open: {words.page}.</p> : null}
        {notice ? <Notice>{notice}</Notice> : null}
      </div>
      <ConfirmDialog open={asking} busy={busy} title={`Tell ${countOf(state?.waiting ?? 0, who)}?`} confirmLabel="Yes, send it" onConfirm={() => void send()} onCancel={() => setAsking(false)}
        description={`They get “Ivy Club Export is open. You asked us to tell you when Export opens. ${words.body}” It cannot be taken back.`} />
    </Panel>
  );
}
