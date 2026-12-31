'use client';

/** Plug Track: what the person has earned, their invite, the rewards and the friends who joined. The same page for buyers and vendors. */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, Skeleton, cn, useToast } from '@askalert/ui';
import { AppHeader } from './app-header';
import { PlugFriends } from './plug-friends';
import { PlugHero } from './plug-hero';
import { PlugInvite, useInvite, type Invite } from './plug-invite';
import { PlugRewards } from './plug-rewards';
import { BookMeCard } from './book-me-card';
import { PlugNews } from './blog-parts';
import { PrizeDrawCard } from './prize-card';
import { longDay, naira, summary, type Summary } from '../../lib/plug/summary';
import { loadTrack, markSeen, shareName, type Track } from '../../lib/plug/track';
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

/** Every step is done. Calm on purpose: no movement, and what is still to use. */
function AllDone({ sum }: { sum: Summary }) {
  return (
    <section role="status" className={cn(card, 'flex items-start gap-3 border-success/50')}>
      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-success/20 text-lg font-extrabold text-foreground">✓</span>
      <div>
        <h2 className="text-base font-extrabold text-foreground">You reached every reward</h2>
        <p className="text-sm text-muted-foreground">{sum.left > 0 ? `${naira(sum.left)} is still there for you${sum.useBy ? `. Use it by ${longDay(sum.useBy)}` : ''}.` : 'There is no credit left to use.'}</p>
      </div>
    </section>
  );
}

const quiet = 'inline-flex min-h-11 items-center px-1 font-bold underline underline-offset-2';

export function PlugTrackBody({ track, mode, invite, now, onShareName }: { track: Track; mode: SignUpSide; invite: Invite; now: number; onShareName: (on: boolean) => void }) {
  const sum = summary(track.steps, now);
  return (
    <>
      <PlugHero steps={track.steps} sum={sum} />
      {sum.allDone ? <AllDone sum={sum} /> : null}
      {track.paused ? <p role="status" className={cn(card, 'text-sm text-foreground')}>New invites are paused for now. What you have earned stays yours.</p> : null}
      {track.under_review ? <p role="status" className={cn(card, 'text-sm text-foreground')}>Your rewards are under review. We are checking a few details on your account. Nothing is lost: what you earned opens when the review ends.</p> : null}
      {track.budget_used ? <p role="status" className={cn(card, 'text-sm text-foreground')}>The reward budget is used up for now. Your friends still count, and what you have earned stays yours.</p> : null}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
        <div className="space-y-4">
          {track.paused ? null : <PlugInvite invite={invite} done={sum.allDone} />}
          {mode === 'vendor' ? <BookMeCard /> : null}
          <PlugRewards track={track} />
        </div>
        <div className="space-y-4">
          <PlugFriends track={track} onInvite={invite.state === 'ready' && !track.paused ? invite.share : null} onShareName={onShareName} />
          <PrizeDrawCard mode={mode} />
          <PlugNews mode={mode} />
        </div>
      </div>
      <footer className="px-2 text-center text-xs text-muted-foreground">
        <p className="flex flex-wrap items-center justify-center gap-x-3">
          <Link href={mode === 'vendor' ? '/vendor/credits/' : '/app/credits/'} className={quiet}>How credit works</Link>
          <Link href="/terms/" className={quiet}>Terms</Link>
        </p>
        <p>Credit is not cash and expires on the date shown</p>
      </footer>
    </>
  );
}

function PlugSkeleton() {
  return (
    <div role="status" aria-label="Loading Plug Track" className="space-y-4">
      <Skeleton className="h-52 w-full" />
      <Skeleton className="h-64 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

export function PlugTrackView({ mode }: { mode: SignUpSide }) {
  const { toast } = useToast();
  const [state, setState] = useState<{ kind: 'loading' | 'off' | 'error' | 'offline' } | { kind: 'ready'; track: Track; now: number }>({ kind: 'loading' });
  const [reveal, setReveal] = useState<string[]>([]);
  const track = state.kind === 'ready' ? state.track : null;
  const invite = useInvite(mode, track && !track.paused ? track.share_text : null);

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    const next = await loadTrack(mode);
    if (!next) return setState({ kind: navigator.onLine ? 'error' : 'offline' });
    if (!next.on) return setState({ kind: 'off' });
    setState({ kind: 'ready', track: next, now: Date.now() });
    const fresh = next.steps.flatMap((step) => step.rewards.filter((reward) => reward.new).map((reward) => reward.text));
    setReveal(fresh);
    if (fresh.length) void markSeen(mode);
  }, [mode]);
  useEffect(() => {
    void load();
  }, [load]);
  const endReveal = useCallback(() => setReveal([]), []);

  const changeName = async (on: boolean, undo = true) => {
    const show = (value: boolean) => setState((was) => (was.kind === 'ready' ? { ...was, track: { ...was.track, share_name: value } } : was));
    show(on);
    if (!(await shareName(on))) {
      show(!on);
      return toast({ title: 'We could not save that. Try again.', tone: 'warning' });
    }
    toast({ title: on ? 'Your first name shows now' : 'Your first name is hidden now', tone: 'success', ...(undo ? { durationMs: 6000, action: { label: 'Undo', onClick: () => void changeName(!on, false) } } : {}) });
  };

  if (state.kind === 'loading' || state.kind === 'ready') {
    return (
      <div className="mx-auto max-w-5xl space-y-4 pb-8 pt-4">
        {state.kind === 'loading' ? <PlugSkeleton /> : null}
        {reveal.length ? <RewardReveal rewards={reveal} onDone={endReveal} /> : null}
        {state.kind === 'ready' ? <PlugTrackBody track={state.track} mode={mode} invite={invite} now={state.now} onShareName={(on) => void changeName(on)} /> : null}
      </div>
    );
  }
  return (
    <div>
      <AppHeader title="Plug Track" />
      <div className="mx-auto max-w-5xl space-y-4 pb-8 pt-2">
        {/* Shown here too, so that a person whose ticket was drawn can claim while invites are off. */}
        {state.kind === 'off' ? <><p role="status" className={cn(card, 'text-sm text-muted-foreground')}>Plug Track is not open right now.</p><PrizeDrawCard mode={mode} /></> : (
          <div role="status" className={cn(card, 'space-y-3')}>
            <p className="text-sm text-foreground">{state.kind === 'offline' ? 'You are offline. Connect to see your track.' : 'We could not load your track.'}</p>
            <Button className="min-h-11" onClick={() => void load()}>Try again</Button>
          </div>
        )}
      </div>
    </div>
  );
}
