'use client';

/**
 * The phone beside the hero: four example screens drawn in CSS (Ask, Compare, Choose, Booked), 3 seconds each, 12 seconds a loop.
 * The Choose screen shows the two-part bar only while the staged wording is on; otherwise one offer and a single Pay button.
 * Reduced motion: it stays on Compare. It is an illustration: hidden from screen readers apart from its label.
 */
import { useEffect, useState } from 'react';
import { formatNaira } from '@askalert/payments/browser';
import { cn } from '@askalert/ui';
import { splitAmounts } from '../../lib/app/payout-parts';
import { useStagedFlag } from '../../lib/staged-wording';
import { BadgeCheckIcon, CheckIcon, WhatsAppIcon } from './icons';
import { useReducedMotion } from './motion';

const naira = (minor: number) => formatNaira({ amountKobo: minor, currency: 'NGN' });
const STEPS = ['Ask', 'Compare', 'Choose', 'Booked'] as const;
/** Example offers. Names read as examples; amounts in kobo. */
const OFFERS = [
  { name: 'Example vendor A', note: 'Can come Saturday, 10am', minor: 4_500_000, best: true },
  { name: 'Example vendor B', note: 'Can come Friday, 2pm', minor: 5_200_000, best: false },
  { name: 'Example vendor C', note: 'Can come Sunday, 9am', minor: 5_800_000, best: false },
];

function Bubble({ me, children, delay = 0 }: { me?: boolean; children: React.ReactNode; delay?: number }) {
  return (
    <div className={cn('site-fade-up max-w-[85%] rounded-2xl px-3 py-2 text-[12px] leading-snug', me ? 'ml-auto rounded-br-md bg-orange-500 font-semibold text-navy-900' : 'rounded-bl-md bg-surface text-navy-900 shadow-sm')} style={{ animationDelay: `${delay}ms` }}>
      {children}
    </div>
  );
}

function AskScreen() {
  return (
    <div className="flex h-full flex-col gap-2 p-3">
      <Bubble me>I need AC repair in Lekki this weekend. 2 units.</Bubble>
      <Bubble delay={500}>Got it. I am asking verified AC vendors near Lekki now. Offers will come back here.</Bubble>
      <div className="site-fade-up mt-auto flex items-center gap-2 rounded-full bg-surface px-3 py-2 text-[12px] text-navy-700 shadow-sm" style={{ animationDelay: '900ms' }}>
        <span className="size-1.5 rounded-full bg-success" /> Asking 6 vendors
      </div>
    </div>
  );
}

function CompareScreen() {
  return (
    <div className="flex h-full flex-col gap-2 p-3">
      <p className="text-[12px] font-extrabold text-navy-900">3 offers for AC repair</p>
      {OFFERS.map((o, i) => (
        <div key={o.name} className={cn('site-fade-up rounded-xl border bg-surface p-2.5 shadow-sm', o.best ? 'border-orange-500' : 'border-navy-700/15')} style={{ animationDelay: `${i * 160}ms` }}>
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1 text-[12px] font-bold text-navy-900"><BadgeCheckIcon size={13} className="text-success" />{o.name}</span>
            <span className="text-[12px] font-extrabold tabular-nums text-navy-900">{naira(o.minor)}</span>
          </div>
          <p className="mt-0.5 text-[12px] text-navy-700">{o.note}</p>
        </div>
      ))}
    </div>
  );
}

