'use client';

import { useEffect, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { MILESTONES, STAGES, clubCall, clubDay, countdownText, itemHref, type ClubDeadline, type ClubItem, type ClubProgress, type ClubSaving, type ClubSide, type ClubStep } from '../../lib/app/club';
import { money } from '../../lib/app/usage';

export const panel = 'rounded-3xl border border-border/60 bg-card p-5 shadow-sm';

/** Units against the target. Every figure comes from the server. */
export function ProgressBar({ progress, unit }: { progress: ClubProgress; unit: string }) {
  const words = `${progress.units} of ${progress.target} ${unit}${progress.target === 1 ? '' : 's'} ${progress.paid ? 'ordered' : 'wanted so far'}`;
  return (
    <div>
      <div className="h-2.5 overflow-hidden rounded-full bg-border/60" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent} aria-valuetext={words} aria-label="How full this shipment is">
        <div className="h-full rounded-full bg-gradient-to-r from-orange-500 to-orange-400 motion-safe:transition-[width] motion-safe:duration-700" style={{ width: `${progress.percent}%` }} />
      </div>
      <p className="mt-1.5 flex justify-between gap-2 text-xs text-muted-foreground"><span>{words}</span><span className="font-bold text-foreground">{progress.percent}%</span></p>
    </div>
  );
}

