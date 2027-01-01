'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { countOf } from '@askalert/core';
import { Button, cn } from '@askalert/ui';
import { AUDIT_KINDS, type AuditKind } from '../lib/audit-words';
import {
  checkResult, dayHeading, dayKey, dayStart, entryDetails, entryKind, entryText, loadAudit, recordLink, safePayload, sentenceParts, timeOf, whoText,
  type AuditEntry, type AuditFilters, type AuditPage,
} from '../lib/audit-entry';
import { EmptyState, ErrorState, FILTER_FIELD_CLASS, FilterChips, LoadingRows, Notice } from './admin-ui';
import { FOCUS } from './on-this-page';
import { RecordPayments } from './payments/payment-links';
import { RecordCode, RecordPeople } from './record-code';
import { StaffFaceOf } from './staff-avatar';
import { useUrlFilter } from './url-filters';

const DAY_MS = 86_400_000;
const SHAPES: Record<AuditKind | 'system', ReactNode> = {
  settings: <><rect x="3" y="7" width="18" height="10" rx="5" /><circle cx="16" cy="12" r="2" /></>,
  payments: <><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M3 10.5h18" /></>,
  vendors: <><path d="M4 10v9h16v-9" /><path d="M3 10l2-5h14l2 5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0Z" /></>,
  requests: <><path d="M6 4h12v16H6z" /><path d="M9 9h6M9 13h6" /></>,
  accounts: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></>,
  messages: <path d="M4 5h16v11H9l-5 4z" />,
  documents: <><path d="M6 3h8l4 4v14H6z" /><path d="M12 17v-6M9.5 13 12 10.5 14.5 13" /></>,
  viewing: <><path d="M2.5 12S6 6 12 6s9.5 6 9.5 6S18 18 12 18s-9.5-6-9.5-6Z" /><circle cx="12" cy="12" r="2.5" /></>,
  growth: <><path d="M12 20V9" /><path d="M12 9c0-3 2-5 6-5 0 4-2 6-6 6M12 13c0-3-2-4-6-4 0 3 2 5 6 5" /></>,
  content: <><path d="M4 17V7l12-3v16L4 17Z" /><path d="M19 9v6" /></>,
  health: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  other: <><circle cx="12" cy="12" r="8" /><path d="M12 11v5M12 8h.01" /></>,
  system: <path d="M3 12h4l3-7 4 14 3-7h4" />,
};
function KindIcon({ kind }: { kind: AuditKind }) {
  return (
    <span aria-hidden className={cn('grid size-10 shrink-0 place-items-center rounded-full', kind === 'settings' || kind === 'payments' ? 'bg-orange-500/15 text-orange-text' : kind === 'documents' ? 'bg-success/15 text-success' : 'bg-card-muted text-foreground')}>
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{SHAPES[kind]}</svg>
    </span>
  );
}

const Sentence = ({ text }: { text: string }) => <>{sentenceParts(text).map((p, i) => (p.strong ? <strong key={i} className="font-semibold">{p.text}</strong> : <span key={i}>{p.text}</span>))}</>;

/** The codes behind an entry. Secrets, phone numbers and emails are hidden here too. */
function Technical({ entry }: { entry: AuditEntry }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState('');
  const text = JSON.stringify({ entry: entry.id, action: entry.action, table: entry.table, record: entry.record_id, by: entry.actor, details: safePayload(entry) }, null, 2);
  const copy = () => void navigator.clipboard.writeText(entry.record_id ?? entry.id).then(() => setCopied('Copied'), () => setCopied('Could not copy'));
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-4">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn('min-h-11 text-sm font-semibold text-orange-text', FOCUS)}>{open ? 'Hide technical details' : 'Technical details'}</button>
        <button type="button" onClick={copy} className={cn('min-h-11 text-sm font-semibold text-orange-text', FOCUS)}>Copy ID</button>
        <span role="status" className="text-xs text-muted-foreground">{copied}</span>
      </div>
      {open ? <pre tabIndex={0} aria-label="Technical details" className="max-h-72 max-w-full overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-card p-3 font-mono text-[11px] leading-relaxed [overflow-wrap:anywhere]">{text}</pre> : null}
    </div>
  );
}