function ChooseScreen({ staged }: { staged: boolean }) {
  const total = OFFERS[0]?.minor ?? 0;
  const { startMinor, laterMinor } = splitAmounts(total, 60);
  return (
    <div className="flex h-full flex-col gap-2 p-3">
      <div className="rounded-xl border border-orange-500 bg-surface p-3 shadow-sm">
        <p className="text-[12px] font-bold text-navy-700">Example vendor A · AC repair</p>
        <p className="mt-1 text-lg font-extrabold tabular-nums text-navy-900">{naira(total)}</p>
        {staged ? (
          <>
            <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-navy-700/5" aria-hidden>
              <span className="h-full w-[60%] bg-orange-500" />
              <span className="h-full flex-1 bg-navy-700" />
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1.5 text-[12px]">
              <span className="rounded-lg bg-navy-700/5 p-1.5 text-navy-700">Vendor now<b className="block tabular-nums text-navy-900">{naira(startMinor)}</b></span>
              <span className="rounded-lg bg-navy-700/5 p-1.5 text-navy-700">After you confirm<b className="block tabular-nums text-navy-900">{naira(laterMinor)}</b></span>
            </div>
          </>
        ) : (
          <p className="mt-1 text-[12px] text-navy-700">Fee and VAT are on the invoice before you pay.</p>
        )}
      </div>
      <dl className="site-fade-up divide-y divide-navy-700/10 rounded-xl bg-surface px-3 text-[12px] shadow-sm" style={{ animationDelay: '200ms' }}>
        {[
          ['When', 'Saturday, 10am'],
          ['Includes', 'Service and gas top-up, 2 units'],
          ['Vendor', 'ID checked by AskAlert'],
        ].map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 py-2">
            <dt className="text-navy-700">{k}</dt>
            <dd className="text-right font-bold text-navy-900">{v}</dd>
          </div>
        ))}
      </dl>
      <Bubble delay={450}>Lowest of 3 offers. Want to book it?</Bubble>
      <span className="mt-auto flex min-h-10 items-center justify-center rounded-full bg-orange-500 text-[13px] font-extrabold text-navy-900">Pay {naira(total)}</span>
    </div>
  );
}

function BookedScreen() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center">
      <span className="site-fade-up flex size-14 items-center justify-center rounded-full bg-success text-navy-950"><CheckIcon size={28} /></span>
      <p className="site-fade-up text-base font-extrabold text-navy-900" style={{ animationDelay: '150ms' }}>Booked</p>
      <p className="site-fade-up text-[12px] text-navy-700" style={{ animationDelay: '300ms' }}>Saturday, 10am. The vendor&apos;s number shows now that you have paid. Your receipt is in your account.</p>
    </div>
  );
}

export function HeroPhone() {
  const reduce = useReducedMotion();
  const staged = useStagedFlag() === true;
  const [step, setStep] = useState(1);
  useEffect(() => {
    if (reduce) {
      setStep(1);
      return undefined;
    }
    setStep(0);
    const timer = window.setInterval(() => setStep((s) => (s + 1) % STEPS.length), 3000);
    return () => window.clearInterval(timer);
  }, [reduce]);

  return (
    <figure aria-label="Example screens of AskAlert: ask, compare offers, choose, booked" className="relative mx-auto w-[17.5rem] select-none">
      <div aria-hidden className="relative rounded-[2.8rem] border border-surface/20 bg-navy-900 p-2.5 shadow-[0_50px_90px_-30px_rgba(0,0,0,0.9),inset_0_0_0_1px_rgba(255,255,255,0.06)]">
        <div className="absolute left-1/2 top-3.5 z-10 h-5 w-20 -translate-x-1/2 rounded-full bg-navy-950" />
        <div className="relative h-[33rem] overflow-hidden rounded-[2.2rem] bg-surface">
          <div className="flex items-center gap-2 bg-navy-950 px-4 pb-2.5 pt-9 text-surface">
            <span className="flex size-7 items-center justify-center rounded-full bg-success text-navy-950"><WhatsAppIcon size={15} /></span>
            <span className="text-[13px] font-extrabold">AskAlert</span>
            <span className="ml-auto text-[12px] text-surface/70">{STEPS[step]}</span>
          </div>
          <div className="flex gap-1 bg-navy-950 px-4 pb-2.5">
            {STEPS.map((s, i) => <span key={s} className={cn('h-1 flex-1 rounded-full transition-colors duration-500', i <= step ? 'bg-orange-500' : 'bg-surface/20')} />)}
          </div>
          <div key={step} className="h-[calc(100%-5.6rem)]">
            {step === 0 ? <AskScreen /> : step === 1 ? <CompareScreen /> : step === 2 ? <ChooseScreen staged={staged} /> : <BookedScreen />}
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-xs font-semibold text-surface/70">Example screens</figcaption>
    </figure>
  );
}
