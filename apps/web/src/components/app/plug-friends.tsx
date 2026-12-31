'use client';

import { Button, cn } from '@askalert/ui';
import { nudgeMessage, waShare } from '../../lib/plug/my-code';
import { friendPill, initials, shortDay, type Pill } from '../../lib/plug/summary';
import type { Track, TrackFriend } from '../../lib/plug/track';

const TONE: Record<Pill['tone'], string> = {
  wait: 'bg-warning/20 text-navy-900 dark:text-surface',
  good: 'bg-success/20 text-navy-900 dark:text-surface',
  off: 'bg-card-muted text-foreground',
};

function Friend({ friend }: { friend: TrackFriend }) {
  const pill = friendPill(friend);
  return (
    <li className="flex items-center gap-3 py-2">
      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-orange-500/15 text-sm font-extrabold text-orange-text">{initials(friend)}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-foreground">{friend.name ?? `Friend ${friend.n}`}</p>
        <p className="text-xs text-muted-foreground">Joined {shortDay(friend.joined_at)}</p>
        {pill.why ? <p className="text-xs text-muted-foreground">{pill.why}</p> : null}
        {/* Opens the person's own WhatsApp: they choose the friend. AskAlert sends nothing. */}
        {friend.status === 'JOINED' ? <a href={waShare(nudgeMessage)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-xs font-bold text-orange-text underline underline-offset-2">Remind them</a> : null}
      </div>
      <span className={cn('max-w-[9rem] shrink-0 rounded-full px-2.5 py-1 text-center text-xs font-bold', TONE[pill.tone])}>{pill.text}</span>
    </li>
  );
}

export function PlugFriends({ track, onInvite, onShareName }: { track: Track; onInvite: (() => void) | null; onShareName: (on: boolean) => void }) {
  // Numbered from the first friend, newest first, so the first row has the count.
  const count = track.friends[0]?.n ?? 0;
  const on = track.share_name;
  return (
    <section aria-labelledby="plug-friends" className="rounded-[1.5rem] border border-border/60 bg-card p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="plug-friends" className="text-base font-extrabold text-foreground">Your friends</h2>
        {count ? <span className="text-sm text-muted-foreground">{count} invited</span> : null}
      </div>
      {count ? <ul className="mt-1 divide-y divide-border/60">{track.friends.map((friend) => <Friend key={friend.n} friend={friend} />)}</ul> : (
        <div className="space-y-2 py-4 text-center">
          <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-orange-500/15 text-orange-text">
            <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.4a6.5 6.5 0 0 1 3.5 5.6" /></svg>
          </span>
          <p className="text-sm font-bold text-foreground">No friends yet</p>
          <p className="text-sm text-muted-foreground">Share your code. Each friend who joins shows here.</p>
          {onInvite ? <Button variant="secondary" className="min-h-11" onClick={onInvite}>Invite friends</Button> : null}
        </div>
      )}
      <div className="mt-2 border-t border-border/60 pt-3">
        <button type="button" role="switch" aria-checked={on} aria-describedby="plug-name-note" onClick={() => onShareName(!on)} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
          <span className="text-sm font-bold text-foreground">Show my first name</span>
          <span aria-hidden className={cn('relative h-7 w-12 shrink-0 rounded-full border motion-safe:transition', on ? 'border-orange-500 bg-orange-500' : 'border-muted-foreground/60 bg-border')}>
            <span className={cn('absolute top-px size-6 rounded-full bg-surface shadow motion-safe:transition-[left]', on ? 'left-[1.3rem]' : 'left-px')} />
          </span>
        </button>
        <p id="plug-name-note" className="text-xs text-muted-foreground">For the people who invited you. Off: they see “Friend”. Your number is never shown.</p>
      </div>
    </section>
  );
}
