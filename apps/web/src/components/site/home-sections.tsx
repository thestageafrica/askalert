'use client';

/**
 * The homepage sections after the hero, in the owner's order (H22 section 4). Facts come from the app: categories from Admin's
 * category availability, plan names, prices and allowances from the live plan catalogue, vendor checks from the checks the vendor
 * sign-up really asks for (packages/db/src/vendor-verification.ts). Nothing here says AskAlert keeps money or names a time limit.
 */
import Link from 'next/link';
import { useState } from 'react';
import { formatNaira } from '@askalert/payments/browser';
import { cn } from '@askalert/ui';
import type { HubPlan } from '../../lib/app/plan-hub';
import { usePublicPlans, type PublicPlans } from '../../lib/public-plans';
import { useSiteCategories } from '../../lib/site-categories';
import { useStagedFlag } from '../../lib/staged-wording';
import { whatsappDigits, whatsappLink, type Website } from '../../lib/website';
import { ArrowRightIcon, BadgeCheckIcon, CategoryIcon, CheckIcon, LifebuoyIcon, LockIcon, PlusIcon, ReceiptIcon } from './icons';
import { useSeenOnce } from './motion';
import { Reveal, SectionHead } from './reveal';
import shotManifest from '../../../public/site-shots/manifest.json';

const naira = (minor: number) => formatNaira({ amountKobo: minor, currency: 'NGN' });
const WRAP = 'mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8';
const PRIMARY = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-gradient-to-r from-orange-500 to-orange-400 px-6 text-[15px] font-extrabold text-navy-900 shadow-[0_14px_30px_-14px_var(--glow-orange-strong)] transition hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background';
const SECONDARY = 'inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-border bg-card px-6 text-[15px] font-bold text-foreground transition hover:border-orange-500/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

/* a) How it works, in 3 steps. */
const STEPS = [
  { title: 'Say what you need.', body: 'It is free. A few words are enough.' },
  { title: 'Compare offers.', body: 'They arrive in one place, with prices side by side.' },
  { title: 'Pick and pay.', body: 'Confirm when the job is done.' },
];

export function HowSteps() {
  const [ref, seen] = useSeenOnce<HTMLOListElement>(0.35);
  return (
    <Reveal id="how" labelledBy="how-title" className="bg-background py-20 sm:py-28">
      <div className={WRAP}>
        <SectionHead id="how-title" eyebrow="How it works" title={'From \u201cI need help\u201d to sorted, in 3 steps'} />
        <ol ref={ref} className="relative mt-12 grid gap-5 md:grid-cols-3">
          <span aria-hidden className="absolute left-[16%] right-[16%] top-8 hidden h-0.5 overflow-hidden rounded-full bg-border md:block">
            <span className={cn('block h-full origin-left bg-orange-500 transition-transform duration-[1.6s] ease-out motion-reduce:transition-none', seen ? 'scale-x-100' : 'scale-x-0')} />
          </span>
          {STEPS.map((s, i) => (
            <li key={s.title} className="relative rounded-[1.5rem] border border-border/70 bg-card p-6 shadow-sm">
              <span
                aria-hidden
                className={cn('flex size-16 items-center justify-center rounded-2xl text-2xl font-extrabold transition-all duration-500 motion-reduce:transition-none', seen ? 'bg-orange-500 text-navy-900 shadow-[0_12px_30px_-10px_var(--glow-orange-strong)]' : 'bg-surface-subtle text-muted-foreground')}
                style={{ transitionDelay: seen ? `${250 + i * 450}ms` : '0ms' }}
              >
                {i + 1}
              </span>
              <h3 className="mt-5 text-xl font-extrabold text-foreground"><span className="sr-only">Step {i + 1}: </span>{s.title}</h3>
              <p className="mt-2 text-[15px] text-muted-foreground">{s.body}</p>
            </li>
          ))}
        </ol>
        <div className="mt-10">
          <Link href="/how-it-works/" className={SECONDARY}>See how it works <ArrowRightIcon size={18} /></Link>
        </div>
      </div>
    </Reveal>
  );
}

