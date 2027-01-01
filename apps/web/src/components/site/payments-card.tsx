'use client';

/**
 * #payments. With the staged wording on: the example job, a two-colour bar, a slider and preset chips, and two amounts that always
 * add up to the total, worked out the way checkout does it (splitAmounts: the vendor-now part is rounded down to the kobo, the rest
 * is the total minus that). The slider runs 0 to the same two_part_max_start limit checkout reads, in steps of 1%.
 * Off, or until the flag is known: one plain card, no bar, no percentages. Checkout itself is not changed by anything here.
 */
import { useEffect, useId, useState } from 'react';
import { formatNaira } from '@askalert/payments/browser';
import { cn } from '@askalert/ui';
import { readPct, splitAmounts } from '../../lib/app/payout-parts';
import { useStagedFlag } from '../../lib/staged-wording';
import type { Website } from '../../lib/website';
import { LockIcon, ReceiptIcon, UserCheckIcon } from './icons';
import { useReducedMotion, useSeenOnce } from './motion';
import { Reveal, SectionHead } from './reveal';

const naira = (minor: number) => formatNaira({ amountKobo: minor, currency: 'NGN' });
/** Example job, in kobo. */
export const EXAMPLE_TOTAL_MINOR = 12_850_000;
const PRESETS = [20, 40, 60, 80];
const NOTE = 'Example amounts. Processing fee and VAT are shown on your invoice before you pay.';

function Staged({ max }: { max: number }) {
  const id = useId();
  const reduce = useReducedMotion();
  const [ref, seen] = useSeenOnce<HTMLDivElement>(0.4);
  const [pct, setPct] = useState(Math.min(60, max));
  const shown = seen || reduce ? pct : 0;
  const { startMinor, laterMinor } = splitAmounts(EXAMPLE_TOTAL_MINOR, pct);
  useEffect(() => setPct((p) => Math.min(p, max)), [max]);
  const chip = (label: string, value: number) => (
    <button key={label} type="button" aria-pressed={pct === value} onClick={() => setPct(value)} className={cn('min-h-11 rounded-full border px-4 text-sm font-bold transition', pct === value ? 'border-orange-500 bg-orange-500 text-navy-900' : 'border-border bg-card text-foreground hover:border-orange-500/60')}>
      {label}
    </button>
  );
  return (
    <div ref={ref} className="rounded-[1.75rem] border border-border/70 bg-card p-5 text-foreground shadow-[0_40px_90px_-50px_rgba(0,0,0,0.8)] sm:p-7">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-muted-foreground">Example job · AC repair, 2 units</p>
          <p className="mt-1 text-3xl font-extrabold tabular-nums tracking-tight">{naira(EXAMPLE_TOTAL_MINOR)}</p>
        </div>
        <p className="text-sm font-semibold text-muted-foreground">You pay once</p>
      </div>
      <div className="mt-5 flex h-4 overflow-hidden rounded-full bg-surface-subtle" aria-hidden>
        <span className="h-full rounded-l-full bg-orange-500 transition-[width] duration-700 ease-out" style={{ width: `${shown}%` }} />
        <span className="h-full flex-1 bg-navy-700 dark:bg-chart-2" />
      </div>
      <div className="mt-2 flex justify-between text-xs font-bold text-muted-foreground" aria-hidden>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-orange-500" />Vendor now</span>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-navy-700 dark:bg-chart-2" />After you confirm</span>
      </div>
      <label htmlFor={id} className="mt-6 block text-sm font-bold">How much the vendor gets now: {pct}%</label>
      <input
        id={id}
        type="range"
        min={0}
        max={max}
        step={1}
        value={pct}
        aria-valuetext={`${pct}% now, ${naira(startMinor)}. ${naira(laterMinor)} after you confirm.`}
        onChange={(e) => setPct(readPct(e.target.value, max))}
        className="mt-2 h-11 w-full cursor-pointer accent-orange-500"
      />
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Quick choices">
        {max >= 100 ? chip('Pay in full now', 100) : null}
        {PRESETS.filter((p) => p <= max).map((p) => chip(`${p}%`, p))}
      </div>
      <dl className="mt-5 grid grid-cols-2 gap-3" aria-live="polite">
        <div className="rounded-2xl bg-orange-500/10 p-4 ring-1 ring-orange-500/25">
          <dt className="text-xs font-bold uppercase tracking-wide text-orange-text">Vendor now</dt>
          <dd className="mt-1 text-xl font-extrabold tabular-nums sm:text-2xl">{naira(startMinor)}</dd>
        </div>
        <div className="rounded-2xl bg-surface-subtle p-4 ring-1 ring-border">
          <dt className="text-xs font-bold uppercase tracking-wide text-muted-foreground">After you confirm</dt>
          <dd className="mt-1 text-xl font-extrabold tabular-nums sm:text-2xl">{naira(laterMinor)}</dd>
        </div>
      </dl>
      <p className="mt-4 text-[13px] text-muted-foreground">{NOTE}</p>
    </div>
  );
}

const PLAIN = [
  { Icon: ReceiptIcon, title: 'One clear invoice', body: 'The job price, the processing fee and VAT are on your invoice before you pay. Every payment gets a receipt in your account.' },
  { Icon: UserCheckIcon, title: 'AskAlert pays the vendor', body: 'You pay AskAlert through our payment partner, Flutterwave. AskAlert then pays the vendor for the job.' },
  { Icon: LockIcon, title: 'Private until you pay', body: 'Vendors see your request, not your number. Contact details are normally shared only once a booking is confirmed.' },
];

export function PaymentsSection({ site }: { site: Website | null | undefined }) {
  const flag = useStagedFlag();
  const staged = flag === true;
  return (
    <Reveal id="payments" labelledBy="payments-title" className="relative overflow-hidden bg-navy-950 py-20 text-surface sm:py-28">
      <div aria-hidden className="pointer-events-none absolute -left-40 top-10 size-[30rem] rounded-full bg-orange-500/15 blur-[120px]" />
      <div aria-hidden className="pointer-events-none absolute -right-32 bottom-0 size-[26rem] rounded-full bg-chart-2/20 blur-[120px]" />
      <div className={cn('relative mx-auto grid w-full max-w-7xl gap-12 px-4 sm:px-6 lg:grid-cols-2 lg:items-center lg:px-8', flag === null && 'invisible')}>
        {staged ? (
          <>
            <SectionHead id="payments-title" eyebrow="Payments" tone="dark" title="You pay once. You choose when the vendor gets the rest." lead="Pick how much goes to the vendor when the job starts. The rest is paid after you confirm the job is done." />
            <Staged max={site?.split_max_start ?? 100} />
          </>
        ) : (
          <>
            <SectionHead id="payments-title" eyebrow="Payments" tone="dark" title="Pay once. Vendors get paid fairly." lead="One payment, on record, with a receipt in your account." />
            <ul className="grid gap-3">
              {PLAIN.map(({ Icon, title, body }) => (
                <li key={title} className="flex gap-4 rounded-2xl border border-surface/10 bg-surface/[0.05] p-5 backdrop-blur">
                  <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-orange-500/15 text-orange-400"><Icon size={22} /></span>
                  <span><span className="block text-base font-extrabold">{title}</span><span className="mt-1 block text-[15px] text-surface/75">{body}</span></span>
                </li>
              ))}
              <li className="px-1 text-[13px] text-surface/65">Processing fee and VAT are shown on your invoice before you pay.</li>
            </ul>
          </>
        )}
      </div>
    </Reveal>
  );
}