/** Counts down from the seconds the server gave, so a wrong clock on the phone does not matter. */
export function Countdown({ deadline, className }: { deadline: ClubDeadline; className?: string }) {
  const [left, setLeft] = useState(deadline.seconds_left);
  useEffect(() => {
    const start = performance.now();
    setLeft(deadline.seconds_left);
    const timer = setInterval(() => setLeft(Math.max(0, deadline.seconds_left - (performance.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [deadline.seconds_left, deadline.at]);
  const what = deadline.for === 'payment' ? 'Payment' : 'Interest';
  const words = countdownText(left);
  return <p role="timer" className={cn('text-sm font-semibold text-foreground', className)}>{words ? `${what} closes in ${words}` : `${what} has closed`}</p>;
}

export function StageChip({ stage }: { stage: string }) {
  const open = stage === 'open';
  return <span className={cn('inline-flex rounded-full px-3 py-1 text-xs font-bold', open ? 'bg-orange-500 text-navy-900' : 'bg-navy-900 text-surface dark:bg-navy-700')}>{STAGES[stage] ?? stage}</span>;
}

/** Shown only while the server sends it: the switch is on and the evidence is recent. */
export function SavingNote({ saving }: { saving: ClubSaving }) {
  return <p className="text-xs text-muted-foreground"><span className="font-bold text-foreground">{money(saving.saving_minor)} less</span> than {saving.compared_with}, checked on {clubDay(saving.checked_on)}</p>;
}

export function CostLines({ price, unit }: { price: NonNullable<ClubItem['price']>; unit: string }) {
  const lines: [string, number][] = [
    ['Goods and AskAlert’s service', price.unit_minor], ['Share of shipping', price.shipping_minor], ['Duties', price.duties_minor],
    ['Handling in Lagos', price.handling_minor], ['VAT on AskAlert’s fee only', price.vat_minor],
  ];
  return (
    <section className={panel} aria-labelledby="club-cost">
      <h2 id="club-cost" className="text-base font-extrabold text-foreground">What one {unit} costs</h2>
      <dl className="mt-3 divide-y divide-border/50 text-sm">
        {lines.filter(([, minor]) => minor > 0).map(([label, minor]) => (
          <div key={label} className="flex justify-between gap-4 py-2"><dt className="text-muted-foreground">{label}</dt><dd className="font-semibold tabular-nums text-foreground">{money(minor)}</dd></div>
        ))}
        <div className="flex justify-between gap-4 pt-3"><dt className="font-extrabold text-foreground">Total</dt><dd className="font-extrabold tabular-nums text-foreground">{money(price.total_minor)}</dd></div>
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">Worked out at {money(price.dollar_rate_minor)} to the dollar on {clubDay(price.rate_date)}. A processing fee is added when you pay.</p>
    </section>
  );
}

export function Timeline({ steps }: { steps: readonly ClubStep[] }) {
  return (
    <ol className="space-y-0">
      {steps.map((s, i) => (
        <li key={s.step} className="flex gap-3" aria-current={s.state === 'next' ? 'step' : undefined}>
          <span className="flex flex-col items-center" aria-hidden>
            <span className={cn('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-2 text-[10px] font-extrabold', s.state === 'done' ? 'border-orange-500 bg-orange-500 text-navy-900' : s.state === 'next' ? 'border-orange-500 bg-card' : 'border-border bg-card')}>{s.state === 'done' ? '✓' : ''}</span>
            {i < steps.length - 1 ? <span className={cn('w-0.5 flex-1', s.state === 'done' ? 'bg-orange-500' : 'bg-border')} /> : null}
          </span>
          <div className="pb-4">
            <p className={cn('text-sm font-semibold', s.state === 'later' ? 'text-muted-foreground' : 'text-foreground')}>{MILESTONES[s.step] ?? s.step}<span className="sr-only">{s.state === 'done' ? ', done' : s.state === 'next' ? ', next' : ', not yet'}</span></p>
            <p className="text-xs text-muted-foreground">{s.at ? clubDay(s.at) : s.expected ? `Expected ${clubDay(s.expected)}` : 'Date to follow'}{s.note ? `. ${s.note}` : ''}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

const ROUND = 'inline-flex size-11 items-center justify-center rounded-full border border-border/60 bg-card text-foreground shadow-sm transition hover:border-orange-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

/** Saves the product. A member who saved one is told when a new shipment of it opens. */
export function WishButton({ productId, wished, name, onChange }: { productId: string; wished: boolean; name: string; onChange?: (on: boolean) => void }) {
  const [on, setOn] = useState(wished);
  useEffect(() => setOn(wished), [wished]);
  return (
    <button type="button" className={ROUND} aria-pressed={on} aria-label={`Save ${name} and tell me when it opens`} onClick={() => {
      setOn(!on);
      void clubCall('club_wish', { p_product: productId, p_on: !on }).then((res) => (res.error ? setOn(on) : onChange?.(!on)));
    }}>
      <svg viewBox="0 0 24 24" className={cn('size-5', on ? 'fill-orange-500 text-orange-500' : 'fill-none')} stroke="currentColor" strokeWidth="2" aria-hidden><path d="M12 20s-7.5-4.6-9-9.3C1.9 7.200 4.300 4.500 7.200 4.500c2 0 3.700 1.100 4.800 3 1.100-1.900 2.800-3 4.800-3 2.900 0 5.300 2.700 4.200 6.200C19.500 15.400 12 20 12 20Z" /></svg>
    </button>
  );
}

/** The phone's own share sheet where there is one, and a copy button everywhere. The link carries only an id. */
export function ShareButtons({ id, side, name }: { id: string; side: ClubSide; name: string }) {
  const [said, setSaid] = useState('');
  const [canShare, setCanShare] = useState(false);
  useEffect(() => setCanShare(typeof navigator.share === 'function'), []);
  const url = () => `${window.location.origin}${itemHref(id, side)}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {canShare ? <Button type="button" variant="secondary" onClick={() => void navigator.share({ title: name, url: url() }).catch(() => undefined)}>Share</Button> : null}
      <Button type="button" variant="secondary" onClick={() => void navigator.clipboard.writeText(url()).then(() => setSaid('Link copied.'), () => setSaid('Could not copy the link.'))}>Copy link</Button>
      <span role="status" className="text-sm text-muted-foreground">{said}</span>
    </div>
  );
}

export function Problem({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div className={cn(panel, 'space-y-3')} role="alert">
      <p className="text-sm font-semibold text-foreground">{text}</p>
      <Button type="button" variant="secondary" onClick={onRetry}>Try again</Button>
    </div>
  );
}

export function Stars({ tenths, className }: { tenths: number; className?: string }) {
  return (
    <span className={cn('relative inline-block text-base leading-none tracking-wide text-border', className)} role="img" aria-label={`${(tenths / 10).toFixed(tenths % 10 ? 1 : 0)} out of 5 stars`}>
      <span aria-hidden>★★★★★</span>
      <span aria-hidden className="absolute inset-0 overflow-hidden whitespace-nowrap text-orange-500" style={{ width: `${tenths * 2}%` }}>★★★★★</span>
    </span>
  );
}
