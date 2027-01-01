'use client';

import Link from 'next/link';
import { useSupportUnread } from '../../lib/app/use-support-unread';

/** Round button on the Menu page, above the Menu tab, that opens Dispute/Support. With new replies it shows how many and pulses softly until it is opened. */
export function SupportFab({ mode }: { mode: 'buyer' | 'vendor' }) {
  const { unread, fresh, opened } = useSupportUnread(mode);
  return <SupportFabView mode={mode} unread={unread} fresh={fresh} onOpen={opened} />;
}

export function SupportFabView({ mode, unread, fresh, onOpen }: { mode: 'buyer' | 'vendor'; unread: number; fresh: boolean; onOpen?: () => void }) {
  const list = mode === 'vendor' ? '/vendor/disputes/' : '/app/disputes/';
  return (
    <Link
      href={unread > 0 ? list : `${list}?new=1`}
      onClick={onOpen}
      aria-label={unread > 0 ? `Dispute or support, ${unread} new ${unread === 1 ? 'reply' : 'replies'}` : 'Dispute or support'}
      className="fixed bottom-[calc(6.5rem+env(safe-area-inset-bottom))] right-4 z-30 flex size-14 items-center justify-center rounded-full bg-orange-500 text-navy-900 shadow-[0_12px_28px_var(--glow-orange-strong)] transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-950 lg:bottom-8 lg:right-8"
    >
      {fresh ? <span aria-hidden className="support-pulse pointer-events-none absolute inset-0 rounded-full border-2 border-orange-500" /> : null}
      {unread > 0 ? <span aria-hidden className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full border-2 border-background bg-navy-900 px-1 text-xs font-extrabold text-white dark:bg-surface dark:text-navy-900">{unread > 9 ? '9+' : unread}</span> : null}
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path
          d="M4 14v-2a8 8 0 0 1 16 0v2M4 14a2 2 0 0 1 2-2h1v6H6a2 2 0 0 1-2-2v-2Zm16 0a2 2 0 0 0-2-2h-1v6h1a2 2 0 0 0 2-2v-2Zm-3 4c0 1.7-2 2.5-5 2.5"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </Link>
  );
}
