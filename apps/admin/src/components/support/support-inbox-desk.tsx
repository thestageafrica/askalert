'use client';

import { RecordPayments } from '../payments/payment-links';
import { RecordCode, RecordPeople } from '../record-code';
import { Gate } from '../gate';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { AskAlertSupabase } from '@askalert/db';
import { Button, cn } from '@askalert/ui';
import {
  CATEGORY_LABELS,
  dueLabel,
  fetchSupportQueue,
  replySupportCase,
  setTicketStatus,
  supportPhotoUrl,
  waitingAge,
  type AdminSupportCase,
  type QueueFilters,
  type ReadyReply,
  type SupportQueue,
} from '../../lib/support-admin';
import { disputeListSchema, type DisputeRow } from '../../lib/booking-disputes';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { paymentHref } from '../../lib/payment-links';
import { mayOpenPage } from '../../lib/roles';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { EmptyState, ErrorState, FILTER_FIELD_CLASS, FilterChips, KeyFacts, LoadingRows, Notice, PageHeader, Panel, StatGrid, StatTile, StatusBadge } from '../admin-ui';
import type { Tone } from '../../lib/status-tone';
import { CaseTools } from './case-tools';
import { ReadyReplies } from './ready-replies';
import { useAdminStore } from '../../lib/admin-store';
import { StaffAvatar } from '../staff-avatar';
import { BookingIssueResolution, ClaimResolution, DecidedCase } from './case-resolution';

const EVERYTHING: QueueFilters = { status: 'waiting', kind: '', category: '', assignee: '', side: '', older: '', search: '' };
const isOpen = (c: AdminSupportCase) => c.status === 'open' || c.status === 'under_review' || c.status === 'in_progress';
const ref = (c: AdminSupportCase) => `${c.kind === 'claim' ? 'DS' : 'SP'}-${c.id.replace(/-/g, '').slice(0, 6).toUpperCase()}`;
const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' });
const lastAt = (c: AdminSupportCase) => c.messages.at(-1)?.created_at ?? c.created_at;
/** AskAlert has not answered since the last message from a person. */
const awaitingStaff = (c: AdminSupportCase) => isOpen(c) && c.waiting_since !== null;

const STATUS_TONE: Record<AdminSupportCase['status'], Tone> = {
  open: 'warning',
  under_review: 'accent',
  in_progress: 'accent',
  resolved: 'success',
  closed: 'neutral',
};
const statusWord = (s: string) => s.replace('_', ' ').replace(/^./, (c) => c.toUpperCase());

