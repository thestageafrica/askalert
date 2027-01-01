'use client';

import { useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import type { BookingPlan } from '../../lib/app/booking-plan';
import {
  answerVisitPhoto,
  decideWithoutPhoto,
  fetchVisitPhoto,
  fetchVisitPhotoUrl,
  moveVisit,
  sendVisitPhoto,
  WAITING_LABEL,
  type VisitPhotoState,
} from '../../lib/app/visit-photo';
import { LiveFaceCapture } from '../vendor/live-face-capture';

const PRIVACY =
  'Your buyer sees this photo and first name for this booking only, so they know who is at the door. It is deleted after the job.';

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' }).format(
    new Date(iso),
  );

function Chip({ children }: { children: string }) {
  return (
    <span className="inline-block rounded-full border border-orange-500/40 bg-orange-500/10 px-3 py-1 text-xs font-bold text-foreground">
      {children}
    </span>
  );
}

const shell = 'rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm';
const heading = 'text-xs font-bold uppercase tracking-wide text-orange-text';

export function VisitPhotoCard({ plan, onChanged }: { plan: BookingPlan; onChanged: () => void }) {
  const [state, setState] = useState<VisitPhotoState | null>(null);
  const [reload, setReload] = useState(0);

  // The panel hands over a new plan on every refresh, so this follows it.
  useEffect(() => {
    const client = authClient();
    if (!client) return;
    let live = true;
    void fetchVisitPhoto(client, plan.booking_id).then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, [plan, reload]);

  const changed = () => {
    setReload((n) => n + 1);
    onChanged();
  };

  const stage = plan.current_stage;
  if (!state || !state.required || plan.terminal || (stage !== 'visit' && stage !== 'service')) return null;
  if (state.role === 'vendor') return <VendorSide plan={plan} state={state} onChanged={changed} />;
  if (state.role === 'buyer') return <BuyerSide plan={plan} state={state} onChanged={changed} />;
  return null;
}

type SideProps = { plan: BookingPlan; state: VisitPhotoState; onChanged: () => void };

function VendorSide({ plan, state, onChanged }: SideProps) {
  const [name, setName] = useState('');
  const [isOwner, setIsOwner] = useState(false);
  const [retaking, setRetaking] = useState(false);
  const check = state.check;
  const current = (state.satisfied || state.waiting) && check && check.status !== 'expired' ? check : null;
  const showForm = state.open && state.captures_left > 0 && (!current || retaking);

  return (
    <section aria-label="Visit photo" className={shell}>
      <h2 className={heading}>Visit photo</h2>
      {current ? (
        <div className="mt-2 space-y-2">
          <Chip>{state.waiting ? WAITING_LABEL[state.waiting] : 'Photo sent'}</Chip>
          {state.waiting === 'awaiting_review' || state.waiting === 'not_scanned' ? (
            <p className="text-sm text-muted-foreground">You can check in or start once the photo is approved.</p>
          ) : null}
          <p className="text-sm text-foreground">
            {current.visitor_first_name}
            {current.status === 'buyer_confirmed' ? ' — the buyer confirmed this is the person.' : ''}
          </p>
        </div>
      ) : (
        <p className="mt-2 text-sm text-foreground">
          {state.open
            ? 'Take a photo of the person who is going. You cannot check in or start the job without it.'
            : state.opens_at
              ? `You can take the visit photo from ${when(state.opens_at)}.`
              : 'Set the visit time first. The visit photo opens before it.'}
        </p>
      )}
      {current && !retaking && state.captures_left > 0 ? (
        <Button type="button" variant="ghost" className="mt-2 min-h-11" onClick={() => setRetaking(true)}>
          Someone else is going
        </Button>
      ) : null}
      {showForm ? (
        <div className="mt-3 space-y-3">
          <label className="block text-sm font-semibold text-foreground">
            First name of the person going
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              autoComplete="off"
              className="mt-1 min-h-11"
            />
          </label>
          <label className="flex min-h-11 items-center gap-3 text-sm text-foreground">
            <input type="checkbox" className="h-5 w-5" checked={isOwner} onChange={(e) => setIsOwner(e.target.checked)} />
            This is the business owner
          </label>
          <LiveFaceCapture
            done={false}
            disabled={name.trim().length < 2}
            privacyText={PRIVACY}
            onCaptured={async (file) => {
              const client = authClient();
              if (!client) return { ok: false, error: 'Sign in again to send the photo.' };
              const sent = await sendVisitPhoto(client, {
                bookingId: plan.booking_id,
                firstName: name.trim(),
                isOwner,
                file,
              });
              if (sent.ok) {
                setRetaking(false);
                onChanged();
              }
              return sent;
            }}
          />
          <p className="text-xs text-muted-foreground">
            {state.captures_left === 1 ? '1 photo left' : `${state.captures_left} photos left`} for this visit.
          </p>
        </div>
      ) : null}
      {!current && state.open && state.captures_left <= 0 ? (
        <p role="alert" className="mt-2 text-sm font-medium text-danger">
          You have used all the retakes for this visit. Contact AskAlert support.
        </p>
      ) : null}
    </section>
  );
}

function BuyerSide({ plan, state, onChanged }: SideProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<'not_person' | 'cancel' | null>(null);
  const [newTime, setNewTime] = useState('');
  const [asked, setAsked] = useState(false);
  const check = state.check;
  const checkId = check && !check.deleted && (state.satisfied || check.status === 'buyer_rejected') ? check.id : null;

  useEffect(() => {
    const client = authClient();
    setUrl(null);
    if (!client || !checkId) return;
    let live = true;
    void fetchVisitPhotoUrl(client, checkId).then((next) => {
      if (live) setUrl(next);
    });
    return () => {
      live = false;
    };
  }, [checkId]);

  const act = async (run: (client: NonNullable<ReturnType<typeof authClient>>) => Promise<{ ok: true } | { ok: false; error: string }>) => {
    const client = authClient();
    if (!client) return;
    setBusy(true);
    setError(null);
    const result = await run(client);
    setBusy(false);
    setConfirming(null);
    if (result.ok) onChanged();
    else setError(result.error);
  };

  const errorLine = error ? (
    <p role="alert" className="mt-2 text-sm font-medium text-danger">
      {error}
    </p>
  ) : null;

  if (check && checkId) {
    return (
      <section aria-label="Who is coming" className={shell}>
        <h2 className={heading}>Who is coming</h2>
        <div className="mt-2">
          <Chip>Photo received</Chip>
        </div>
        <div className="relative mx-auto mt-3 max-w-xs overflow-hidden rounded-2xl border border-border bg-card-muted">
          {url ? (
            // A short-lived private link: the image optimiser cannot fetch it.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={`${check.visitor_first_name}, who is coming for this booking`} className="w-full" />
          ) : (
            <p className="p-8 text-center text-sm text-muted-foreground">Loading the photo…</p>
          )}
          <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 bg-navy-950/70 px-2 py-1 text-center text-xs font-bold text-white">
            {state.booking_ref} · AskAlert
          </span>
        </div>
        <p className="mt-3 text-base font-bold text-foreground">{check.visitor_first_name}</p>
        <p className="text-sm text-muted-foreground">
          {state.company}
          {state.visit_at ? ` · ${when(state.visit_at)}` : ''}
        </p>
        {check.matched ? <p className="mt-1 text-sm font-semibold text-foreground">Face matches the registered owner</p> : null}
        {check.status === 'sent' || check.status === 'buyer_confirmed' ? (
          confirming === 'not_person' ? (
            <div className="mt-3 space-y-2">
              <p className="text-sm font-semibold text-foreground">
                This cancels the booking, asks for a full refund{plan.full_refund_words ? ` of ${plan.full_refund_words}` : ''} and reports the vendor. Do not let this person in.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" className="min-h-11" disabled={busy} onClick={() => void act((c) => answerVisitPhoto(c, check.id, false))}>
                  Yes, cancel and report
                </Button>
                <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => setConfirming(null)}>
                  Go back
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {check.status === 'sent' ? (
                <Button type="button" className="min-h-11" disabled={busy} onClick={() => void act((c) => answerVisitPhoto(c, check.id, true))}>
                  This is the person
                </Button>
              ) : (
                <p className="flex min-h-11 items-center text-sm font-semibold text-foreground">You confirmed this person.</p>
              )}
              <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => setConfirming('not_person')}>
                This is not the person
              </Button>
            </div>
          )
        ) : null}
        {errorLine}
      </section>
    );
  }

  return (
    <section aria-label="Who is coming" className={shell}>
      <h2 className={heading}>Who is coming</h2>
      {state.waiting ? (
        <div className="mt-2">
          <Chip>{WAITING_LABEL[state.waiting]}</Chip>
        </div>
      ) : null}
      <p className="mt-2 text-sm text-foreground">
        {state.late && state.waiting
          ? 'The photo is not ready to show yet. You can wait, move the visit, cancel with a refund, or go ahead without it.'
          : state.late
          ? 'The vendor has not sent a photo yet. You can move the visit, cancel with a refund, or go ahead without the photo.'
          : 'You will see a photo and the first name of the person coming before they arrive.'}
      </p>
      {state.late ? (
        confirming === 'cancel' ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {plan.full_refund_words ? <p className="w-full text-sm text-foreground">You get {plan.full_refund_words} back. Our team checks the refund before it is sent.</p> : null}
            <Button type="button" className="min-h-11" disabled={busy} onClick={() => void act((c) => decideWithoutPhoto(c, plan.booking_id, 'cancel'))}>
              Yes, cancel the booking
            </Button>
            <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => setConfirming(null)}>
              Go back
            </Button>
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" className="min-h-11" disabled={busy} onClick={() => void act((c) => decideWithoutPhoto(c, plan.booking_id, 'proceed'))}>
              Go ahead without it
            </Button>
            <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => setConfirming('cancel')}>
              Cancel with a refund
            </Button>
          </div>
        )
      ) : null}
      {state.late && state.visit_at ? (
        <div className="mt-3 space-y-2 border-t border-border pt-3">
          <label className="block text-sm font-semibold text-foreground">
            Move the visit to
            <Input type="datetime-local" value={newTime} onChange={(e) => setNewTime(e.target.value)} className="mt-1 min-h-11" />
          </label>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            disabled={busy || !newTime}
            onClick={() =>
              void act(async (c) => {
                const moved = await moveVisit(c, plan.booking_id, new Date(newTime).toISOString());
                if (moved.ok) setAsked(true);
                return moved;
              })
            }
          >
            Ask to move it
          </Button>
          {asked ? (
            <p role="status" className="text-sm text-foreground">
              Sent. The visit moves when the vendor accepts.
            </p>
          ) : null}
        </div>
      ) : null}
      {errorLine}
    </section>
  );
}
