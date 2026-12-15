'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { AskAlertSupabase } from '@askalert/db';
import { Button, cn } from '@askalert/ui';
import {
  fetchSupportCases,
  replySupportCase,
  setTicketStatus,
  supportPhotoUrl,
  type AdminSupportCase,
  type CaseFilter,
} from '../../lib/support-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';

const FILTERS: { value: CaseFilter; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'done', label: 'Finished' },
  { value: 'all', label: 'All' },
];
const QUICK = [
  'Thanks for reaching out. We are looking into this now.',
  'Please add photos or screenshots of the problem.',
  'We have spoken to both sides and will update you shortly.',
  'This is now resolved. Reply here if anything is still wrong.',
];
const isOpen = (c: AdminSupportCase) => c.status === 'open' || c.status === 'under_review' || c.status === 'in_progress';
const ref = (c: AdminSupportCase) => `${c.kind === 'claim' ? 'DS' : 'SP'}-${c.id.replace(/-/g, '').slice(0, 6).toUpperCase()}`;
const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' });
const lastAt = (c: AdminSupportCase) => c.messages.at(-1)?.created_at ?? c.created_at;
/** AskAlert has not answered since the last message from a person. */
const awaitingStaff = (c: AdminSupportCase) => isOpen(c) && (c.messages.at(-1)?.role ?? c.opened_by) !== 'admin';

const STATUS_TONE: Record<AdminSupportCase['status'], string> = {
  open: 'bg-orange-500/15',
  under_review: 'bg-navy-700/12 dark:bg-surface/10',
  in_progress: 'bg-navy-700/12 dark:bg-surface/10',
  resolved: 'bg-success/15',
  closed: 'bg-card-muted text-muted-foreground',
};

