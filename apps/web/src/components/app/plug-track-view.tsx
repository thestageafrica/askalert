'use client';

/** Plug Track: the steps, the invite code and the friends who joined. */
import { useCallback, useEffect, useState } from 'react';
import { Button, Skeleton, cn } from '@askalert/ui';
import { AppHeader } from './app-header';
import { PlugBar } from './plug-parts';
import { PlugInvite } from './plug-invite';
import { BookMeCard } from './book-me-card';
import { PrizeDrawCard } from './prize-card';
import { nudgeMessage, waShare } from '../../lib/plug/my-code';
import { FRIEND_STATUS, loadTrack, markSeen, requirement, rewardStatus, shareName, type Track, type TrackFriend, type TrackStep } from '../../lib/plug/track';
import type { SignUpSide } from '../../lib/plug/referral-code';

const card = 'rounded-[1.5rem] border border-border/60 bg-card p-5';
const REVEAL_MS = 1800;

/** Lands on rewards that are already on the track, so there is nothing to guess. Tapping anywhere ends it. */
export function RewardReveal({ rewards, onDone }: { rewards: string[]; onDone: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onDone, REVEAL_MS);
    return () => window.clearTimeout(timer);
  }, [onDone]);
  return (
    <button type="button" onClick={onDone} className={cn(card, 'block min-h-11 w-full border-orange-500 text-left motion-safe:animate-[plug-flip_600ms_ease-out] motion-reduce:animate-[plug-fade_300ms_ease-out]')}>
      <span role="status" className="block text-lg font-extrabold text-foreground">You earned: {rewards.join(' and ')}</span>
      <span className="text-xs text-muted-foreground">Tap to close</span>
    </button>
  );
}

