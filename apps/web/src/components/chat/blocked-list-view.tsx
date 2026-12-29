'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { blockedName, listBlocked, removeBlock, type BlockedPerson } from '../../lib/chat/chat-people';

/** The people this account has blocked, from both modes, with a way to unblock each. */
export function BlockedListView({ mode }: { mode: 'buyer' | 'vendor' }) {
  const [rows, setRows] = useState<BlockedPerson[] | null | undefined>(undefined);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ words: string; failed: boolean } | null>(null);
  const load = useCallback(() => {
    setRows(undefined);
    void listBlocked().then(setRows);
  }, []);
  useEffect(load, [load]);
  const unblock = (row: BlockedPerson) => {
    setBusyId(row.id);
    void removeBlock(row.id).then((ok) => {
      setBusyId(null);
      if (ok) setRows((now) => now?.filter((r) => r.id !== row.id));
      setMessage(ok ? { words: `${blockedName(row)} can message you again.`, failed: false } : { words: 'Could not unblock this person. Please try again.', failed: true });
    });
  };
  return (
    <div className="mx-auto w-full max-w-xl px-4 pb-24 pt-4">
      <Link href={mode === 'vendor' ? '/vendor/account/' : '/app/account/'} className="inline-flex min-h-11 items-center text-sm font-semibold text-muted-foreground">← Settings</Link>
      <h1 className="mt-1 text-xl font-extrabold text-foreground">Blocked people</h1>
      <p className="mt-1 text-sm text-muted-foreground">They cannot send you chat messages. Your bookings, payments and refunds with them continue. To block someone, open the chat and use its menu.</p>
      {message ? <p role={message.failed ? 'alert' : 'status'} className={message.failed ? 'mt-3 text-sm font-semibold text-danger' : 'mt-3 text-sm font-semibold text-foreground'}>{message.words}</p> : null}
      <BlockedList rows={rows} busyId={busyId} onUnblock={unblock} onRetry={load} />
    </div>
  );
}

export function BlockedList({ rows, busyId, onUnblock, onRetry }: {
  /** undefined while loading, null when it did not load. */
  rows: BlockedPerson[] | null | undefined;
  busyId: string | null;
  onUnblock: (row: BlockedPerson) => void;
  onRetry: () => void;
}) {
  if (rows === undefined) return <div role="status" aria-label="Loading blocked people" className="mt-4 h-16 rounded-2xl bg-card-muted motion-safe:animate-pulse" />;
  if (rows === null) {
    return (
      <div role="alert" className="mt-4 rounded-2xl border border-border/70 bg-card p-4">
        <p className="text-sm font-bold text-foreground">The list did not load.</p>
        <Button type="button" variant="secondary" className="mt-3 min-h-11" onClick={onRetry}>Try again</Button>
      </div>
    );
  }
  if (rows.length === 0) return <p className="mt-4 rounded-2xl border border-border/70 bg-card p-4 text-sm text-foreground">You have not blocked anyone.</p>;
  return (
    <ul className="mt-4 divide-y divide-border/60 rounded-2xl border border-border/70 bg-card">
      {rows.map((row) => (
        <li key={row.id} className="flex items-center gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-foreground">{blockedName(row)}</p>
            {row.about ? <p className="truncate text-xs text-muted-foreground">About: {row.about}</p> : null}
            <p className="text-xs text-muted-foreground">Blocked {new Date(row.blocked_at).toLocaleDateString('en-NG', { dateStyle: 'medium', timeZone: 'Africa/Lagos' })}</p>
          </div>
          <Button type="button" variant="secondary" className="min-h-11 shrink-0" disabled={busyId === row.id} aria-label={`Unblock ${blockedName(row)}`} onClick={() => onUnblock(row)}>Unblock</Button>
        </li>
      ))}
    </ul>
  );
}
