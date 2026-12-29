'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { fetchTalk, OPEN_TALK, setBlocked, talkLine, type TalkState } from '../../lib/chat/chat-people';
import type { MenuItem } from './chat-screen';

/** May I write in this chat, and blocking or unblocking the other person. Used by the buyer and the vendor chat. */
export function useChatPeople({ conversationId, enabled, revision, onNotice }: {
  conversationId: string;
  /** Only a buyer and vendor chat has another person in it. */
  enabled: boolean;
  /** Asks again when something changes in the chat. */
  revision: number;
  onNotice: (words: string) => void;
}) {
  const [talk, setTalk] = useState<TalkState>(OPEN_TALK);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void fetchTalk(conversationId).then((next) => {
      if (live) setTalk(next);
    });
    return () => {
      live = false;
    };
  }, [conversationId, enabled, revision]);

  const change = useCallback((on: boolean) => {
    setBusy(true);
    setError(null);
    void setBlocked(conversationId, on).then((result) => {
      setBusy(false);
      if (!result.ok) {
        if (on) setError(result.error);
        else onNotice(result.error);
        return;
      }
      setTalk(result.talk);
      setAsking(false);
      onNotice(on ? 'Blocked. They cannot send you chat messages.' : 'Unblocked. You can chat again.');
    });
  }, [conversationId, onNotice]);

  const blocked = talk.state === 'blocked_by_me';
  const menu: MenuItem[] = enabled
    ? [blocked ? { label: 'Unblock this person', onSelect: () => change(false) } : { label: 'Block this person', onSelect: () => setAsking(true) }]
    : [];
  return {
    menu,
    /** In place of the message box, or null when the person can write. */
    closed: talkLine(talk) ? <TalkBar talk={talk} busy={busy} onUnblock={() => change(false)} /> : null,
    sheet: <BlockSheet open={asking} busy={busy} error={error} onCancel={() => setAsking(false)} onBlock={() => change(true)} />,
  };
}

export function TalkBar({ talk, busy, onUnblock }: { talk: TalkState; busy: boolean; onUnblock: () => void }) {
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-2 py-1">
      <p className="min-w-0 flex-1 text-sm font-semibold text-foreground">{talkLine(talk)}</p>
      {talk.state === 'blocked_by_me' ? <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={onUnblock}>Unblock</Button> : null}
    </div>
  );
}

export function BlockSheet({ open, busy, error, onCancel, onBlock }: { open: boolean; busy: boolean; error: string | null; onCancel: () => void; onBlock: () => void }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-navy-950/60 backdrop-blur-sm sm:items-center sm:p-4" role="presentation" onClick={onCancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="block-title"
        className="w-full max-w-md rounded-t-[1.75rem] border border-border/70 bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-[1.75rem]"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="block-title" className="text-lg font-extrabold text-foreground">Block this person?</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>They cannot send you chat messages, in the app or on WhatsApp.</li>
          <li>Your bookings, payments and refunds with them continue.</li>
          <li>We do not tell them. You can unblock them at any time.</li>
        </ul>
        {error ? <p className="mt-3 text-sm font-semibold text-danger" role="alert">{error}</p> : null}
        <div className="mt-4 flex gap-2">
          <Button type="button" variant="secondary" className="min-h-11 flex-1" onClick={onCancel}>Cancel</Button>
          <Button type="button" className="min-h-11 flex-1" disabled={busy} onClick={onBlock}>{busy ? 'Blocking…' : 'Block'}</Button>
        </div>
      </div>
    </div>
  );
}
