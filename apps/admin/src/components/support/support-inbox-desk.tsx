'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { AskAlertSupabase } from '@askalert/db';
import { Button } from '@askalert/ui';
import {
  fetchSupportCases,
  replySupportCase,
  setTicketStatus,
  supportPhotoUrl,
  type AdminSupportCase,
  type CaseFilter,
} from '../../lib/support-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';

function when(iso: string): string {
  return new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' });
}

const FILTERS: { value: CaseFilter; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'done', label: 'Finished' },
  { value: 'all', label: 'All' },
];

export function SupportInboxDesk() {
  const openId = useSearchParams().get('case');
  // A link to one case shows it whatever its status.
  const [filter, setFilter] = useState<CaseFilter>(openId ? 'all' : 'open');
  const [cases, setCases] = useState<AdminSupportCase[] | null | undefined>(undefined);

  const load = useCallback(async () => {
    const db = adminBrowserClient();
    setCases(db ? await fetchSupportCases(db, filter) : null);
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="space-y-4">
      <header className="rounded-[1.75rem] border border-border/60 bg-card p-6">
        <h1 className="text-3xl font-extrabold tracking-tight">Dispute/Support</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Every dispute and support message from buyers and vendors. Refunds and releases on a live booking are decided
          under Booking issues below.
        </p>
      </header>
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Button
            key={f.value}
            type="button"
            variant={filter === f.value ? 'primary' : 'ghost'}
            className="min-h-11"
            onClick={() => setFilter(f.value)}
          >
            {f.label}
          </Button>
        ))}
      </div>
      {cases === undefined ? (
        <div className="h-24 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />
      ) : cases === null ? (
        <p className="text-sm text-danger">The inbox could not be loaded.</p>
      ) : cases.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing here.</p>
      ) : (
        <ul className="space-y-3">
          {cases.map((item) => (
            <CaseRow key={item.id} item={item} startOpen={item.id === openId} onChanged={load} />
          ))}
        </ul>
      )}
    </section>
  );
}

function CaseRow({ item, startOpen, onChanged }: { item: AdminSupportCase; startOpen: boolean; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(startOpen);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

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

  const finished = item.status === 'resolved' || item.status === 'closed';

  return (
    <li className="rounded-xl border border-border bg-card text-sm">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="min-h-11 w-full p-4 text-left">
        <span className="block font-semibold">
          {item.kind === 'claim' ? 'Dispute' : 'Support'} · from {item.opened_by}
          {item.job_ref ? ` · ${item.job_ref}` : ''} · {item.status.replace('_', ' ')}
        </span>
        <span className="mt-1 block text-foreground">{item.subject || item.job_title || 'Reported issue'}</span>
        <span className="mt-1 block text-xs text-muted-foreground">
          {when(item.created_at)} · {item.messages.length} replies · {item.photos.length} photos
        </span>
      </button>
      {open ? (
        <div className="space-y-3 border-t border-border/60 p-4">
          {item.job_title ? <p className="text-xs text-muted-foreground">About: {item.job_title}</p> : null}
          <p className="whitespace-pre-line">{item.message}</p>
          {item.messages.map((m) => (
            <div key={m.id} className="rounded-xl bg-card-muted px-3 py-2">
              <p className="text-xs font-bold text-muted-foreground">
                {m.role === 'admin' ? 'AskAlert' : m.role} · {when(m.created_at)}
              </p>
              <p className="whitespace-pre-line">{m.body}</p>
            </div>
          ))}
          {item.photos.length ? (
            <div className="flex flex-wrap gap-2">
              {item.photos.map((p, index) =>
                p.status === 'scanning' || p.status === 'rejected' ? (
                  <span key={p.id} className="text-xs text-muted-foreground">
                    Photo {index + 1}: {p.status === 'scanning' ? 'being scanned' : 'failed the virus scan'}
                  </span>
                ) : (
                  <Button
                    key={p.id}
                    type="button"
                    variant="secondary"
                    className="min-h-11"
                    onClick={async () => {
                      const db = adminBrowserClient();
                      const url = db ? await supportPhotoUrl(db, p.path) : null;
                      if (url) window.open(url, '_blank', 'noopener,noreferrer');
                      else setProblem('The photo could not be opened.');
                    }}
                  >
                    Photo {index + 1}
                    {p.status === 'not_scanned' ? ' (not scanned)' : ''}
                  </Button>
                ),
              )}
            </div>
          ) : null}
          {item.resolution_note ? <p className="text-xs">Decision: {item.resolution_note}</p> : null}
          {problem ? (
            <p role="alert" className="text-danger">
              {problem}
            </p>
          ) : null}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run((db) => replySupportCase(db, item, body.trim())).then((ok) => {
                if (ok) setBody('');
              });
            }}
            className="space-y-2"
          >
            <label htmlFor={`reply-${item.id}`} className="font-semibold">
              Reply
            </label>
            <textarea
              id={`reply-${item.id}`}
              rows={3}
              maxLength={2000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="w-full rounded-xl border border-border bg-card-muted px-3 py-2 text-foreground"
            />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" className="min-h-11" loading={busy} disabled={body.trim().length < 2}>
                Send reply
              </Button>
              {item.kind === 'ticket' ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => void run((db) => setTicketStatus(db, item.id, finished ? 'open' : 'closed'))}
                >
                  {finished ? 'Reopen' : 'Close'}
                </Button>
              ) : null}
            </div>
          </form>
        </div>
      ) : null}
    </li>
  );
}
