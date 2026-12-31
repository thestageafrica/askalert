'use client';

/** The Prize Draw on Plug Track: one short card that opens the draw's own page. Shows nothing unless the server sends a draw. */
import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { claimIsOver } from './prize-claim';
import { lagosTime, loadPrize, phaseOf, prizeHome, ticketLine, type PrizeCard } from '../../lib/plug/prize';
import type { SignUpSide } from '../../lib/plug/referral-code';

export function PrizeCardView({ prize, mode, now }: { prize: PrizeCard; mode: SignUpSide; now: number }) {
  const w = prize.winner;
  const claim = w?.status === 'NOTIFIED' && !claimIsOver(w, now) ? w : null;
  const fresh = prize.tickets.filter((ticket) => ticket.new);
  const drawn = phaseOf(prize) === 'Drawn';
  return (
    <section aria-labelledby="prize-title" className={`space-y-3 rounded-[1.5rem] border bg-card p-5 ${claim ? 'border-orange-500' : 'border-border/60'}`}>
      <div>
        <h2 id="prize-title" className="text-base font-extrabold text-foreground">Prize Draw</h2>
        <p className="text-sm text-foreground">{prize.title}</p>
      </div>
      {fresh.length ? <p role="status" className="text-sm font-extrabold text-foreground">New ticket: {fresh.map((ticket) => `number ${ticket.n}`).join(', ')}</p> : null}
      <p className="text-sm text-muted-foreground">
        {claim ? `Your ticket ${claim.ticket} was drawn. Claim your prize by ${lagosTime(claim.claim_by)}.` : `${ticketLine(prize.tickets.length, drawn ? 'had' : 'have')}. ${drawn ? 'The draw is done.' : `The draw is after ${lagosTime(prize.ends_at)}, Lagos time.`}`}
      </p>
      <Button href={prizeHome(mode)} variant={claim ? 'primary' : 'secondary'} className="min-h-11 w-full">{claim ? 'Claim my prize' : 'Open the Prize Draw'}</Button>
    </section>
  );
}

export function PrizeDrawCard({ mode }: { mode: SignUpSide }) {
  const [state, setState] = useState<{ prize: PrizeCard; now: number } | null>(null);
  useEffect(() => {
    let live = true;
    void loadPrize(mode).then((prize) => live && setState(prize && { prize, now: Date.now() }));
    return () => {
      live = false;
    };
  }, [mode]);
  return state ? <PrizeCardView prize={state.prize} mode={mode} now={state.now} /> : null;
}
