'use client';

import { useRecordPeople } from './record-code';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Button, Input } from '@askalert/ui';
import type { z } from 'zod';
import { adminRpc } from '../lib/admin-rpc';
import { useAdminStore } from '../lib/admin-store';
import { formatNairaFromKobo } from '../lib/format-naira';
import { can, type AdminAction } from '../lib/permissions';
import {
  evidenceText, funnelRows, plugCodeSchema, plugCsv, plugProblem, plugReferralsSchema, plugReportSchema, plugReviewsSchema, plugRewardsSchema, plugWord, share,
  type ExportKind, type PlugCode, type PlugReferral, type PlugReport, type PlugReview, type PlugRewardEvent,
} from '../lib/plug-admin';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ConfirmDialog, DataTable, FILTER_FIELD_CLASS, FilterBar, FilterChips, LoadingRows, Notice, PageHeader, Pagination, Panel, StatGrid, StatTile, StatusBadge, type Column } from './admin-ui';
import { BudgetNote } from './plug-switches';

const PAGE = 50;
const REASONS = ['same_bank_account', 'same_address', 'same_card', 'same_identity', 'ring', 'burst'];
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }) : '');
type Filters = { status: string; flag: string; mode: string; event: string; from: string; to: string };
const EMPTY: Filters = { status: '', flag: '', mode: '', event: '', from: '', to: '' };
type Ask = { title: string; rpc: AdminAction; args: Record<string, unknown>; label: string; done: string; danger: boolean; reasonArg: 'p_note' | 'p_reason' };

/** Reads one list or report. Null while it loads; a string when it could not be read. */
function useRead<S extends z.ZodTypeAny>(schema: S, fn: string, args: Record<string, unknown>, turn: number): z.infer<S> | string | null {
  const [state, setState] = useState<z.infer<S> | string | null>(null);
  const key = JSON.stringify(args);
  useEffect(() => {
    let live = true;
    const client = adminBrowserClient();
    if (!client) return setState('Sign in required.');
    void adminRpc(client, fn, JSON.parse(key) as Record<string, unknown>).then(({ data, error }) => {
      if (!live) return;
      const parsed = schema.safeParse(data);
      setState(error ? plugProblem(error.message) : parsed.success ? parsed.data : 'Could not read this. Reload the page.');
    });
    return () => {
      live = false;
    };
  }, [schema, fn, key, turn]);
  return state;
}

const PersonId = ({ id }: { id: string }) => <>{useRecordPeople([id])(id)?.person ?? id.slice(0, 8)}</>;
const Person = ({ id }: { id: string | null }) =>
  id ? <Link className="inline-flex min-h-11 items-center font-mono text-xs underline" href={`/users/detail/?id=${id}`}><PersonId id={id} /></Link> : <span>None yet</span>;

function Choice({ label, value, options, onChange }: { label: string; value: string; options: readonly string[]; onChange: (value: string) => void }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      {label}
      <select className={FILTER_FIELD_CLASS} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">All</option>
        {options.map((o) => <option key={o} value={o}>{o === 'any' ? 'Any reason' : plugWord(o)}</option>)}
      </select>
    </label>
  );
}

function Days({ filters, set }: { filters: Filters; set: (next: Partial<Filters>) => void }) {
  return (
    <>
      <Input type="date" label="From (Lagos time)" value={filters.from} max={filters.to || undefined} onChange={(e) => set({ from: e.target.value })} />
      <Input type="date" label="To, that day included" value={filters.to} min={filters.from || undefined} onChange={(e) => set({ to: e.target.value })} />
    </>
  );
}

function List<T>({ data, page, setPage, empty, children }: { data: { total: number; rows: T[] } | string | null; page: number; setPage: (page: number) => void; empty: string; children: (rows: T[]) => ReactNode }) {
  if (data === null) return <LoadingRows />;
  if (typeof data === 'string') return <Notice tone="warning">{data}</Notice>;
  if (data.rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="space-y-3">
      {children(data.rows)}
      {data.total > PAGE ? <Pagination page={page} lastPage={Math.ceil(data.total / PAGE) - 1} onPrev={() => setPage(page - 1)} onNext={() => setPage(page + 1)} /> : null}
    </div>
  );
}

