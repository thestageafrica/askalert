'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, cn } from '@askalert/ui';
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

function shortLeadChip(row: HubConversationListItem): string | null {
  const raw = (row.leadRef || row.leadId || '').replace(/^LEAD:/i, '').trim();
  if (!raw) return null;
  if (raw.length <= 8) return raw.toUpperCase();
  return raw.slice(0, 8).toUpperCase();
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
  const chip = shortLeadChip(row);
  if (chip) {
    return `Lead ${chip}`;
  }
  return row.kind === 'buyer_vendor' ? 'Lead chat' : 'Chat';
}

function displayPeer(label: string): string {
  return label.replace(/^buyer\s*[·•\-–:]\s*/i, '').trim() || label;
}

function initialsFrom(label: string): string {
  const cleaned = displayPeer(label);
  const parts = cleaned.split(/\s+/).filter(Boolean);
  const first = parts[0] ?? '';
  const second = parts[1] ?? '';
  if (first && second) {
    return `${first.charAt(0)}${second.charAt(0)}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

function ConversationRow({
  row,
  onSelect,
  asLink = true,
}: {
  row: HubConversationListItem;
  onSelect?: () => void;
  asLink?: boolean;
}) {
  const label = displayPeer(row.title?.trim() || 'Buyer');
  const content = (
    <>
      <div className="relative flex size-11 shrink-0 items-center justify-center rounded-xl bg-navy-950 text-xs font-extrabold text-orange-400">
        {initialsFrom(label)}
        {row.unread > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-orange-500 ring-2 ring-card" aria-hidden />
        ) : null}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-sm font-extrabold text-foreground">{label}</p>
        </div>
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
    </>
  );

  const className = cn(
    'flex min-h-14 w-full items-start gap-3 rounded-[1.5rem] border border-border/60 bg-card px-4 py-3 text-left transition hover:border-orange-500/40',
  );

  if (!asLink && onSelect) {
    return (
      <button type="button" onClick={onSelect} className={className}>
        {content}
      </button>
    );
  }

  return (
    <Link href={vendorChatHref(row.id)} className={className}>
      {content}
    </Link>
  );
}

export function VendorChatInbox() {
  const router = useRouter();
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

  const header = (
    <header>
      <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Vendor desk</p>
      <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-foreground">Chat</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Questions and replies with buyers. Numbers stay hidden.
      </p>
    </header>
  );

  if (!supabaseOn) {
    return (
      <div className="space-y-6">
        {header}
        <div className="rounded-[1.5rem] border border-border/60 bg-card p-5">
          <p className="text-sm font-semibold text-foreground">Connect Supabase to use chat</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Vendor chat uses the shared conversation hub.
          </p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-6">
        {header}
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
      </div>
    );
  }

  if (rows === null) {
    return (
      <div className="space-y-6">
        {header}
        <div className="h-32 animate-pulse rounded-[1.5rem] bg-card-muted" aria-busy="true" />
      </div>
    );
  }

  if (list.length === 0) {
    return (
      <div className="space-y-6">
        {header}
        <div className="rounded-[1.5rem] border border-border/60 bg-card p-5">
          <p className="text-sm font-semibold text-foreground">No chats yet</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Tap Ask a question on a lead to start a private chat with the buyer.
          </p>
          <Button href="/vendor/leads/" className="mt-4 min-h-11">
            Open leads
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}

      {/* Mobile: stacked cards */}
      <ul className="space-y-3 lg:hidden">
        {list.map((row) => (
          <li key={row.id}>
            <ConversationRow row={row} />
          </li>
        ))}
      </ul>

      {/* Desktop: master–detail with empty select pane */}
      <div className="hidden lg:grid lg:grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)] lg:gap-4">
        <div className="overflow-hidden rounded-[1.5rem] border border-border/60 bg-card">
          <div className="border-b border-border/70 px-4 py-3">
            <p className="text-sm font-extrabold text-foreground">Inbox</p>
            <p className="text-xs text-muted-foreground">
              {list.length} conversation{list.length === 1 ? '' : 's'}
            </p>
          </div>
          <ul className="aa-scroll max-h-[calc(100vh-14rem)] space-y-1.5 overflow-y-auto p-3">
            {list.map((row) => (
              <li key={row.id}>
                <ConversationRow
                  row={row}
                  asLink={false}
                  onSelect={() => router.push(vendorChatHref(row.id))}
                />
              </li>
            ))}
          </ul>
        </div>
        <div className="flex min-h-[28rem] flex-col items-center justify-center rounded-[1.5rem] border border-dashed border-border/70 bg-card/60 px-6 text-center">
          <p className="text-sm font-extrabold text-foreground">Select a chat</p>
          <p className="mt-2 max-w-xs text-sm text-muted-foreground">
            Pick a conversation on the left to reply. Numbers stay hidden until booking.
          </p>
        </div>
      </div>
    </div>
  );
}