/** The result of one health check: only what is not zero, then how many are clear. */
function Checks({ entry }: { entry: AuditEntry }) {
  const { open, clear } = checkResult(entry);
  return (
    <div className="space-y-2">
      <span className={cn('inline-flex rounded-full px-3 py-1 text-xs font-semibold', open.length ? 'bg-warning/20 text-foreground' : 'bg-success/15 text-foreground')}>
        {open.length ? `${countOf(open.length, 'thing')} ${open.length === 1 ? 'needs' : 'need'} a look` : 'All clear'}
      </span>
      <dl className="space-y-1 text-sm">
        {open.map((c) => <div key={c.label} className="flex justify-between gap-3"><dt className="min-w-0">{c.label}</dt><dd className="font-semibold tabular-nums">{c.value.toLocaleString('en-NG')}</dd></div>)}
        {open.length && clear ? <div className="flex justify-between gap-3 text-muted-foreground"><dt>{countOf(clear, 'other check')}</dt><dd>All clear</dd></div> : null}
      </dl>
    </div>
  );
}

/** One thing that happened. It opens in place. */
export function AuditRow({ entry, startOpen = false }: { entry: AuditEntry; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const check = entry.action === 'watchdog_run';
  const link = recordLink(entry);
  const money = entry.table === 'payouts' ? 'payout' : entry.table === 'refunds' ? 'refund' : entry.table === 'refund_attempts' ? 'refund_attempt' : null;
  // A run with something new in it is shown with its numbers at once.
  if (check && entry.n === 1) {
    return (
      <li className="min-w-0 space-y-2 border-b border-border/60 p-4 last:border-0">
        <div className="flex items-baseline justify-between gap-3"><p className="text-sm"><Sentence text={entryText(entry)} /></p><p className="text-sm text-muted-foreground">{timeOf(entry.at)}</p></div>
        <Checks entry={entry} />
        <Technical entry={entry} />
      </li>
    );
  }
  return (
    <li className="min-w-0 border-b border-border/60 last:border-0">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn('flex min-h-14 w-full items-start gap-3 px-4 py-3 text-left', FOCUS)}>
        <KindIcon kind={entryKind(entry)} />
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <span className="block text-sm"><Sentence text={entryText(entry)} /></span>
          <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground"><StaffFaceOf who={entry.actor} /><span>{whoText(entry)} · {entry.n > 1 ? `${timeOf(entry.since)} to ${timeOf(entry.at)}` : timeOf(entry.at)}</span></span>
        </span>
        <svg aria-hidden viewBox="0 0 24 24" className={cn('mt-1 size-5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open ? (
        <div className="min-w-0 space-y-2 border-t border-border/60 bg-card-muted/60 px-4 py-3">
          {check ? <Checks entry={entry} /> : null}
          <dl className="space-y-1.5 text-sm">
            {entryDetails(entry).map((line, i) => (
              <div key={i} className="flex justify-between gap-4"><dt className="shrink-0 text-muted-foreground">{line.label}</dt><dd className={cn('min-w-0 text-right [overflow-wrap:anywhere]', line.label === 'After' && 'font-semibold')}>{line.value}</dd></div>
            ))}
            {entry.record_id ? <div className="flex justify-between gap-4 empty:hidden"><dt className="sr-only">About</dt><dd className="ml-auto text-right"><RecordCode id={entry.record_id} /> <RecordPeople id={entry.record_id} /></dd></div> : null}
          </dl>
          {link ? <Link href={link.href} className="inline-flex min-h-11 items-center text-sm font-bold underline">{link.label}</Link> : null}
          {money && entry.record_id ? <RecordPayments kind={money} id={entry.record_id} /> : null}
          <Technical entry={entry} />
        </div>
      ) : null}
    </li>
  );
}

export function SystemRow({ count, onShow }: { count: number; onShow: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-dashed border-border px-4 py-3">
      <svg aria-hidden viewBox="0 0 24 24" className="size-6 shrink-0 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{SHAPES.system}</svg>
      <p className="min-w-0 flex-1 text-sm">System activity, {count > 10_000 ? 'more than 10,000 entries' : `${count.toLocaleString('en-NG')} ${count === 1 ? 'entry' : 'entries'}`}
        <span className="block text-xs text-muted-foreground">Checks AskAlert runs by itself. Hidden.</span></p>
      <button type="button" onClick={onShow} className={cn('min-h-11 px-2 text-sm font-bold text-orange-text', FOCUS)}>Show</button>
    </div>
  );
}