export function PlugReviewItem({ row, editable, ask }: { row: PlugReview; editable: boolean; ask: (approve: boolean) => void }) {
  return (
    <li className="space-y-2 rounded-xl border border-border p-3">
      <p className="text-sm font-semibold">{plugWord(row.reason_code)}</p>
      <p className="text-sm">{evidenceText(row.evidence)}</p>
      <p className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
        <span>{plugWord(row.mode)} track, friend is {plugWord(row.referral_status).toLowerCase()}, since {when(row.created_at)}</span>
        <span>Invited by <Person id={row.referrer_id} /></span>
        <span>Friend <Person id={row.invitee_id} /></span>
      </p>
      {row.note ? <p className="break-words text-sm">Note: {row.note}</p> : null}
      {editable && !row.decided_at ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="min-h-11" onClick={() => ask(true)}>Approve</Button>
          <Button type="button" variant="secondary" className="min-h-11" onClick={() => ask(false)}>Reject</Button>
        </div>
      ) : null}
    </li>
  );
}

export function PlugReportBody({ report }: { report: PlugReport }) {
  const left = report.cleared_commission_minor - report.reward_cost_minor;
  const withCode = Object.values(report.sources).reduce((sum, n) => sum + n, 0);
  return (
    <div className="space-y-5">
      <BudgetNote budget={report.budget} />
      <StatGrid>
        <StatTile label="Rewards cost" value={formatNairaFromKobo(report.reward_cost_minor)} />
        <StatTile label="Our commission from cleared friends" value={formatNairaFromKobo(report.cleared_commission_minor)} />
        <StatTile label={left < 0 ? 'Rewards cost more by' : 'Commission left after rewards'} value={formatNairaFromKobo(Math.abs(left))} />
        <StatTile label="Sent to review" value={share(report.flagged, report.joined)} />
      </StatGrid>
      <Panel title="How far invites get" description="Invites that no account used are removed after the invite link time in the settings, so older days show fewer of them.">
        <DataTable caption="Invites by stage" rowKey={(r) => r.name} rows={funnelRows(report.funnel)} columns={[
          { key: 'name', header: 'Stage', primary: true, cell: (r) => r.name },
          { key: 'n', header: 'People', align: 'right', cell: (r) => r.n.toLocaleString('en-NG') },
          { key: 'lost', header: 'Stopped before this', align: 'right', cell: (r) => (r.lost === null ? '' : `${r.lost}%`) },
        ]} />
      </Panel>
      <Panel title="Sign-ups with a referral code" description={`${withCode.toLocaleString('en-NG')} of ${report.sign_ups.toLocaleString('en-NG')} new accounts (${share(withCode, report.sign_ups)}).`}>
        <DataTable caption="Sign-ups by source" rowKey={(r) => r[0]} rows={Object.entries(report.sources)} columns={[
          { key: 'source', header: 'Came from', primary: true, cell: (r) => plugWord(r[0]) },
          { key: 'n', header: 'People', align: 'right', cell: (r) => r[1].toLocaleString('en-NG') },
          { key: 'share', header: 'Share of new accounts', align: 'right', cell: (r) => share(r[1], report.sign_ups) },
        ]} />
      </Panel>
    </div>
  );
}

/** The code stays in this box and in the request body. It never goes in the address bar. */
export function PlugCodeResult({ code, onRevoke }: { code: PlugCode; onRevoke: (() => void) | null }) {
  if (!code.found) return <Notice tone="warning">No code like that. Ask the person to read it again: 8 letters and numbers.</Notice>;
  return (
    <div className="space-y-3 rounded-xl border border-border p-3 text-sm">
      <p><StatusBadge status={code.status === 'ACTIVE' ? 'active' : 'off'}>{code.status === 'ACTIVE' ? 'Working' : 'Revoked'}</StatusBadge></p>
      <p>{plugWord(code.mode)} track, made {when(code.created_at)}{code.revoked_at ? `, revoked ${when(code.revoked_at)}` : ''}.</p>
      <p>{code.joined} joined, {code.cleared} cleared, {code.ended} ended, {code.flagged} under review.</p>
      {onRevoke && code.status === 'ACTIVE' ? <Button type="button" variant="secondary" className="min-h-11" onClick={onRevoke}>Revoke this code</Button> : null}
    </div>
  );
}