/* b) Categories: 8 tiles, open ones first, See all for the rest. */
export function CategoryTiles({ site }: { site: Website | null | undefined }) {
  const all = useSiteCategories();
  const [more, setMore] = useState(false);
  const sorted = [...all.filter((c) => c.open), ...all.filter((c) => !c.open)];
  const list = more ? sorted : sorted.slice(0, 8);
  const digits = whatsappDigits(site);
  return (
    <Reveal id="categories" labelledBy="categories-title" className="bg-surface-subtle py-20 sm:py-28 dark:bg-navy-950/60">
      <div className={WRAP}>
        <div className="flex flex-wrap items-end justify-between gap-5">
          <SectionHead id="categories-title" eyebrow="Categories" title="What do you need done?" lead="Tap an open category to ask on WhatsApp." />
          {sorted.length > 8 ? (
            <button type="button" onClick={() => setMore((m) => !m)} aria-expanded={more} className={SECONDARY}>{more ? 'Show fewer' : `See all ${sorted.length}`}</button>
          ) : null}
        </div>
        <ul className="mt-10 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {list.map((c) => {
            const body = (
              <>
                <span className="flex items-start justify-between gap-3">
                  <span aria-hidden className={cn('flex size-12 items-center justify-center rounded-2xl', c.open ? 'bg-orange-500/12 text-orange-text' : 'bg-surface-subtle text-muted-foreground')}><CategoryIcon slug={c.slug} size={24} /></span>
                  <span className={cn('rounded-full px-2.5 py-1 text-xs font-bold', c.open ? 'bg-success/15 text-foreground' : 'bg-surface-subtle text-muted-foreground')}>{c.onRequest ? 'On request' : c.open ? 'Open now' : 'Coming soon'}</span>
                </span>
                <span className="mt-5 block text-lg font-extrabold text-foreground">{c.name}</span>
                {c.services.length ? <span className="mt-1 block text-sm text-muted-foreground">{c.services.join(', ')}</span> : null}
                {c.open && c.note !== 'Open now' ? <span className="mt-2 block text-[13px] font-semibold text-orange-text">{c.note}</span> : null}
              </>
            );
            return (
              <li key={c.slug}>
                {c.open ? (
                  <a href={whatsappLink(digits, `Hi AskAlert, I need help with ${c.name}`)} target="_blank" rel="noopener noreferrer" className="group flex h-full min-h-44 flex-col rounded-[1.5rem] border border-border/70 bg-card p-5 shadow-sm transition hover:-translate-y-1 hover:border-orange-500/50 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
                    {body}
                    <span className="mt-auto flex items-center gap-1.5 pt-4 text-sm font-bold text-foreground">Ask now <ArrowRightIcon size={16} className="transition group-hover:translate-x-1" /></span>
                  </a>
                ) : (
                  <div className="flex h-full min-h-44 flex-col rounded-[1.5rem] border border-dashed border-border bg-transparent p-5">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </Reveal>
  );
}

/* c) Real snapshots of the app, made by `pnpm shots:site` from demo data. */
const SHOTS = [
  { name: 'ask', caption: 'Ask in your own words' },
  { name: 'offers', caption: 'Offers side by side' },
  { name: 'checkout-staged', caption: 'Choose when the vendor is paid', staged: true },
  { name: 'chat', caption: 'Chat without sharing your number' },
  { name: 'booked', caption: 'Booked, with one reference' },
  { name: 'vendor-lead', caption: 'What a vendor sees' },
];

export function AppScreens() {
  const staged = useStagedFlag() === true;
  // Only the screens `pnpm shots:site` made (public/site-shots/manifest.json). None made: the section is left out.
  const made = new Set<string>(shotManifest.shots);
  const shots = SHOTS.filter((s) => made.has(s.name) && (!s.staged || staged));
  if (!shots.length) return null;
  return (
    <Reveal id="app-screens" labelledBy="screens-title" className="overflow-hidden bg-background py-20 sm:py-28">
      <div className={WRAP}>
        <SectionHead id="screens-title" eyebrow="The app" title="See it before you try it" lead="Real screens from the AskAlert app, filled with example data." />
      </div>
      <ul className="mt-10 flex snap-x snap-mandatory gap-5 overflow-x-auto px-4 pb-6 [scrollbar-width:thin] sm:px-6 lg:px-[max(2rem,calc((100vw-80rem)/2+2rem))]" aria-label="Example screens, swipe for more">
        {shots.map((s) => (
          <li key={s.name} className="w-[15rem] shrink-0 snap-start sm:w-[16.5rem]">
            <figure>
              <div className="rounded-[2.2rem] border border-border bg-navy-950 p-2 shadow-[0_30px_60px_-34px_rgba(0,0,0,0.7)]">
                <img
                  src={`/site-shots/${s.name}-390.webp`}
                  srcSet={`/site-shots/${s.name}-390.webp 1x, /site-shots/${s.name}-780.webp 2x`}
                  width={390}
                  height={844}
                  loading="lazy"
                  decoding="async"
                  alt={`Example screen: ${s.caption}`}
                  className="aspect-[390/844] w-full rounded-[1.75rem] bg-surface-subtle object-cover"
                />
              </div>
              <figcaption className="mt-3 px-1">
                <span className="block text-[15px] font-bold text-foreground">{s.caption}</span>
                <span className="block text-xs font-semibold text-muted-foreground">Example screens</span>
              </figcaption>
            </figure>
          </li>
        ))}
      </ul>
    </Reveal>
  );
}

/* e) Before you book. Only checks the vendor sign-up really asks for. */
const CHECKS = [
  'A government photo ID, a selfie holding it, and a passport photo',
  'A home address',
  'Registered businesses: their CAC number, registration and proof of business address',
  'Services that need a licence: the licence',
  'Our team reviews each vendor before they are approved',
];

export function TrustCards() {
  const cards = [
    { Icon: BadgeCheckIcon, title: 'Vendors are checked first', body: <ul className="mt-3 space-y-2">{CHECKS.map((c) => <li key={c} className="flex gap-2"><CheckIcon size={18} className="mt-0.5 shrink-0 text-success" />{c}</li>)}</ul> },
    { Icon: LockIcon, title: 'Your number stays private until you pay', body: <p className="mt-3">Vendors see your request, not your number. Phone numbers, emails and exact addresses are normally shared only once a booking is confirmed, and we may hide them in messages before that.</p> },
    { Icon: ReceiptIcon, title: 'Every payment gets a receipt in your account', body: <p className="mt-3">Each invoice shows the job price, the processing fee and VAT before you pay. The receipt stays in your account afterwards.</p> },
    { Icon: LifebuoyIcon, title: 'Something wrong? A real person looks at it', body: <p className="mt-3">Use Report a problem on the booking, or message us. Someone on our team reads what both sides say and the evidence, then decides in line with our Terms.</p> },
  ];
  return (
    <Reveal id="trust" labelledBy="trust-title" className="bg-surface-subtle py-20 sm:py-28 dark:bg-navy-950/60">
      <div className={WRAP}>
        <SectionHead id="trust-title" eyebrow="Trust" title="Before you book, know this" />
        <ul className="mt-10 grid gap-4 md:grid-cols-2">
          {cards.map(({ Icon, title, body }) => (
            <li key={title} className="rounded-[1.5rem] border border-border/70 bg-card p-6 text-[15px] text-muted-foreground shadow-sm sm:p-7">
              <span aria-hidden className="flex size-12 items-center justify-center rounded-2xl bg-orange-500/12 text-orange-text"><Icon size={24} /></span>
              <h3 className="mt-4 text-xl font-extrabold text-foreground">{title}</h3>
              {body}
            </li>
          ))}
        </ul>
      </div>
    </Reveal>
  );
}

/* f) For vendors, with the live vendor plan facts. */
function vendorFacts(plans: PublicPlans | null | 'loading'): string[] {
  if (!plans || plans === 'loading') return [];
  const free = plans.vendor.find((p) => p.free);
  const paid = plans.vendor.filter((p) => !p.free && p.price_minor > 0).sort((a, b) => a.price_minor - b.price_minor);
  const n = (plan: HubPlan | undefined, key: string) => (typeof plan?.limits[key] === 'number' ? Number(plan.limits[key]) : null);
  const lines: string[] = [];
  const alerts = n(free, 'leadAlertsPerMonth');
  const areas = n(free, 'maxServiceAreas');
  if (free) lines.push(`${free.name} plan: ${alerts !== null ? `${alerts >= 100_000 ? 'unlimited' : alerts} lead alert${alerts === 1 ? '' : 's'} a month` : 'free to join'}${areas !== null ? `, ${areas} service area${areas === 1 ? '' : 's'}` : ''}`);
  if (paid[0]) lines.push(`Paid plans from ${naira(paid[0].price_minor)} a month, for more leads and areas`);
  return lines;
}

export function VendorsBlock() {
  const { plans } = usePublicPlans();
  const facts = vendorFacts(plans);
  return (
    <Reveal id="vendors" labelledBy="vendors-title" className="bg-background py-20 sm:py-28">
      <div className={WRAP}>
        <div className="relative overflow-hidden rounded-[2rem] bg-navy-950 p-7 text-surface sm:p-12 lg:p-16">
          <div aria-hidden className="pointer-events-none absolute -right-20 -top-24 size-96 rounded-full bg-orange-500/25 blur-[100px]" />
          <div className="relative grid gap-10 lg:grid-cols-[1.2fr_1fr] lg:items-center">
            <div>
              <SectionHead id="vendors-title" eyebrow="For vendors" tone="dark" title="Get found by people in your area" lead="List for free, get checked, and receive requests that match what you do. You send your price. Buyers choose." />
              <div className="mt-8"><Link href="/join/" className={PRIMARY}>Join as a vendor <ArrowRightIcon size={18} /></Link></div>
            </div>
            <ul className="space-y-3" aria-busy={plans === 'loading'}>
              {(facts.length ? facts : ['Free to list', 'Requests that match your services and areas']).map((f) => (
                <li key={f} className="flex items-start gap-3 rounded-2xl border border-surface/10 bg-surface/[0.05] p-4 text-[15px] font-semibold"><CheckIcon size={20} className="mt-0.5 shrink-0 text-orange-400" />{f}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </Reveal>
  );
}

/* h) Plans summary from the live catalogue. */
function PlanLine({ plan }: { plan: HubPlan }) {
  return (
    <li className="flex items-center justify-between gap-3 border-b border-border/60 py-3 last:border-0">
      <span className="font-bold text-foreground">{plan.name}{plan.badge ? <span className="ml-2 rounded-full bg-orange-500/12 px-2 py-0.5 text-xs font-bold text-orange-text">{plan.badge}</span> : null}</span>
      <span className="text-right font-extrabold tabular-nums text-foreground">{plan.free || plan.price_minor === 0 ? 'Free' : <>{naira(plan.price_minor)}<span className="text-xs font-semibold text-muted-foreground"> /month</span></>}</span>
    </li>
  );
}

export function PlansSummary() {
  const { plans, reload } = usePublicPlans();
  return (
    <Reveal id="plans" labelledBy="plans-title" className="bg-surface-subtle py-20 sm:py-28 dark:bg-navy-950/60">
      <div className={WRAP}>
        <SectionHead id="plans-title" eyebrow="Plans" title="Plans that start free" lead="What you can do each month, and what it costs." />
        {plans === 'loading' ? (
          <div className="mt-10 grid gap-4 md:grid-cols-2" aria-busy="true" aria-label="Loading plans"><div className="h-64 animate-pulse rounded-[1.5rem] bg-card-muted" /><div className="h-64 animate-pulse rounded-[1.5rem] bg-card-muted" /></div>
        ) : !plans ? (
          <div className="mt-8 space-y-3" role="status">
            <p className="text-[15px] text-muted-foreground">The plans did not load in time. Check your connection and try again.</p>
            <button type="button" onClick={reload} className={SECONDARY}>Try again</button>
          </div>
        ) : (
          <>
            <div className="mt-10 grid gap-4 md:grid-cols-2">
              {(['buyer', 'vendor'] as const).map((mode) => (
                <div key={mode} className="rounded-[1.5rem] border border-border/70 bg-card p-6 shadow-sm">
                  <h3 className="text-lg font-extrabold text-foreground">{mode === 'buyer' ? 'For people who need a job done' : 'For vendors'}</h3>
                  <ul className="mt-3">{[...plans[mode]].sort((a, b) => a.rank - b.rank).map((p) => <PlanLine key={p.id} plan={p} />)}</ul>
                </div>
              ))}
            </div>
            <p className="mt-5 text-[13px] text-muted-foreground">
              Plans do not renew automatically.{plans.vat_added_pct ? ` ${plans.vat_added_pct}% VAT is added at checkout.` : ''} Processing fee and VAT are shown on your invoice before you pay.
            </p>
          </>
        )}
        <div className="mt-8"><Link href="/plans/" className={SECONDARY}>Compare every plan <ArrowRightIcon size={18} /></Link></div>
      </div>
    </Reveal>
  );
}

/* i) Why AskAlert. */
export function About() {
  return (
    <Reveal id="about" labelledBy="about-title" className="bg-background py-20 sm:py-28">
      <div className={cn(WRAP, 'grid gap-10 lg:grid-cols-[0.9fr_1.1fr]')}>
        <SectionHead id="about-title" eyebrow="About" title="Why AskAlert" />
        <p className="text-pretty text-xl leading-relaxed text-foreground sm:text-2xl sm:leading-relaxed">
          Getting a good vendor in Lagos usually means asking around, waiting and hoping. <span className="font-extrabold text-orange-text">AskAlert asks for you.</span> It finds verified vendors, brings back their offers, and lets you compare before you pay. We are starting in Lagos and growing carefully.
        </p>
      </div>
    </Reveal>
  );
}

/* j) Quick answers. Each answer matches the app and the Terms; where the Terms and the site differ, the safest true answer is used
 * and the difference is in docs/LEGAL_WORDING_NEEDED.md. */
export function QuickAnswers() {
  const staged = useStagedFlag() === true;
  const [open, setOpen] = useState<string | null>(null);
  const items = [
    { id: 'checks', q: 'How do you check vendors?', a: 'Before a vendor is approved, our team checks a government photo ID, a selfie holding that ID, a passport photo and a home address. Registered businesses also show their CAC registration and proof of business address, and services that need a licence must show it.' },
    { id: 'money', q: 'What happens to my money?', a: `You pay AskAlert once, through our payment partner Flutterwave. Your invoice shows the job price, the processing fee and VAT before you pay. AskAlert then pays the vendor. AskAlert is not a bank.${staged ? ' Where a booking offers it, you can choose how much the vendor gets when the job starts and how much after you confirm it is done.' : ''}` },
    { id: 'cost', q: 'What does it cost me?', a: 'Asking is free, and there is a free plan. Paid plans give you more requests each month. When you book, the invoice shows the job price, a processing fee and VAT before you pay.' },
    { id: 'whatsapp', q: 'Can I use WhatsApp?', a: 'Yes. Message AskAlert on WhatsApp to start, and we send you a link to continue in the app. Chat with vendors in the app is on every plan; chat with vendors on WhatsApp is on some plans.' },
    { id: 'areas', q: 'Which areas do you cover?', a: 'We are starting in Lagos, Nigeria. The categories open now are listed above. More areas will follow as we grow carefully.' },
    { id: 'wrong', q: 'What if something goes wrong?', a: 'Use Report a problem on the booking in the app, or message us. A person on our team looks at what both sides say and the evidence, and decides in line with our Terms and the booking terms.' },
    { id: 'phone', q: 'Is my phone number shared?', a: 'Not by default. Phone numbers, emails and exact addresses are normally shared only once a booking is confirmed. Before that, we may hide them in messages.' },
  ];
  return (
    <Reveal id="faq" labelledBy="faq-title" className="bg-surface-subtle py-20 sm:py-28 dark:bg-navy-950/60">
      <div className={cn(WRAP, 'grid gap-10 lg:grid-cols-[0.8fr_1.2fr]')}>
        <div>
          <SectionHead id="faq-title" eyebrow="FAQ" title="Quick answers" lead={<>More on the <Link href="/how-it-works/" className="inline-flex min-h-11 items-center font-bold text-foreground underline decoration-orange-500 decoration-2 underline-offset-4">How it works</Link> page.</>} />
        </div>
        <ul className="divide-y divide-border rounded-[1.5rem] border border-border/70 bg-card px-2 shadow-sm sm:px-4">
          {items.map((item) => {
            const isOpen = open === item.id;
            return (
              <li key={item.id}>
                <h3>
                  <button type="button" aria-expanded={isOpen} aria-controls={`faq-${item.id}`} onClick={() => setOpen(isOpen ? null : item.id)} className="flex min-h-16 w-full items-center justify-between gap-4 px-3 py-4 text-left text-[17px] font-bold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
                    {item.q}
                    <PlusIcon size={22} className={cn('shrink-0 text-orange-text transition-transform duration-300', isOpen && 'rotate-45')} />
                  </button>
                </h3>
                <div id={`faq-${item.id}`} hidden={!isOpen} className="px-3 pb-5 text-[15px] leading-relaxed text-muted-foreground">{item.a}</div>
              </li>
            );
          })}
        </ul>
      </div>
    </Reveal>
  );
}
