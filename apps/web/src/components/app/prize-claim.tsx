'use client';

/** How a person whose ticket was drawn sends their details, and what happens after. */
import { useState } from 'react';
import { Button, Input, Sheet, cn } from '@askalert/ui';
import { STEP, confirmPrize, lagosTime, type PrizeCard } from '../../lib/plug/prize';

type Winner = NonNullable<PrizeCard['winner']>;

export const Check = ({ on, set, children }: { on: boolean; set: (on: boolean) => void; children: React.ReactNode }) => (
  <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm text-foreground">
    <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-orange-500" checked={on} onChange={(event) => set(event.target.checked)} />
    <span>{children}</span>
  </label>
);

/** What a winner sends. It stays in this form until it is sent: nothing is kept in the browser. */
export function WinnerForm({ prize, busy, onSend }: { prize: Pick<PrizeCard, 'prize_type'>; busy: boolean; onSend: (showName: boolean, details: Record<string, string>) => void }) {
  const [form, setForm] = useState<Record<string, string>>({ way: 'deliver' });
  const [showName, setShowName] = useState(false);
  const box = (key: string, label: string, more: { inputMode?: 'numeric' | 'tel'; maxLength?: number; autoComplete?: string } = {}) =>
    <Input label={label} value={form[key] ?? ''} maxLength={more.maxLength ?? 100} inputMode={more.inputMode} autoComplete={more.autoComplete ?? 'off'} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />;
  return (
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); onSend(showName, form); }}>
      {box('name', prize.prize_type === 'CASH' ? 'Name on the bank account' : 'Your full name', { autoComplete: 'name' })}
      {prize.prize_type === 'CASH' ? <>{box('bank', 'Bank')}{box('account', 'Account number', { inputMode: 'numeric', maxLength: 10 })}</> : null}
      {prize.prize_type === 'PHYSICAL' ? (
        <>
          {box('phone', 'Phone number for the delivery', { inputMode: 'tel', maxLength: 16, autoComplete: 'tel' })}
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium text-foreground">How do you want it?</legend>
            {[['deliver', 'Bring it to me'], ['pickup', 'I will pick it up in Lekki']].map(([value, label]) => (
              <label key={value} className="flex min-h-11 items-center gap-3 text-sm text-foreground"><input type="radio" name="way" className="size-5 accent-orange-500" checked={form.way === value} onChange={() => setForm({ ...form, way: value! })} />{label}</label>
            ))}
          </fieldset>
          {form.way === 'deliver' ? box('address', 'Address', { maxLength: 300, autoComplete: 'street-address' }) : null}
        </>
      ) : null}
      <Check on={showName} set={setShowName}>Show my first name on the public results page</Check>
      <p className="text-xs text-muted-foreground">Your details are private. They are used only to give you this prize, and removed 30 days after.</p>
      <Button type="submit" className="min-h-11 w-full" loading={busy} loadingText="Sending…">Send my details</Button>
    </form>
  );
}

/** The form, then the confirmation. The details go through the one existing path: our server locks them before they are stored. */
export function ClaimSheet({ prize, winner, open, onClose }: { prize: PrizeCard; winner: Winner; open: boolean; onClose: (sent: boolean) => void }) {
  const [state, setState] = useState<'form' | 'sending' | 'sent'>('form');
  const [problem, setProblem] = useState<string | null>(null);
  const send = async (showName: boolean, details: Record<string, string>) => {
    setState('sending');
    const wrong = await confirmPrize(winner.id, showName, details);
    setProblem(wrong);
    setState(wrong ? 'form' : 'sent');
  };
  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next && state !== 'sending') onClose(state === 'sent'); }} title={state === 'sent' ? 'Your details are in' : 'Claim your prize'}>
      {state === 'sent' ? (
        <div role="status" className="space-y-4 text-sm text-foreground">
          <p>Thank you. We have what we need for “{prize.title}”. We will tell you here when your prize is ready.</p>
          <Button className="min-h-11 w-full" onClick={() => onClose(true)}>Done</Button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Step 1 of 2. Send your details by {lagosTime(winner.claim_by)}, Lagos time.</p>
          <WinnerForm prize={prize} busy={state === 'sending'} onSend={(showName, details) => void send(showName, details)} />
          {problem ? <p role="alert" className="text-sm font-semibold text-notice-danger-text">{problem}</p> : null}
        </div>
      )}
    </Sheet>
  );
}

const Trophy = () => (
  <span className="mx-auto flex size-14 items-center justify-center rounded-full bg-orange-500 text-navy-900">
    <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 14v3M8.5 20h7M10 17h4v3h-4z" /></svg>
  </span>
);

export const claimIsOver = (winner: Winner, now: number): boolean => winner.status === 'UNCLAIMED' || winner.status === 'NOTIFIED' && Date.parse(winner.claim_by) <= now;

/** At the top of the page for the person whose ticket was drawn, and for nobody else. */
export function WinCard({ prize, winner, now, onClaim }: { prize: PrizeCard; winner: Winner; now: number; onClaim: () => void }) {
  if (claimIsOver(winner, now) || winner.status === 'FORFEITED') {
    return (
      <section aria-labelledby="win-title" className="rounded-[1.5rem] border border-border bg-card p-5">
        <h2 id="win-title" className="text-base font-extrabold text-foreground">{winner.status === 'FORFEITED' ? 'This prize was passed on' : 'The time to claim is over'}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {winner.status === 'FORFEITED' ? `Ticket ${winner.ticket} was drawn, but the prize went to the next ticket.` : `Ticket ${winner.ticket} was drawn, and the last day to claim was ${lagosTime(winner.claim_by)}. The prize goes to the next ticket.`}
        </p>
      </section>
    );
  }
  const waiting = winner.status === 'NOTIFIED';
  const given = winner.status === 'FULFILLED';
  const steps = [['Your details are in', true], [winner.step ? STEP[winner.step] ?? 'In progress' : 'We are getting your prize ready', given || Boolean(winner.step)], ['Prize given', given]] as const;
  return (
    <section aria-labelledby="win-title" className="space-y-3 rounded-[1.5rem] border border-orange-500 bg-orange-500/10 p-5 text-center">
      <Trophy />
      <h2 id="win-title" className="text-2xl font-extrabold text-foreground">You won</h2>
      <p className="text-sm text-foreground">Ticket {winner.ticket} was drawn for “{prize.title}”.{waiting ? ` Claim it by ${lagosTime(winner.claim_by)}, Lagos time. After that it goes to the next ticket.` : ''}</p>
      {waiting ? (
        <>
          <Button className="min-h-12 w-full" onClick={onClaim}>Claim my prize</Button>
          <p className="text-xs text-muted-foreground">Your details are private and used only to give you this prize.</p>
        </>
      ) : (
        <ol aria-label="Your prize" className="space-y-2 text-left">
          {steps.map(([text, done]) => (
            <li key={text} className="flex items-center gap-3 text-sm text-foreground">
              <span aria-hidden className={cn('flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-extrabold', done ? 'bg-orange-500 text-navy-900' : 'border border-muted-foreground')}>{done ? '✓' : ''}</span>
              <span className={done ? 'font-bold' : ''}>{text}<span className="sr-only">{done ? ', done' : ', not yet'}</span></span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