export function SupportInboxDesk() {
  const openId = useSearchParams().get('case');
  const [filter, setFilter] = useState<CaseFilter>(openId ? 'all' : 'open');
  const [kind, setKind] = useState<'all' | 'claim' | 'ticket'>('all');
  const [query, setQuery] = useState('');
  const [cases, setCases] = useState<AdminSupportCase[] | null | undefined>(undefined);
  const [selectedId, setSelectedId] = useState<string | null>(openId);

  const load = useCallback(async () => {
    const db = adminBrowserClient();
    setCases(db ? await fetchSupportCases(db, filter) : null);
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  const q = query.trim().toLowerCase();
  const shown = (cases ?? [])
    .filter((c) => kind === 'all' || c.kind === kind)
    .filter((c) => !q || [c.subject, c.message, c.job_title, c.job_ref, ref(c)].some((f) => f?.toLowerCase().includes(q)))
    .sort((a, b) => Number(awaitingStaff(b)) - Number(awaitingStaff(a)) || Date.parse(lastAt(b)) - Date.parse(lastAt(a)));
  const selected = cases?.find((c) => c.id === selectedId) ?? null;
  const waiting = (cases ?? []).filter(awaitingStaff).length;

  return (
    <section aria-labelledby="inbox-title" className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3 rounded-[1.75rem] border border-border/60 bg-card p-4 sm:p-6">
        <div>
          <h1 id="inbox-title" className="text-2xl font-extrabold tracking-tight sm:text-3xl">
            Dispute/Support
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Every dispute and support message from buyers and vendors. Refunds and releases on a live booking are decided under Booking issues below.
          </p>
        </div>
        {cases ? (
          <p className="text-sm text-muted-foreground">
            <span className="font-extrabold text-foreground">{waiting}</span> waiting for AskAlert
          </p>
        ) : null}
      </header>

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 lg:h-[42rem] lg:grid-cols-[minmax(20rem,26rem)_minmax(0,1fr)]">
        <div className={cn('flex min-h-0 min-w-0 flex-col gap-3', selected && 'hidden lg:flex')}>
          <div className="flex w-full min-w-0 gap-1 rounded-2xl bg-card-muted p-1" role="tablist" aria-label="Status">
            {FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                role="tab"
                aria-selected={filter === f.value}
                onClick={() => setFilter(f.value)}
                className={cn(
                  'min-h-11 min-w-0 flex-1 truncate rounded-xl px-1 text-xs font-bold transition sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
                  filter === f.value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <label htmlFor="inbox-search" className="sr-only">
              Search cases
            </label>
            <input
              id="inbox-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search subject, job or reference"
              className="min-h-11 min-w-0 flex-1 rounded-2xl border border-border bg-card px-3.5 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            />
            <label htmlFor="inbox-kind" className="sr-only">
              Type
            </label>
            <select
              id="inbox-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as typeof kind)}
              className="min-h-11 w-28 shrink-0 rounded-2xl border border-border bg-card px-2 text-sm sm:w-auto sm:px-3"
            >
              <option value="all">All types</option>
              <option value="claim">Disputes</option>
              <option value="ticket">Support</option>
            </select>
          </div>

          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto lg:pr-1">
            {cases === undefined ? (
              <div className="space-y-2" aria-busy="true">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-20 animate-pulse rounded-2xl bg-card-muted" />
                ))}
              </div>
            ) : cases === null ? (
              <div className="rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm text-danger">
                <p className="font-bold">The inbox could not be loaded.</p>
                <Button variant="secondary" className="mt-3 min-h-11" onClick={() => void load()}>
                  Try again
                </Button>
              </div>
            ) : shown.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
                {q ? 'Nothing matches your search.' : 'All clear. Nothing here.'}
              </p>
            ) : (
              <ul className="min-w-0 space-y-2">
                {shown.map((c) => (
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
                        <span>
                          {c.kind === 'claim' ? 'Dispute' : 'Support'} · {ref(c)} · {c.opened_by}
                        </span>
                        <span className="flex items-center gap-1.5 normal-case tracking-normal">
                          {awaitingStaff(c) ? <span className="size-2 rounded-full bg-orange-500" aria-label="Waiting for AskAlert" /> : null}
                          {when(lastAt(c))}
                        </span>
                      </span>
                      <span className="mt-1 block truncate text-sm font-extrabold">{c.subject || c.job_title || 'Reported issue'}</span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">{c.message}</span>
                      <span className={cn('mt-2 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold', STATUS_TONE[c.status])}>
                        {c.status.replace('_', ' ')}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className={cn('min-h-0 min-w-0', !selected && 'hidden lg:block')}>
          {selected ? (
            <CasePane item={selected} onBack={() => setSelectedId(null)} onChanged={load} />
          ) : (
            <div className="flex h-full min-h-72 flex-col items-center justify-center rounded-[1.5rem] border border-dashed border-border bg-card/50 p-8 text-center">
              <p className="text-base font-extrabold">Select a case</p>
              <p className="mt-1 max-w-xs text-sm text-muted-foreground">Open one from the list to read the conversation and reply.</p>
            </div>
          )}
        </div>
      </div>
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

function CasePane({ item, onBack, onChanged }: { item: AdminSupportCase; onBack: () => void; onChanged: () => Promise<void> }) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const finished = item.status === 'resolved' || item.status === 'closed';

  useEffect(() => {
    setBody('');
    setProblem(null);
  }, [item.id]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [item.id, item.messages.length]);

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

  const Bubble = ({ name, role, text, at, photo }: { name: string; role: string; text: string; at: string; photo: string | null }) => (
    <li className={cn('flex min-w-0 gap-2', role === 'admin' ? 'flex-row-reverse' : 'flex-row')}>
      <span className="mt-5 shrink-0">
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo} alt={name} className="size-8 rounded-full object-cover" />
        ) : (
          <span aria-hidden className={cn('flex size-8 items-center justify-center rounded-full text-[11px] font-extrabold', role === 'admin' ? 'bg-navy-950 text-orange-400' : 'bg-card-muted text-foreground')}>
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

  return (
    <section aria-label={`Case ${ref(item)}`} className="flex h-full min-h-[28rem] flex-col overflow-hidden rounded-[1.5rem] border border-border/70 bg-card shadow-sm">
      <header className="flex items-start gap-3 border-b border-border/60 px-4 py-3">
        <button type="button" onClick={onBack} aria-label="Back to the list" className="min-h-11 min-w-11 shrink-0 rounded-full text-lg font-bold hover:bg-card-muted lg:hidden">
          ‹
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
            {item.kind === 'claim' ? 'Dispute' : 'Support'} · {ref(item)} · from {item.opened_by} · {when(item.created_at)}
          </p>
          <h2 className="mt-0.5 break-words text-lg font-extrabold">{item.subject || item.job_title || 'Reported issue'}</h2>
          {item.job_title ? (
            <p className="text-xs text-muted-foreground">
              About: {item.job_title}
              {item.job_ref ? ` · ${item.job_ref}` : ''}
            </p>
          ) : null}
        </div>
        <span className={cn('shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold', STATUS_TONE[item.status])}>{item.status.replace('_', ' ')}</span>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {item.booking_issue && isOpen(item) ? (
          <p className="rounded-xl border border-warning/50 bg-warning/10 p-3 text-sm">
            <span className="font-extrabold">A live booking is paused on this dispute.</span> Refund or release it under{' '}
            <a href="#booking-issues" className="font-bold text-orange-text underline">
              Booking issues
            </a>{' '}
            below.
          </p>
        ) : null}
        {item.resolution_note ? <p className="rounded-xl border border-success/40 bg-success/10 p-3 text-sm"><span className="font-extrabold">Decision:</span> {item.resolution_note}</p> : null}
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
        className="space-y-2 border-t border-border/60 bg-card p-3"
      >
        <div className="flex gap-1.5 overflow-x-auto pb-1" aria-label="Quick replies">
          {QUICK.map((text) => (
            <button
              key={text}
              type="button"
              onClick={() => setBody((prev) => (prev ? `${prev}\n${text}` : text))}
              className="min-h-9 shrink-0 rounded-full border border-border px-3 text-xs font-semibold hover:border-orange-500/50 hover:bg-orange-500/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            >
              {text.length > 38 ? `${text.slice(0, 36)}…` : text}
            </button>
          ))}
        </div>
        {problem ? (
          <p role="alert" className="text-sm font-semibold text-danger">
            {problem}
          </p>
        ) : null}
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
          className="w-full rounded-2xl border border-border bg-card-muted px-3.5 py-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-muted-foreground">{body.length} / 2000</p>
          <div className="flex gap-2">
            {item.kind === 'ticket' ? (
              <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => void run((db) => setTicketStatus(db, item.id, finished ? 'open' : 'closed'))}>
                {finished ? 'Reopen' : 'Close'}
              </Button>
            ) : null}
            <Button type="submit" className="min-h-11" loading={busy} disabled={body.trim().length < 2}>
              Send reply
            </Button>
          </div>
        </div>
      </form>
    </section>
  );
}