export function AuditList({ rows, now }: { rows: readonly AuditEntry[]; now?: number }) {
  const days: { key: string; rows: AuditEntry[] }[] = [];
  for (const row of rows) {
    const key = dayKey(row.at);
    const last = days[days.length - 1];
    if (last?.key === key) last.rows.push(row);
    else days.push({ key, rows: [row] });
  }
  return (
    <>
      {days.map((day) => (
        <section key={day.key} className="min-w-0 space-y-2">
          <h2 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{dayHeading(day.rows[0]?.at ?? day.key, now)}</h2>
          <ul className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card shadow-sm">{day.rows.map((row) => <AuditRow key={row.id} entry={row} />)}</ul>
        </section>
      ))}
    </>
  );
}

const VIEWS = [{ value: 'staff', label: 'Staff' }, { value: 'system', label: 'System' }, { value: 'all', label: 'Everything' }] as const;
const TIMES = [{ value: 'today', label: 'Today' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: 'pick', label: 'Pick dates' }] as const;
type View = (typeof VIEWS)[number]['value'];
type Time = (typeof TIMES)[number]['value'];
const oneOf = <T extends string>(options: readonly { value: T }[], value: string, other: T): T => options.find((o) => o.value === value)?.value ?? other;

export function AuditView() {
  const [who, setWho] = useUrlFilter('who');
  const [when, setWhen] = useUrlFilter('when');
  const [kind, setKind] = useUrlFilter('kind');
  const [record, setRecord] = useUrlFilter('record');
  const view: View = oneOf(VIEWS, who, 'staff');
  const time: Time = oneOf(TIMES, when, 'today');
  const [person, setPerson] = useState('');
  const [typed, setTyped] = useState({ q: '', action: '', table: '' });
  const [asked, setAsked] = useState(typed);
  const [from, setFrom] = useState(() => dayKey(Date.now() - 6 * DAY_MS));
  const [to, setTo] = useState(() => dayKey(Date.now()));
  const [rows, setRows] = useState<AuditEntry[]>([]);
  const [first, setFirst] = useState<AuditPage | null>(null);
  const [next, setNext] = useState<AuditPage['next']>(null);
  const [state, setState] = useState<'loading' | 'older' | 'ready' | 'failed'>('loading');
  const [again, setAgain] = useState(0);
  const turn = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => setAsked(typed), 400);
    return () => window.clearTimeout(timer);
  }, [typed]);

  const filters = useCallback((): AuditFilters => {
    const days = time === '7' ? 6 : time === '30' ? 29 : 0;
    const [a, b] = from <= to ? [from, to] : [to, from];
    return {
      view, kind: AUDIT_KINDS.some(([k]) => k === kind) ? kind : '', person, record, ...asked,
      from: dayStart(time === 'pick' ? a : dayKey(Date.now() - days * DAY_MS)),
      to: time === 'pick' ? dayStart(dayKey(Date.parse(dayStart(b)) + DAY_MS)) : null,
    };
  }, [view, time, kind, person, record, asked, from, to]);

  useEffect(() => {
    const mine = (turn.current += 1);
    setState('loading');
    void loadAudit(filters(), null).then((page) => {
      if (mine !== turn.current) return;
      setRows(page?.rows ?? []);
      setFirst(page);
      setNext(page?.next ?? null);
      setState(page ? 'ready' : 'failed');
    });
  }, [filters, again]);

  const older = async () => {
    const mine = turn.current;
    setState('older');
    const page = await loadAudit(filters(), next);
    if (mine !== turn.current) return;
    if (page) {
      setRows((was) => [...was, ...page.rows]);
      setNext(page.next);
    }
    setState(page ? 'ready' : 'failed');
  };

  const people = first?.people ?? [];
  const narrowed = Boolean(kind || person || asked.q || asked.action || asked.table);
  const clear = () => { setPerson(''); setTyped({ q: '', action: '', table: '' }); setKind(''); };
  return (
    <div className="min-w-0 space-y-4">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Audit log</h1>
        <p className="mt-1 text-sm text-muted-foreground">Who did what, and when. Staff actions are kept. System checks are summarised.</p>
      </div>
      {record ? <Notice>Everything about one record, from the start. <button type="button" className={cn('min-h-11 font-bold underline', FOCUS)} onClick={() => setRecord('')}>Show all entries</button></Notice> : (
        <>
          <FilterChips label="Who" value={view} options={VIEWS} onChange={(v) => setWho(v === 'staff' ? '' : v)} />
          <FilterChips soft label="When" value={time} options={TIMES} onChange={(v) => setWhen(v === 'today' ? '' : v)} />
          {time === 'pick' ? (
            <div className="grid grid-cols-2 gap-3">
              <label className="min-w-0 text-sm font-medium">From<input type="date" value={from} max={dayKey(Date.now())} onChange={(e) => e.target.value && setFrom(e.target.value)} className={cn(FILTER_FIELD_CLASS, 'mt-1 min-w-0')} /></label>
              <label className="min-w-0 text-sm font-medium">To<input type="date" value={to} max={dayKey(Date.now())} onChange={(e) => e.target.value && setTo(e.target.value)} className={cn(FILTER_FIELD_CLASS, 'mt-1 min-w-0')} /></label>
            </div>
          ) : null}
        </>
      )}
      <div className="grid grid-cols-2 gap-3">
        <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)} className={cn(FILTER_FIELD_CLASS, 'min-w-0')}>
          <option value="">All kinds</option>
          {AUDIT_KINDS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select aria-label="Person" value={person} disabled={view === 'system' && !record} onChange={(e) => setPerson(e.target.value)} className={cn(FILTER_FIELD_CLASS, 'min-w-0')}>
          <option value="">All people</option>
          {person && !people.some((p) => p.id === person) ? <option value={person}>Chosen person</option> : null}
          {people.map((p) => <option key={p.id} value={p.id}>{p.email}</option>)}
        </select>
      </div>
      <div className="relative">
        <svg aria-hidden viewBox="0 0 24 24" className="pointer-events-none absolute left-3 top-3 size-5 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg>
        <input type="search" aria-label="Search a name, payment or request" placeholder="Search a name, payment or request" maxLength={80} value={typed.q} onChange={(e) => setTyped({ ...typed, q: e.target.value })} className={cn(FILTER_FIELD_CLASS, 'pl-10')} />
      </div>
      <details className="text-sm">
        <summary className={cn('inline-flex min-h-11 cursor-pointer items-center font-semibold text-muted-foreground', FOCUS)}>Advanced</summary>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium">Action code<input value={typed.action} maxLength={60} placeholder="vendor_approve" onChange={(e) => setTyped({ ...typed, action: e.target.value })} className={cn(FILTER_FIELD_CLASS, 'mt-1')} /></label>
          <label className="text-sm font-medium">Exact table name<input value={typed.table} maxLength={60} placeholder="vendor_profiles" onChange={(e) => setTyped({ ...typed, table: e.target.value })} className={cn(FILTER_FIELD_CLASS, 'mt-1')} /></label>
        </div>
      </details>

      {state === 'loading' ? <LoadingRows rows={5} label="Loading entries" /> : (
        <>
          <AuditList rows={rows} />
          {state === 'failed' ? <ErrorState message={rows.length ? 'The older entries did not load. Check your connection.' : 'The audit log did not load. Check your connection, or choose fewer days.'} onRetry={() => (rows.length ? void older() : setAgain(again + 1))} /> : null}
          {state !== 'failed' && rows.length === 0 && !next ? (
            <EmptyState title={narrowed ? 'Nothing matches' : time === 'today' && !record ? 'Nothing yet today' : 'Nothing here'} description={narrowed ? 'Change the filters or look at more days.' : 'Try more days.'}
              action={narrowed ? <Button type="button" variant="secondary" onClick={clear}>Clear the filters</Button> : time === 'today' && !record ? <Button type="button" variant="secondary" onClick={() => setWhen('7')}>Show 7 days</Button> : undefined} />
          ) : null}
          {view === 'staff' && !record && first?.system ? <SystemRow count={first.system} onShow={() => setWho('system')} /> : null}
          {next && state !== 'failed' ? <Button type="button" variant="secondary" className="min-h-11 w-full" loading={state === 'older'} onClick={() => void older()}>Load older entries</Button> : null}
        </>
      )}
    </div>
  );
}