function Step({ step, next }: { step: TrackStep; next: boolean }) {
  return (
    <li className={cn(card, 'space-y-3', next && 'border-orange-500')} aria-current={next ? 'step' : undefined}>
      <div className="flex items-start gap-3">
        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-extrabold', step.status === 'locked' ? 'border border-border text-muted-foreground' : 'bg-orange-500 text-navy-900')}>
          <span className="sr-only">Step </span>{step.step}
        </span>
        <p className="min-w-0 pt-1 text-sm font-bold text-foreground">{requirement(step)}</p>
      </div>
      {next ? <PlugBar step={step} /> : null}
      {step.rewards.length ? (
        <ul className="space-y-2">
          {step.rewards.map((reward) => (
            <li key={reward.text} className="rounded-2xl bg-background p-3">
              <p className="text-sm font-extrabold text-foreground">{reward.text}</p>
              <p className="text-xs text-muted-foreground">{rewardStatus(reward, step)}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function Friend({ friend }: { friend: TrackFriend }) {
  return (
    <li className="flex min-h-11 items-center justify-between gap-3 rounded-2xl bg-background p-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-bold text-foreground">{friend.name ?? `Friend ${friend.n}`}</p>
        <p className="text-xs text-muted-foreground">{FRIEND_STATUS[friend.status]}</p>
      </div>
      {/* Opens the person's own WhatsApp: they choose the friend. AskAlert sends nothing. */}
      {friend.status === 'JOINED' ? <Button variant="secondary" className="min-h-11" href={waShare(nudgeMessage)} target="_blank" rel="noopener noreferrer">Nudge</Button> : null}
    </li>
  );
}

export function PlugTrackBody({ track, mode, onShareName }: { track: Track; mode: SignUpSide; onShareName: (on: boolean) => void }) {
  return (
    <>
      {track.paused ? <p role="status" className={cn(card, 'text-sm text-foreground')}>New invites are paused for now. What you have earned stays yours.</p> : null}
      {track.budget_used ? <p role="status" className={cn(card, 'text-sm text-foreground')}>The reward budget is used up for now. Your friends still count, and what you have earned stays yours.</p> : null}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
        <div className="space-y-4">
          <ol aria-label="Plug Track steps" className="space-y-3">
            {track.steps.map((step) => <Step key={step.step} step={step} next={step.step === track.next} />)}
          </ol>
          <PrizeDrawCard mode={mode} />
        </div>
        <div className="space-y-4">
          {track.paused ? null : <PlugInvite mode={mode} />}
          {mode === 'vendor' ? <BookMeCard /> : null}
          <section aria-labelledby="plug-friends" className={cn(card, 'space-y-3')}>
            <h2 id="plug-friends" className="text-sm font-extrabold text-foreground">Your friends</h2>
            {track.friends.length ? (
              <ul className="space-y-2">{track.friends.map((friend) => <Friend key={friend.n} friend={friend} />)}</ul>
            ) : (
              <p className="text-sm text-muted-foreground">No friends yet. Share your code, and each friend who joins shows here.</p>
            )}
          </section>
          <label className={cn(card, 'flex min-h-11 cursor-pointer items-start gap-3')}>
            <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={track.share_name} onChange={(event) => onShareName(event.target.checked)} />
            <span>
              <span className="block text-sm font-bold text-foreground">Let people who invited me see my first name</span>
              <span className="block text-xs text-muted-foreground">Off means they see “Friend 1”. Your number is never shown.</span>
            </span>
          </label>
        </div>
      </div>
    </>
  );
}

export function PlugTrackView({ mode }: { mode: SignUpSide }) {
  const [state, setState] = useState<{ kind: 'loading' | 'off' | 'error' | 'offline' } | { kind: 'ready'; track: Track }>({ kind: 'loading' });
  const [reveal, setReveal] = useState<string[]>([]);

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    const track = await loadTrack(mode);
    if (!track) return setState({ kind: navigator.onLine ? 'error' : 'offline' });
    if (!track.on) return setState({ kind: 'off' });
    setState({ kind: 'ready', track });
    const fresh = track.steps.flatMap((step) => step.rewards.filter((reward) => reward.new).map((reward) => reward.text));
    setReveal(fresh);
    if (fresh.length) void markSeen(mode);
  }, [mode]);
  useEffect(() => {
    void load();
  }, [load]);
  const endReveal = useCallback(() => setReveal([]), []);

  const changeName = async (on: boolean) => {
    if (state.kind !== 'ready') return;
    const { track } = state;
    setState({ kind: 'ready', track: { ...track, share_name: on } });
    if (!(await shareName(on))) setState({ kind: 'ready', track: { ...track, share_name: !on } });
  };

  return (
    <div>
      <AppHeader title="Plug Track" />
      <div className="mx-auto max-w-5xl space-y-4 pb-8 pt-2">
        {state.kind === 'loading' ? <div role="status" aria-label="Loading Plug Track" className="space-y-3"><Skeleton className="h-28 w-full" /><Skeleton className="h-28 w-full" /><Skeleton className="h-28 w-full" /></div> : null}
        {/* Shown here too, so that a person whose ticket was drawn can confirm while invites are off. */}
        {state.kind === 'off' ? <><p role="status" className={cn(card, 'text-sm text-muted-foreground')}>Plug Track is not open right now.</p><PrizeDrawCard mode={mode} /></> : null}
        {state.kind === 'error' || state.kind === 'offline' ? (
          <div role="status" className={cn(card, 'space-y-3')}>
            <p className="text-sm text-foreground">{state.kind === 'offline' ? 'You are offline. Connect to see your track.' : 'We could not load your track.'}</p>
            <Button className="min-h-11" onClick={() => void load()}>Try again</Button>
          </div>
        ) : null}
        {reveal.length ? <RewardReveal rewards={reveal} onDone={endReveal} /> : null}
        {state.kind === 'ready' ? <PlugTrackBody track={state.track} mode={mode} onShareName={(on) => void changeName(on)} /> : null}
      </div>
    </div>
  );
}