const REWARD_COLUMNS: Column<PlugRewardEvent>[] = [
  { key: 'event', header: 'What happened', primary: true, cell: (r) => plugWord(r.event) },
  { key: 'value', header: 'Value', align: 'right', cell: (r) => formatNairaFromKobo(r.value_minor) },
  { key: 'kind', header: 'Reward', cell: (r) => `${plugWord(r.kind)}, ${r.step === 0 ? 'new person' : `step ${r.step}`}` },
  { key: 'mode', header: 'Track', cell: (r) => plugWord(r.mode) },
  { key: 'who', header: 'Account', cell: (r) => <Person id={r.user_id} /> },
  { key: 'at', header: 'Date', cell: (r) => when(r.at) },
];

type Tab = 'report' | 'referrals' | 'reviews' | 'rewards' | 'code';
const TABS: readonly { value: Tab; label: string }[] = [
  { value: 'report', label: 'Reports' }, { value: 'reviews', label: 'Review queue' }, { value: 'referrals', label: 'Invites' }, { value: 'rewards', label: 'Rewards' }, { value: 'code', label: 'Find a code' },
];

function ReportTab({ filters, turn }: { filters: Filters; turn: number }) {
  const data = useRead(plugReportSchema, 'admin_plug_report', { p_from: filters.from || null, p_to: filters.to || null }, turn);
  if (data === null) return <LoadingRows />;
  return typeof data === 'string' ? <Notice tone="warning">{data}</Notice> : <PlugReportBody report={data} />;
}

function ReviewsTab({ turn, ask }: { turn: number; ask: (a: Ask) => void }) {
  const { role } = useAdminStore();
  const [status, setStatus] = useState<'OPEN' | 'APPROVED' | 'REJECTED'>('OPEN');
  const [page, setPage] = useState(0);
  const data = useRead(plugReviewsSchema, 'admin_plug_reviews', { p_status: status, p_offset: page * PAGE }, turn);
  return (
    <div className="space-y-3">
      <FilterChips label="Show" value={status} onChange={(v) => { setStatus(v); setPage(0); }}
        options={[{ value: 'OPEN', label: 'Waiting' }, { value: 'APPROVED', label: 'Approved' }, { value: 'REJECTED', label: 'Rejected' }]} />
      <List data={data} page={page} setPage={setPage} empty="Nothing here.">
        {(rows: PlugReview[]) => (
          <ul className="space-y-3">{rows.map((row) => (
            <PlugReviewItem key={row.id} row={row} editable={can(role, 'admin_plug_review')} ask={(yes) => ask({
              title: yes ? 'Approve this friend?' : 'Reject this friend?', rpc: 'admin_plug_review', args: { p_review: row.id, p_approve: yes }, label: yes ? 'Approve' : 'Reject',
              done: yes ? 'Approved. The friend counts again.' : 'Rejected. Rewards that came from this friend were taken back.', danger: !yes, reasonArg: 'p_note',
            })} />
          ))}</ul>
        )}
      </List>
    </div>
  );
}

