'use client';

import { useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { visitWhen } from '@askalert/core';
import type { ActionInput, BookingAction, BookingPlan } from '../../lib/app/booking-plan';

const CHECK_IN: BookingAction = { key: 'vendor_arrive' };

/** The vendor's check-in box: shown for every inspection visit that is set, from the moment it is set. */
export function showsCheckIn(plan: BookingPlan): boolean {
  return (
    plan.caller_role === 'vendor' &&
    plan.current_stage === 'visit' &&
    Boolean(plan.visit_scheduled_at) &&
    plan.skip_status !== 'completed' &&
    !plan.noshow_outcome
  );
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Lagos' });
}

/**
 * Check-in. The code box is always on the screen; before the window opens it is switched off and says
 * when it opens. A check-in without the code can be completed later by adding the code.
 */
export function VendorCheckInCard({
  plan,
  busy,
  error,
  onRun,
}: {
  plan: BookingPlan;
  busy: boolean;
  error: string | null;
  onRun: (action: BookingAction, input: ActionInput) => void;
}) {
  const [code, setCode] = useState('');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const visitAt = plan.visit_scheduled_at ? new Date(plan.visit_scheduled_at).getTime() : 0;
  const opensMinutes = plan.checkin_opens_minutes ?? 120;
  const opensAt = visitAt - opensMinutes * 60_000;
  const open = now >= opensAt;
  const late = now > visitAt + (plan.checkin_grace_minutes ?? 20) * 60_000;
  const arrived = Boolean(plan.arrived_at);
  const confirmed = arrived && plan.arrival_proof === 'code';
  const codeReady = /^[0-9]{4}$/.test(code);

  return (
    <section aria-label="Check in" className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <h2 className="text-xs font-bold uppercase tracking-wide text-orange-text">Check in</h2>

      {confirmed ? (
        <p className="mt-2 text-sm font-semibold text-foreground">
          You checked in at {clock(plan.arrived_at as string)} and the buyer&apos;s code matched.
        </p>
      ) : (
        <>
          <p className="mt-2 text-sm text-foreground">
            {!open
              ? `The check-in box is switched off until ${opensMinutes >= 60 ? `${Math.round(opensMinutes / 60)} hour${Math.round(opensMinutes / 60) === 1 ? '' : 's'}` : `${opensMinutes} minutes`} before the visit. It opens at ${clock(new Date(opensAt).toISOString())} (${visitWhen(new Date(opensAt).toISOString())}). You will enter the buyer's 4-digit code here.`
              : arrived
                ? `You checked in at ${clock(plan.arrived_at as string)} without the code. Ask the buyer for their 4-digit code and add it so both sides are confirmed.`
                : late
                  ? 'You are late. Check in now, or message the buyer so they know when you will arrive.'
                  : 'Ask the buyer for their 4-digit arrival code when you arrive, and enter it here.'}
          </p>
          <div className="mt-3 space-y-2">
            <Input
              label="Buyer's arrival code"
              inputMode="numeric"
              maxLength={4}
              value={code}
              disabled={!open || busy}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
            />
            <Button
              type="button"
              className="min-h-11 w-full"
              disabled={!open || busy || !codeReady}
              loading={busy}
              onClick={() => onRun(CHECK_IN, { code })}
            >
              {arrived ? 'Add the code' : 'Check in with the code'}
            </Button>
            {!arrived ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11 w-full"
                  disabled={!open || busy}
                  onClick={() => onRun(CHECK_IN, {})}
                >
                  Check in without the code
                </Button>
                <p className="text-xs text-muted-foreground">
                  Use this if the buyer is not there yet. You can add the code later. Nothing is cancelled automatically.
                </p>
              </>
            ) : null}
          </div>
        </>
      )}
      {error ? (
        <p role="alert" className="mt-2 text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
