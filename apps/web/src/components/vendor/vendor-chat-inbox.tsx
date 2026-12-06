'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Button } from '@askalert/ui';
import { askSummaryPreview } from '../../lib/format-ask-summary';
import {
  listConversationsForMe,
  type HubConversationListItem,
} from '../../lib/app/conversation-remote';
import { vendorChatHref } from '../../lib/app/static-nav';
import { useAuth } from '../../lib/auth/auth-provider';
import { webSupabaseEnabled } from '../../lib/supabase-browser';

function formatWhen(value: string | null): string {
  if (!value) {
    return '';
  }
  try {
    return new Intl.DateTimeFormat('en-NG', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(value));
  } catch {
    return '';
  }
}

function statusLabel(row: HubConversationListItem): string {
  if (row.status === 'taken_over') {
    return 'Team joined';
  }
  if (row.status === 'closed') {
    return 'Closed';
  }
  if (row.bookingId) {
    return 'Booking';
  }
  if (row.leadRef) {
    return row.leadRef;
  }
  return row.kind === 'buyer_vendor' ? 'Lead chat' : 'Chat';
}

export function VendorChatInbox() {
  const { user, ready: authReady } = useAuth();
  const [rows, setRows] = useState<HubConversationListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const supabaseOn = webSupabaseEnabled();

  useEffect(() => {
    if (!supabaseOn || !authReady) {
      return;
    }
    if (!user) {
      setRows([]);
      return;
    }
    let cancelled = false;
    void listConversationsForMe().then((result) => {
      if (cancelled) {
        return;
      }
      if ('conversations' in result) {
        setRows(result.conversations.filter((row) => row.kind === 'buyer_vendor'));
        setError(null);
      } else {
        setRows(null);
        setError(result.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [supabaseOn, authReady, user]);

  const list = useMemo(() => rows ?? [], [rows]);

  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Vendor desk</p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-foreground">Chat</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Questions and replies with buyers. Numbers stay hidden.
        </p>
      </header>

      {!supabaseOn ? (
        <div className="rounded-[1.5rem] border border-border/60 bg-card p-5">
          <p className="text-sm font-semibold text-foreground">Connect Supabase to use chat</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Vendor chat uses the shared conversation hub.
          </p>
        </div>
      ) : error ? (
        <div className="rounded-[1.5rem] border border-border/60 bg-card p-5">
          <p className="text-sm font-semibold text-foreground">Could not load chats</p>
          <p className="mt-1 text-sm text-muted-foreground">{error}</p>
          <Button
            className="mt-4 min-h-11"
            onClick={() => {
              setError(null);
              setRows(null);
              void listConversationsForMe().then((result) => {
                if ('conversations' in result) {
                  setRows(result.conversations.filter((row) => row.kind === 'buyer_vendor'));
                } else {
                  setError(result.error);
                }
              });
            }}
          >
            Retry
          </Button>
        </div>
      ) : rows === null ? (
        <div className="h-32 animate-pulse rounded-[1.5rem] bg-card-muted" aria-busy="true" />
      ) : list.length === 0 ? (
        <div className="rounded-[1.5rem] border border-border/60 bg-card p-5">
          <p className="text-sm font-semibold text-foreground">No chats yet</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Tap Ask a question on a lead to start a private chat with the buyer.
          </p>
          <Button href="/vendor/leads/" className="mt-4 min-h-11">
            Open leads
          </Button>
        </div>
      ) : (
        <ul className="space-y-3">
          {list.map((row) => (
            <li key={row.id}>
              <Link
                href={vendorChatHref(row.id)}
                className="flex min-h-14 items-start justify-between gap-3 rounded-[1.5rem] border border-border/60 bg-card px-4 py-3 transition hover:border-orange-500/40"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold text-foreground">{row.title}</p>
                  <p className="mt-0.5 text-xs font-semibold uppercase tracking-wide text-orange-text">
                    {statusLabel(row)}
                  </p>
                  <p className="mt-1 truncate text-sm text-muted-foreground">
                    {askSummaryPreview(row.lastBody ?? 'No messages yet', 100)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-xs text-muted-foreground">{formatWhen(row.lastAt)}</p>
                  {row.unread > 0 ? (
                    <span className="mt-2 inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-orange-500 px-1.5 text-[10px] font-extrabold text-navy-900">
                      {row.unread > 9 ? '9+' : row.unread}
                    </span>
                  ) : null}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