function ReferralsTab({ filters, set, turn, ask, download }: { filters: Filters; set: (next: Partial<Filters>) => void; turn: number; ask: (a: Ask) => void; download: (kind: ExportKind) => void }) {
  const { role } = useAdminStore();
  const [page, setPage] = useState(0);
  const change = (next: Partial<Filters>) => { set(next); setPage(0); };
  const data = useRead(plugReferralsSchema, 'admin_plug_referrals', {
    p_status: filters.status || null, p_flag: filters.flag || null, p_mode: filters.mode || null, p_from: filters.from || null, p_to: filters.to || null, p_offset: page * PAGE, p_limit: PAGE,
  }, turn);
  const ended = (r: PlugReferral) => ['INVITED', 'REVERSED', 'REJECTED'].includes(r.status);
  const columns: Column<PlugReferral>[] = [
    { key: 'status', header: 'Status', primary: true, cell: (r) => plugWord(r.status) },
    { key: 'mode', header: 'Track', cell: (r) => plugWord(r.mode) },
    { key: 'by', header: 'Invited by', cell: (r) => <Person id={r.referrer_id} /> },
    { key: 'friend', header: 'Friend', cell: (r) => <Person id={r.invitee_id} /> },
    { key: 'created', header: 'Created', cell: (r) => when(r.created_at) },
    { key: 'cleared', header: 'Cleared', cell: (r) => when(r.cleared_at) },
    { key: 'why', header: 'Reason', cell: (r) => (r.flag ? `Under review: ${plugWord(r.flag)}` : r.end_reason ? plugWord(r.end_reason) : '') },
    { key: 'act', header: 'Actions', cell: (r) => (
      <span className="flex flex-wrap gap-2">
        {r.review_id && can(role, 'admin_plug_review') ? <Button type="button" className="min-h-11" onClick={() => ask({ title: 'Approve this friend?', rpc: 'admin_plug_review', args: { p_review: r.review_id, p_approve: true }, label: 'Approve', done: 'Approved.', danger: false, reasonArg: 'p_note' })}>Approve</Button> : null}
        {!ended(r) && can(role, 'admin_plug_end_referral') ? <Button type="button" variant="secondary" className="min-h-11" onClick={() => ask({ title: r.status === 'CLEARED' ? 'Reverse this invite?' : 'Reject this invite?', rpc: 'admin_plug_end_referral', args: { p_referral: r.id }, label: r.status === 'CLEARED' ? 'Reverse' : 'Reject', done: 'Done. Rewards that came from this friend were taken back.', danger: true, reasonArg: 'p_reason' })}>{r.status === 'CLEARED' ? 'Reverse' : 'Reject'}</Button> : null}
      </span>
    ) },
  ];
  return (
    <div className="space-y-3">
      <FilterBar summary={data && typeof data !== 'string' ? `${data.total.toLocaleString('en-NG')} found` : ''} onClear={() => change(EMPTY)}>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <Choice label="Status" value={filters.status} options={['INVITED', 'JOINED', 'VERIFIED', 'ACTIVE', 'FIRST_JOB_PAID', 'CLEARED', 'REVERSED', 'REJECTED']} onChange={(status) => change({ status })} />
          <Choice label="Under review" value={filters.flag} options={['any', ...REASONS]} onChange={(flag) => change({ flag })} />
          <Choice label="Track" value={filters.mode} options={['buyer', 'vendor']} onChange={(mode) => change({ mode })} />
          <Days filters={filters} set={change} />
        </div>
      </FilterBar>
      <List data={data} page={page} setPage={setPage} empty="No invite matches.">{(rows: PlugReferral[]) => <DataTable caption="Invites" columns={columns} rows={rows} rowKey={(r) => r.id} />}</List>
      <Button type="button" variant="secondary" className="min-h-11" onClick={() => download('referrals')}>Download CSV</Button>
    </div>
  );
}

function RewardsTab({ filters, set, turn, download }: { filters: Filters; set: (next: Partial<Filters>) => void; turn: number; download: (kind: ExportKind) => void }) {
  const [page, setPage] = useState(0);
  const change = (next: Partial<Filters>) => { set(next); setPage(0); };
  const data = useRead(plugRewardsSchema, 'admin_plug_rewards', { p_event: filters.event || null, p_mode: filters.mode || null, p_from: filters.from || null, p_to: filters.to || null, p_offset: page * PAGE, p_limit: PAGE }, turn);
  const ready = data !== null && typeof data !== 'string' ? data : null;
  return (
    <div className="space-y-3">
      {ready ? <BudgetNote budget={ready.budget} /> : null}
      <FilterBar summary={ready ? Object.entries(ready.sums).map(([event, n]) => `${plugWord(event)} ${formatNairaFromKobo(n)}`).join(' · ') : ''} onClear={() => change(EMPTY)}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Choice label="What happened" value={filters.event} options={['granted', 'vested', 'used', 'expired', 'clawed_back', 'debt']} onChange={(event) => change({ event })} />
          <Choice label="Track" value={filters.mode} options={['buyer', 'vendor']} onChange={(mode) => change({ mode })} />
          <Days filters={filters} set={change} />
        </div>
      </FilterBar>
      <List data={data} page={page} setPage={setPage} empty="No reward matches.">{(rows: PlugRewardEvent[]) => <DataTable caption="Rewards" columns={REWARD_COLUMNS} rows={rows} rowKey={(r) => String(r.id)} />}</List>
      <Button type="button" variant="secondary" className="min-h-11" onClick={() => download('rewards')}>Download CSV</Button>
    </div>
  );
}