export function SupportInboxDesk() {
  const openId = useSearchParams().get('case');
  const { role } = useAdminStore();
  const [filters, setFilters] = useState<QueueFilters>({ ...EVERYTHING, status: openId ? 'all' : 'waiting' });
  const [words, setWords] = useState('');
  const [queue, setQueue] = useState<SupportQueue | null | undefined>(undefined);
  const [issues, setIssues] = useState<Record<string, DisputeRow>>({});
  const [selectedId, setSelectedId] = useState<string | null>(openId);
  const [notice, setNotice] = useState<string | null>(null);
  const finance = role === 'finance';
  const set = (part: Partial<QueueFilters>) => setFilters((prev) => ({ ...prev, ...part }));

  // The words are looked up after a short pause in typing.
  useEffect(() => {
    const timer = setTimeout(() => setFilters((prev) => (prev.search === words ? prev : { ...prev, search: words })), 400);
    return () => clearTimeout(timer);
  }, [words]);

  const load = useCallback(async () => {
    const db = adminBrowserClient();
    if (!db) {
      setQueue(null);
      return;
    }
    const [next, issueRes] = await Promise.all([
      fetchSupportQueue(db, filters),
      finance ? Promise.resolve({ data: [] }) : adminRpc(db, 'admin_list_booking_disputes', { p_status: 'all' }),
    ]);
    setQueue(next);
    const parsed = disputeListSchema.safeParse(issueRes.data);
    setIssues(parsed.success ? Object.fromEntries(parsed.data.map((r) => [r.id, r])) : {});
  }, [filters, finance]);

  useEffect(() => {
    void load();
  }, [load]);

  const cases = queue === undefined ? undefined : queue === null ? null : queue.cases;
  const shown = cases ?? [];
  const selected = shown.find((c) => c.id === selectedId) ?? null;
  const counts = queue?.counts;
  const frozenMinor = Object.values(issues)
    .filter((r) => r.status === 'open' || r.status === 'under_review')
    .reduce((n, r) => n + r.frozen_payout_minor, 0);
  const loaded = Boolean(queue);
  const narrowed = Boolean(filters.search || filters.kind || filters.category || filters.assignee || filters.side || filters.older);
  const pick = (id: string, label: string, key: 'kind' | 'category' | 'assignee' | 'side' | 'older', options: readonly (readonly [string, string])[]) => (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-xs font-semibold text-muted-foreground">
        {label}
      </label>
      <select id={id} value={filters[key]} onChange={(e) => set({ [key]: e.target.value })} className={cn(FILTER_FIELD_CLASS, 'w-full text-sm')}>
        <option value="">Any</option>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <section aria-labelledby="inbox-title" className="space-y-5">
      <PageHeader
        eyebrow="Trust and safety"
        title={<span id="inbox-title">Dispute and support</span>}
        description={finance ? 'Support messages about money. You can read them and leave a note for the team.' : 'Every dispute and support message from buyers and vendors. Read the case, reply, and decide it without leaving the page.'}
      />
      <StatGrid>
        <StatTile label="Waiting for AskAlert" value={counts?.waiting ?? 0} tone={counts?.waiting ? 'warning' : 'success'} loading={!loaded} hint={counts?.waiting ? `${counts.unassigned} with nobody on them` : 'All answered'} />
        <StatTile label="Past the reply time" value={counts?.late ?? 0} tone={counts?.late ? 'danger' : 'success'} loading={!loaded} hint={counts?.escalated ? `${counts.escalated} with a super admin` : undefined} />
        <StatTile
          label="Open"
          value={(counts?.open_tickets ?? 0) + (counts?.open_disputes ?? 0)}
          loading={!loaded}
          hint={finance ? undefined : `${counts?.open_disputes ?? 0} disputes, ${formatNairaFromKobo(frozenMinor)} of payouts paused`}
        />
        <StatTile
          label="Rating, last 30 days"
          value={queue?.rating.average ? `${queue.rating.average} of 5` : 'None yet'}
          loading={!loaded}
          hint={queue?.rating.count ? `From ${queue.rating.count} ${queue.rating.count === 1 ? 'person' : 'people'}` : undefined}
        />
      </StatGrid>
      {notice ? <Notice tone="success">{notice}</Notice> : null}

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(20rem,26rem)_minmax(0,1fr)]">
        <div className={cn('flex min-w-0 flex-col gap-3', selected && 'hidden lg:flex')}>
          <FilterChips
            label="Show"
            value={filters.status}
            onChange={(status) => set({ status })}
            options={[
              { value: 'waiting', label: 'Needs reply', count: counts?.waiting },
              { value: 'open', label: 'Open' },
              { value: 'done', label: 'Finished' },
              { value: 'all', label: 'All' },
            ]}
          />
          <label htmlFor="inbox-search" className="sr-only">
            Search cases
          </label>
          <input
            id="inbox-search"
            type="search"
            value={words}
            maxLength={100}
            autoComplete="off"
            onChange={(e) => setWords(e.target.value)}
            placeholder="Search the words or a reference"
            className={cn(FILTER_FIELD_CLASS, 'w-full text-sm')}
          />
          <details className="rounded-2xl border border-border/60 bg-card px-3 py-1" open={narrowed || undefined}>
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold">Filters</summary>
            <div className="grid grid-cols-2 gap-2 pb-3">
              {finance ? null : pick('inbox-kind', 'Type', 'kind', [['claim', 'Disputes'], ['ticket', 'Support']])}
              {finance ? null : pick('inbox-category', 'About', 'category', Object.entries(CATEGORY_LABELS))}
              {pick('inbox-assignee', 'Who has it', 'assignee', [['me', 'Me'], ['none', 'Nobody'], ...(queue?.staff ?? []).map((s) => [s.id, s.name] as const)])}
              {pick('inbox-side', 'From', 'side', [['buyer', 'Buyers'], ['vendor', 'Vendors']])}
              {pick('inbox-age', 'Opened', 'older', [['24', 'Over a day ago'], ['72', 'Over 3 days ago'], ['168', 'Over a week ago']])}
              {narrowed ? (
                <Button type="button" variant="ghost" className="min-h-11 self-end" onClick={() => { setWords(''); setFilters((prev) => ({ ...EVERYTHING, status: prev.status })); }}>
                  Clear filters
                </Button>
              ) : null}
            </div>
          </details>

          <div className="min-w-0 space-y-2 lg:max-h-[44rem] lg:overflow-y-auto lg:pr-1 aa-scroll">
            {cases === undefined ? (
              <LoadingRows rows={4} label="Loading cases" />
            ) : cases === null ? (
              <ErrorState message="The inbox could not be loaded." onRetry={() => void load()} />
            ) : shown.length === 0 ? (
              <EmptyState title={narrowed ? 'Nothing matches' : filters.status === 'waiting' ? 'All clear' : 'No cases here'} description={narrowed ? 'Try different words or fewer filters.' : 'Nothing is waiting for you in this view.'} />
            ) : (
              <ul className="min-w-0 space-y-2">
                {shown.map((c) => {
                  const age = awaitingStaff(c) && c.waiting_since ? waitingAge(c.waiting_since) : null;
                  const due = c.due_at && isOpen(c) ? dueLabel(c.due_at) : null;
                  return (
                    <li key={c.id} className="min-w-0">
                      <button
                        type="button"
                        onClick={() => setSelectedId(c.id)}
                        aria-current={c.id === selectedId ? 'true' : undefined}
                        className={cn(
                          'w-full min-w-0 overflow-hidden rounded-2xl border p-3.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
                          c.id === selectedId ? 'border-orange-500/60 bg-orange-500/[0.07]' : 'border-border/70 bg-card hover:border-orange-500/40',
                        )}
                      >
                        <span className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                          <span className="truncate">
                            {c.kind === 'claim' ? 'Dispute' : 'Support'} · {ref(c)} · {c.opened_by}
                          </span>
                          <span className="shrink-0 normal-case tracking-normal">{when(lastAt(c))}</span>
                        </span>
                        <span className="mt-1 block truncate text-sm font-extrabold">{c.subject || c.job_title || 'Reported issue'}</span>
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">{c.message}</span>
                        <span className="mt-2 flex flex-wrap items-center gap-1.5">
                          <StatusBadge tone={STATUS_TONE[c.status]}>{statusWord(c.status)}</StatusBadge>
                          {c.booking_issue && isOpen(c) ? <StatusBadge tone="danger">Payout paused</StatusBadge> : null}
                          {age ? <StatusBadge tone={age.tone}>Waiting {age.label}</StatusBadge> : null}
                          {due ? <StatusBadge tone={due.tone}>{due.label}</StatusBadge> : null}
                          {c.escalated && isOpen(c) ? <StatusBadge tone="danger">With a super admin</StatusBadge> : null}
                          {c.category && c.kind === 'ticket' ? <StatusBadge tone="neutral">{CATEGORY_LABELS[c.category] ?? c.category}</StatusBadge> : null}
                          <span className="text-xs text-muted-foreground">{c.assignee ? c.assignee.name : 'Nobody has it'}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        <div className={cn('min-w-0', !selected && 'hidden lg:block')}>
          {selected ? (
            <CasePane
              item={selected}
              staff={queue?.staff ?? []}
              replies={queue?.replies ?? []}
              onOpen={setSelectedId}
              issue={issues[selected.id] ?? null}
              onBack={() => setSelectedId(null)}
              onChanged={load}
              onNotice={setNotice}
            />
          ) : (
            <EmptyState title="Select a case" description="Open one from the list to read the conversation, reply, and decide it." />
          )}
        </div>
      </div>
      {finance ? null : <ReadyReplies replies={queue?.replies ?? []} onSaved={load} />}
    </section>
  );
}

function Thumb({ path, label }: { path: string; label: string }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const db = adminBrowserClient();
    let live = true;
    if (db) void supportPhotoUrl(db, path).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [path]);
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label} in a new tab`} className="block size-20 overflow-hidden rounded-xl border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
      {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link */}
      <img src={url} alt={label} className="size-full object-cover" />
    </a>
  ) : (
    <span className="flex size-20 items-center justify-center rounded-xl border border-dashed border-border text-[10px] text-muted-foreground">
      {url === undefined ? '…' : 'Unavailable'}
    </span>
  );
}

function Bubble({ name, role, text, at, photo }: { name: string; role: string; text: string; at: string; photo: string | null }) {
  return (
    <li className={cn('flex min-w-0 gap-2', role === 'admin' ? 'flex-row-reverse' : 'flex-row')}>
      <span className="mt-5 shrink-0">
        {photo && role === 'admin' ? <StaffAvatar name={name} photo={photo} /> : photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo} alt={name} className="size-8 rounded-full object-cover" />
        ) : role === 'admin' ? <StaffAvatar name={name} /> : (
          <span aria-hidden className={cn('flex size-8 items-center justify-center rounded-full bg-card-muted text-[11px] font-extrabold text-foreground')}>
            {name.slice(0, 1).toUpperCase()}
          </span>
        )}
      </span>
      <div className={cn('flex min-w-0 max-w-[82%] flex-col', role === 'admin' ? 'items-end' : 'items-start')}>
        <p className="mb-1 px-1 text-[11px] font-bold text-muted-foreground">
          {name} · {when(at)}
        </p>
        <p
          className={cn(
            'max-w-full whitespace-pre-line break-words rounded-2xl px-3.5 py-2.5 text-sm',
            role === 'admin' ? 'rounded-tr-md border border-orange-500/25 bg-orange-500/12' : 'rounded-tl-md border border-border/60 bg-card-muted',
          )}
        >
          {text}
        </p>
      </div>
    </li>
  );
}

function CasePane({
  item,
  issue,
  staff,
  replies,
  onOpen,
  onBack,
  onChanged,
  onNotice,
}: {
  item: AdminSupportCase;
  issue: DisputeRow | null;
  staff: SupportQueue['staff'];
  replies: readonly ReadyReply[];
  onOpen: (id: string) => void;
  onBack: () => void;
  onChanged: () => Promise<void>;
  onNotice: (message: string | null) => void;
}) {
  const { role } = useAdminStore();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [tab, setTab] = useState<'conversation' | 'resolve'>('conversation');
  const endRef = useRef<HTMLDivElement>(null);
  const open = isOpen(item);
  const finished = !open;
  const isDispute = item.kind === 'claim';
  const liveIssue = isDispute && open && item.booking_issue;
  const startsOnDecision = isDispute && open;

  useEffect(() => {
    setBody('');
    setProblem(null);
    setTab(startsOnDecision ? 'resolve' : 'conversation');
  }, [item.id, startsOnDecision]);
  useEffect(() => {
    if (tab === 'conversation') endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [item.id, item.messages.length, tab]);

  const run = async (action: (db: AskAlertSupabase) => Promise<boolean>) => {
    const db = adminBrowserClient();
    if (!db) return false;
    setBusy(true);
    setProblem(null);
    const ok = await action(db);
    if (ok) await onChanged();
    else setProblem('That did not go through. Your role may not allow it.');
    setBusy(false);
    return ok;
  };

  const resolved = async (message: string) => {
    onNotice(message);
    await onChanged();
  };

  return (
    <section aria-label={`Case ${ref(item)}`} className="overflow-hidden rounded-3xl border border-border/70 bg-card shadow-sm">
      <header className="space-y-3 border-b border-border/60 px-4 py-4 sm:px-5">
        <div className="flex items-start gap-3">
          <button type="button" onClick={onBack} aria-label="Back to the list" className="min-h-11 min-w-11 shrink-0 rounded-full text-lg font-bold hover:bg-card-muted lg:hidden">
            ‹
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
              {isDispute ? 'Dispute' : 'Support'} · {ref(item)}
            </p>
            <h2 className="mt-0.5 break-words text-lg font-extrabold">{item.subject || item.job_title || 'Reported issue'}</h2>
          </div>
          <StatusBadge tone={STATUS_TONE[item.status]}>{statusWord(item.status)}</StatusBadge>
        </div>
        <KeyFacts
          columns={4}
          items={[
            { label: 'Opened by', value: <span className="capitalize">{item.opened_by}</span> },
            { label: 'Opened', value: when(item.created_at) },
            { label: 'User IDs', value: <RecordPeople id={item.booking_id ?? item.id} className="break-words" /> },
            { label: 'About', value: item.job_title ?? '—' },
            { label: 'Job reference', value: item.job_ref ?? '—' },
            ...(item.money ? [{ label: item.money.kind === 'payout' ? 'Payout' : 'Payment', value: `${formatNairaFromKobo(item.money.amount_minor)} · ${statusWord(item.money.status)}` }] : []),
            ...(item.rating ? [{ label: 'Their rating', value: `${item.rating} of 5${item.rating_note ? ` · ${item.rating_note}` : ''}` }] : []),
          ]}
        />
        <div className="flex flex-wrap gap-2">
          <RecordCode id={item.booking_id} />
          <RecordPayments kind="booking" id={item.booking_id} />
          {item.money?.kind === 'payout' ? <RecordPayments kind="payout" id={item.money.id} /> : null}
          {item.money?.kind === 'payment' ? (
            <Link href={paymentHref(item.money.id)} className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-bold hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
              Open the payment
            </Link>
          ) : null}
          {item.booking_id && mayOpenPage(role, '/bookings/detail') ? (
            <Link href={`/bookings/detail/?id=${encodeURIComponent(item.booking_id)}`} className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-bold hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
              Open the booking
            </Link>
          ) : null}
          {item.request_id && mayOpenPage(role, '/requests/detail') ? (
            <Link href={`/requests/detail/?id=${encodeURIComponent(item.request_id)}`} className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-bold hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
              Open the request
            </Link>
          ) : null}
          {item.kind === 'ticket' ? (
            <>
              {item.status !== 'in_progress' && open ? (
                <Gate rpc="admin_set_ticket_status"><Button type="button" variant="secondary" disabled={busy} onClick={() => void run((db) => setTicketStatus(db, item.id, 'in_progress'))}>
                  Mark in progress
                </Button></Gate>
              ) : null}
              <Gate rpc="admin_set_ticket_status"><Button
                type="button"
                variant={open ? 'primary' : 'secondary'}
                disabled={busy}
                onClick={() => void run((db) => setTicketStatus(db, item.id, finished ? 'open' : 'resolved'))}
              >
                {finished ? 'Reopen' : 'Mark resolved'}
              </Button></Gate>
              {open ? (
                <Gate rpc="admin_set_ticket_status"><Button type="button" variant="ghost" disabled={busy} onClick={() => void run((db) => setTicketStatus(db, item.id, 'closed'))}>
                  Close
                </Button></Gate>
              ) : null}
            </>
          ) : null}
        </div>
        {isDispute ? (
          <div role="tablist" aria-label="Case view" className="flex gap-1 rounded-2xl bg-card-muted p-1">
            {(['resolve', 'conversation'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={cn('min-h-11 flex-1 rounded-xl px-2 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', tab === t ? 'bg-card shadow-sm' : 'text-muted-foreground')}
              >
                {t === 'resolve' ? (open ? 'Decide' : 'Decision') : `Conversation (${item.messages.length + 1})`}
              </button>
            ))}
          </div>
        ) : null}
      </header>

      <CaseTools key={item.id} item={item} staff={staff} onChanged={onChanged} onOpen={onOpen} />

      {isDispute && tab === 'resolve' ? (
        <div className="space-y-4 px-4 py-4 sm:px-5">
          <div className="rounded-xl border border-border/60 bg-card-muted/40 p-3">
            <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">What was reported</p>
            <p className="mt-1 whitespace-pre-line break-words text-sm">{item.message}</p>
          </div>
          {!open && issue ? (
            <DecidedCase row={issue} onDone={(m) => void resolved(m)} />
          ) : !open ? (
            <Notice tone="success">
              <strong>Decision: </strong>
              {item.resolution_note ?? 'Closed.'}
            </Notice>
          ) : liveIssue && issue ? (
            <Panel title="Decide this case" description="The vendor payout is paused until you decide. Both sides are told what was decided and what happens next.">
              <BookingIssueResolution row={issue} onDone={(m) => void resolved(m)} />
            </Panel>
          ) : liveIssue ? (
            <ErrorState message="The booking details could not be loaded, so the decision form is not available. Reload the page." onRetry={() => void onChanged()} />
          ) : (
            <Panel title="Close this case" description="This case has no booking, so no money can move. Pick an outcome and write a note the person can read.">
              <ClaimResolution claimId={item.id} onDone={(m) => void resolved(m)} />
            </Panel>
          )}
        </div>
      ) : (
        <>
          <div className="max-h-[32rem] min-h-48 space-y-4 overflow-y-auto px-4 py-4 sm:px-5 aa-scroll">
            {item.resolution_note ? (
              <Notice tone="success">
                <strong>Decision: </strong>
                {item.resolution_note}
              </Notice>
            ) : null}
            <ol className="space-y-3.5">
              <Bubble name={item.opened_by} role={item.opened_by} text={item.message} at={item.created_at} photo={item.messages.find((m) => m.role === item.opened_by)?.avatar_url ?? null} />
              {item.photos.length ? (
                <li className="flex flex-wrap gap-2" aria-label="Photos">
                  {item.photos.map((p, i) =>
                    p.status === 'scanning' || p.status === 'rejected' ? (
                      <span key={p.id} className="flex size-20 items-center justify-center rounded-xl border border-dashed border-border px-1 text-center text-[10px] text-muted-foreground">
                        {p.status === 'scanning' ? 'Being scanned' : 'Failed virus scan'}
                      </span>
                    ) : (
                      <span key={p.id} className="relative">
                        <Thumb path={p.path} label={`Photo ${i + 1}`} />
                        {p.status === 'not_scanned' ? <span className="absolute inset-x-0 bottom-0 bg-warning/90 text-center text-[9px] font-bold text-navy-900">Not scanned</span> : null}
                      </span>
                    ),
                  )}
                </li>
              ) : null}
              {item.messages.map((m) => (
                <Bubble key={m.id} name={m.role === 'admin' ? 'AskAlert' : m.role} role={m.role} text={m.body} at={m.created_at} photo={m.avatar_url} />
              ))}
            </ol>
            <div ref={endRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run((db) => replySupportCase(db, item, body.trim())).then((ok) => ok && setBody(''));
            }}
            className="space-y-2 border-t border-border/60 bg-card p-3 sm:p-4"
          >
            <div className="flex gap-1.5 overflow-x-auto pb-1" aria-label="Ready replies">
              {replies.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  title={r.body}
                  onClick={() => setBody((prev) => (prev ? `${prev}\n${r.body}` : r.body))}
                  className="min-h-11 shrink-0 rounded-full border border-border px-3 text-xs font-semibold hover:border-orange-500/50 hover:bg-orange-500/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                >
                  {r.title}
                </button>
              ))}
            </div>
            {problem ? <Notice tone="danger">{problem}</Notice> : null}
            <label htmlFor={`reply-${item.id}`} className="sr-only">
              Reply
            </label>
            <textarea
              id={`reply-${item.id}`}
              rows={3}
              maxLength={2000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write a reply. Everyone on the case can read it."
              className={cn(FILTER_FIELD_CLASS, 'py-2.5 text-sm')}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-muted-foreground">{body.length} / 2000</p>
              <Gate rpc="support_case_reply"><Button type="submit" loading={busy} disabled={body.trim().length < 2}>
                Send reply
              </Button></Gate>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
