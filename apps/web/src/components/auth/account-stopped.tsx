'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { loadAccountState, pauseDay, sendAppeal, type AccountState, type AppealStatus } from '../../lib/auth/account-state';
import { PhotoPicker, type PickedPhoto } from '../request-flow/photo-picker';
import { LockGlyph } from './security-icons';

const quiet = 'inline-flex min-h-11 items-center justify-center px-2 text-sm font-semibold text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

/** What happened to an appeal, in one box. */
export function AppealResult({ appeal }: { appeal: NonNullable<AppealStatus> }) {
  const open = appeal.status === 'open';
  return (
    <div role="status" className="rounded-2xl border border-border bg-card-muted p-4 text-left">
      <p className="text-sm font-extrabold text-foreground">{open ? 'We have your appeal' : appeal.status === 'overturned' ? 'We changed our decision' : 'We looked at your appeal'}</p>
      <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {open ? `Sent ${pauseDay(appeal.sent_at)}. A person will read it. We will tell you the result here and by email.` : appeal.answer || 'This appeal is closed.'}
      </p>
    </div>
  );
}

export function AppealForm({ caseId, longest, photosMax, onSent }: { caseId: string; longest: number; photosMax: number; onSent: () => void }) {
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setProblem(null);
    const said = await sendAppeal(caseId, text.trim(), photos);
    setBusy(false);
    if (said) setProblem(said);
    else onSent();
  };
  return (
    <form className="space-y-3 text-left" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <label className="block">
        <span className="sr-only">Your appeal</span>
        <textarea value={text} maxLength={longest} rows={5} onChange={(event) => setText(event.target.value)} placeholder="Tell us what happened and why we should review this"
          className="w-full rounded-2xl border border-border bg-card p-3 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500" />
        <span className="mt-1 block text-right text-xs text-muted-foreground">{text.length} of {longest.toLocaleString('en-NG')}</span>
      </label>
      {photosMax > 0 ? <PhotoPicker photos={photos} max={photosMax} onChange={setPhotos} /> : null}
      {problem ? <p role="alert" className="text-sm font-semibold text-danger">{problem}</p> : null}
      <Button type="submit" className="w-full" disabled={busy || text.trim().length < 10}>{busy ? 'Sending…' : 'Send appeal'}</Button>
    </form>
  );
}

/** The only screen a suspended or closed account opens. `state` is given in tests. */
export function AccountStoppedView({ state, onSent, onSignOut }: { state: AccountState; onSent: () => void; onSignOut: () => void }) {
  const banned = state.state === 'banned';
  return (
    <>
      <span className="mx-auto flex size-16 items-center justify-center rounded-full bg-warning/15 text-warning" aria-hidden><LockGlyph className="size-8" /></span>
      <h1 className="text-center text-2xl font-extrabold tracking-tight text-foreground">{banned ? 'Your account is closed' : 'Your account is suspended'}</h1>
      <div className="space-y-1 text-center text-sm text-foreground">
        <p>Reason: {state.reason}</p>
        {state.since ? <p className="text-muted-foreground">From {pauseDay(state.since)}</p> : null}
        <p className="font-semibold">{state.until ? `Until ${pauseDay(state.until)}` : banned ? 'There is no end date.' : 'Until our team has finished checking.'}</p>
      </div>
      <p className="text-center text-sm text-muted-foreground">You cannot use AskAlert for now. Open bookings and refunds are looked after by our team, and nothing you are owed is lost.</p>
      {state.appeal ? <AppealResult appeal={state.appeal} /> : state.case_id ? <AppealForm caseId={state.case_id} longest={state.appeal_text} photosMax={state.appeal_photos} onSent={onSent} /> : null}
      <p className="text-center text-sm text-muted-foreground">
        {state.appeal ? null : 'We will tell you the result here and by email. '}
        <button type="button" className={quiet} onClick={onSignOut}>Log out</button>
      </p>
    </>
  );
}

export function AccountStopped({ onSignOut }: { onSignOut: () => void }) {
  const [state, setState] = useState<AccountState | null | undefined>(undefined);
  const load = useCallback(() => loadAccountState().then(setState), []);
  useEffect(() => { void load(); }, [load]);
  // It ended while this page was open.
  useEffect(() => { if (state?.state === 'active') window.location.reload(); }, [state]);
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-card px-4 py-8">
      <div className="flex w-full max-w-[27.5rem] flex-col gap-4">
        {state === undefined || state?.state === 'active' ? <p className="text-center text-sm text-muted-foreground">Checking your account…</p>
          : state === null ? (
            <>
              <p role="alert" className="text-center text-sm text-foreground">Your account is paused. The details did not load.</p>
              <Button onClick={() => void load()}>Try again</Button>
              <button type="button" className={quiet} onClick={onSignOut}>Log out</button>
            </>
          ) : <AccountStoppedView state={state} onSent={() => void load()} onSignOut={onSignOut} />}
      </div>
    </main>
  );
}
