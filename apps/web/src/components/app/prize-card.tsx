'use client';

/** The Prize Draw on the last step of Plug Track. Shows nothing unless the server sends a draw. */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, Input, cn } from '@askalert/ui';
import { clubImageUrl } from '../../lib/app/club-media';
import { money } from '../../lib/app/usage';
import { STEP, claimTickets, confirmPrize, drawPage, enterFree, lagosTime, loadPrize, nextLine, ticketLine, type PrizeCard } from '../../lib/plug/prize';
import type { SignUpSide } from '../../lib/plug/referral-code';

const card = 'rounded-[1.5rem] border border-border/60 bg-card p-5';

function Picture({ image }: { image: PrizeCard['image'] }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void clubImageUrl(image?.path).then((found) => live && setUrl(found));
    return () => {
      live = false;
    };
  }, [image?.path]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt={image?.alt ?? ''} className="aspect-video w-full rounded-2xl object-cover" /> : null;
}

const Check = ({ on, set, children }: { on: boolean; set: (on: boolean) => void; children: React.ReactNode }) => (
  <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm text-foreground">
    <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={on} onChange={(event) => set(event.target.checked)} />
    <span>{children}</span>
  </label>
);

/** What a winner sends. It stays in this form until it is sent: nothing is kept in the browser. */
export function WinnerForm({ prize, onSend }: { prize: Pick<PrizeCard, 'prize_type'>; onSend: (showName: boolean, details: Record<string, string>) => void }) {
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
              <label key={value} className="flex min-h-11 items-center gap-3 text-sm text-foreground"><input type="radio" name="way" className="size-5" checked={form.way === value} onChange={() => setForm({ ...form, way: value! })} />{label}</label>
            ))}
          </fieldset>
          {form.way === 'deliver' ? box('address', 'Address', { maxLength: 300, autoComplete: 'street-address' }) : null}
        </>
      ) : null}
      <Check on={showName} set={setShowName}>Show my first name on the public results page</Check>
      <p className="text-xs text-muted-foreground">Used only to give you this prize, and removed 30 days after.</p>
      <Button type="submit" className="min-h-11 w-full">Confirm</Button>
    </form>
  );
}

export function PrizeCardView({ prize, busy, problem, onClaim, onFree, onConfirm }: {
  prize: PrizeCard; busy: boolean; problem: string | null; onClaim: () => void; onFree: () => void; onConfirm: (showName: boolean, details: Record<string, string>) => void;
}) {
  const [agreed, setAgreed] = useState(false);
  const fresh = prize.tickets.filter((ticket) => ticket.new);
  const ask = prize.can_enter && (prize.ready && !prize.agreed || prize.free_entry);
  const w = prize.winner;
  const next = nextLine(prize.more);
  return (
    <section aria-labelledby="prize-title" className={cn(card, 'space-y-3')}>
      <h2 id="prize-title" className="text-sm font-extrabold text-foreground">Prize Draw</h2>
      <Picture image={prize.image} />
      <div>
        <p className="text-lg font-extrabold text-foreground">{prize.title}</p>
        <p className="text-sm text-muted-foreground">Worth {money(prize.value_kobo)}</p>
        {prize.description ? <p className="mt-1 text-sm text-foreground">{prize.description}</p> : null}
      </div>
      {fresh.length ? <p role="status" className="rounded-2xl border border-orange-500 p-3 text-base font-extrabold text-foreground motion-safe:animate-[plug-flip_600ms_ease-out]">New ticket: {fresh.map((ticket) => `number ${ticket.n}`).join(', ')}</p> : null}
      <p className="text-sm font-bold text-foreground">{ticketLine(prize)}</p>
      {prize.tickets.length ? <p className="text-xs text-muted-foreground">Your ticket numbers: {prize.tickets.map((ticket) => ticket.n).join(', ')}</p> : null}
      {next ? <p className="text-sm text-muted-foreground">{next}</p> : null}
      {prize.winning_ticket === null ? <p className="text-sm text-muted-foreground">{prize.open ? `Tickets close ${lagosTime(prize.closes_at)}. ` : 'Tickets are closed. '}The draw is after {lagosTime(prize.ends_at)}, Lagos time.</p>
        : <p className="text-sm font-bold text-foreground">Ticket {prize.winning_ticket} was drawn.</p>}
      {w && w.status === 'NOTIFIED' ? (
        <div className="space-y-3 rounded-2xl bg-background p-3">
          <p className="text-base font-extrabold text-foreground">Your ticket {w.ticket} was drawn</p>
          <p className="text-sm text-foreground">Confirm by {lagosTime(w.claim_by)}. After that it goes to the next ticket.</p>
          <WinnerForm prize={prize} onSend={onConfirm} />
        </div>
      ) : null}
      {w && ['VERIFIED', 'FULFILLED'].includes(w.status) ? <p role="status" className="rounded-2xl bg-background p-3 text-sm font-bold text-foreground">{w.step ? STEP[w.step] ?? 'In progress' : 'Confirmed. We will tell you when your prize is ready.'}</p> : null}
      {w && ['UNCLAIMED', 'FORFEITED'].includes(w.status) ? <p className="text-sm text-muted-foreground">This prize was passed on to the next ticket.</p> : null}
      {ask ? (
        <div className="space-y-2">
          <Check on={agreed} set={setAgreed}>I am 18 or older and have read the <Link href={drawPage(prize.id)} className="font-bold underline">terms</Link></Check>
          {prize.ready && !prize.agreed ? <Button type="button" className="min-h-11 w-full" disabled={!agreed || busy} onClick={onClaim}>Get my ticket</Button> : null}
          {prize.free_entry ? <Button type="button" variant="secondary" className="min-h-11 w-full" disabled={!agreed || busy} onClick={onFree}>Use my free entry</Button> : null}
        </div>
      ) : null}
      {problem ? <p role="alert" className="text-sm font-semibold text-danger">{problem}</p> : null}
      <Link href={drawPage(prize.id)} className="inline-flex min-h-11 items-center text-sm font-bold text-foreground underline">Terms and how the draw works</Link>
    </section>
  );
}

export function PrizeDrawCard({ mode }: { mode: SignUpSide }) {
  const [prize, setPrize] = useState<PrizeCard | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(() => loadPrize(mode).then(setPrize), [mode]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!prize) return null;
  const act = async (doing: Promise<string | null>) => {
    setBusy(true);
    const wrong = await doing;
    setProblem(wrong);
    if (!wrong) await load();
    setBusy(false);
  };
  return (
    <PrizeCardView prize={prize} busy={busy} problem={problem} onClaim={() => void act(claimTickets(prize))} onFree={() => void act(enterFree(prize))}
      onConfirm={(showName, details) => prize.winner && void act(confirmPrize(prize.winner.id, showName, details))} />
  );
}