function CodeTab({ turn, ask }: { turn: number; ask: (a: Ask) => void }) {
  const { role } = useAdminStore();
  const [text, setText] = useState('');
  const [code, setCode] = useState<PlugCode | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // After a revoke the old answer is no longer true.
  useEffect(() => setCode(null), [turn]);
  async function find() {
    const client = adminBrowserClient();
    if (!client) return setProblem('Sign in required.');
    const { data, error } = await adminRpc(client, 'admin_plug_find_code', { p_code: text });
    const parsed = plugCodeSchema.safeParse(data);
    setProblem(error ? plugProblem(error.message) : parsed.success ? null : 'Could not read this.');
    setCode(!error && parsed.success ? parsed.data : null);
  }
  if (!can(role, 'admin_plug_find_code')) return <Notice tone="warning">Your role cannot look up codes.</Notice>;
  return (
    <Panel title="Find a code" description="Type the code the person reads out. You see whether it works and how many friends used it, not whose it is.">
      <form className="mb-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void find(); }}>
        <Input label="Code" value={text} maxLength={12} autoComplete="off" onChange={(e) => setText(e.target.value)} />
        <Button type="submit" className="min-h-11" disabled={text.replace(/[\s-]/g, '').length !== 8}>Find</Button>
      </form>
      {problem ? <Notice tone="warning">{problem}</Notice> : null}
      {code ? <PlugCodeResult code={code} onRevoke={code.found ? () => ask({ title: 'Revoke this code?', rpc: 'admin_plug_revoke_code', args: { p_code_id: code.code_id }, label: 'Revoke', done: 'Revoked. The person gets a new code the next time they open the invite page. Friends who already joined still count.', danger: true, reasonArg: 'p_reason' }) : null} /> : null}
    </Panel>
  );
}

export function PlugAdminView() {
  const { role } = useAdminStore();
  const [tab, setTab] = useState<Tab>('report');
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [turn, setTurn] = useState(0);
  const [asking, setAsking] = useState<Ask | null>(null);
  const [reason, setReason] = useState('');
  const [short, setShort] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);
  const set = useCallback((next: Partial<Filters>) => setFilters((old) => ({ ...old, ...next })), []);
  // Finance has the money side only.
  const tabs = TABS.filter((t) => role !== 'finance' || t.value === 'report' || t.value === 'rewards');

  async function act(a: Ask) {
    const client = adminBrowserClient();
    if (!client) return;
    setBusy(true);
    const { error } = await adminRpc(client, a.rpc, { ...a.args, [a.reasonArg]: reason.trim() });
    setBusy(false);
    setNotice(error ? { text: plugProblem(error.message), ok: false } : { text: a.done, ok: true });
    setAsking(null);
    setReason('');
    setTurn((n) => n + 1);
  }
  async function download(kind: ExportKind) {
    const client = adminBrowserClient();
    if (!client) return;
    const { data, error } = await adminRpc(client, 'admin_plug_export', { p_kind: kind, p_from: filters.from || null, p_to: filters.to || null });
    const csv = error ? null : plugCsv(kind, data);
    if (csv === null) return setNotice({ text: 'The file could not be made.', ok: false });
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `plug-${kind}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice({ text: 'Downloaded, for the chosen days, newest 5,000 rows. The file has no account IDs.', ok: true });
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Plug Track" description="Invites, reviews and rewards. Account IDs only: no names or numbers here. The switches, amounts and budget are under Usage costs and limits." />
      {notice ? <Notice tone={notice.ok ? 'success' : 'warning'}>{notice.text}</Notice> : null}
      <FilterChips label="Part" value={tab} options={tabs} onChange={(v) => { setTab(v); setNotice(null); }} />
      {tab === 'report' ? (
        <>
          <FilterBar onClear={() => setFilters(EMPTY)}><div className="grid gap-3 sm:grid-cols-2"><Days filters={filters} set={set} /></div></FilterBar>
          <ReportTab filters={filters} turn={turn} />
        </>
      ) : null}
      {tab === 'reviews' ? <ReviewsTab turn={turn} ask={setAsking} /> : null}
      {tab === 'referrals' ? <ReferralsTab filters={filters} set={set} turn={turn} ask={setAsking} download={(k) => void download(k)} /> : null}
      {tab === 'rewards' ? <RewardsTab filters={filters} set={set} turn={turn} download={(k) => void download(k)} /> : null}
      {tab === 'code' ? <CodeTab turn={turn} ask={setAsking} /> : null}
      <ConfirmDialog open={asking !== null} busy={busy} danger={asking?.danger ?? false} title={asking?.title ?? ''} confirmLabel={asking?.label ?? ''}
        onCancel={() => { setAsking(null); setShort(false); }} onConfirm={() => (asking && reason.trim().length >= 5 ? void act(asking) : setShort(true))}>
        <Input label="Reason" hint="At least 5 characters. Do not write a name or a number." error={short && reason.trim().length < 5 ? 'Write a reason first.' : undefined} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
      </ConfirmDialog>
    </div>
  );
}
