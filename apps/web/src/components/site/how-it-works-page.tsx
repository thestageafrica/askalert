'use client';

/**
 * /how-it-works (H22 section 9). The three steps in detail, then payment, vendor checks, privacy and problems. Only what the app
 * does today: no wording about AskAlert keeping money, and no time limits. Differences with the Terms are in LEGAL_WORDING_NEEDED.
 */
import Link from './site-link';
import { useStagedFlag } from '../../lib/staged-wording';
import { useWebsite, whatsappDigits, whatsappLink } from '../../lib/website';
import { ArrowRightIcon, BadgeCheckIcon, CheckIcon, LifebuoyIcon, LockIcon, ReceiptIcon, WhatsAppIcon } from './icons';
import { Reveal, SectionHead } from './reveal';
import { SiteChrome } from './site-chrome';

const WRAP = 'mx-auto w-full max-w-5xl px-4 sm:px-6 lg:px-8';

const STEPS = [
  {
    title: 'Say what you need. It is free.',
    points: ['Message AskAlert on WhatsApp or start a request in the app.', 'Say what, where and when, in your own words. AskAlert asks a short question if something is missing.', 'Asking costs nothing. Your plan sets how many requests you can send each month.'],
  },
  {
    title: 'Compare offers.',
    points: ['AskAlert sends your request to approved vendors who do that work in your area.', 'Their offers arrive in one place, with prices side by side.', 'Ask questions in the chat. Vendors do not see your phone number.'],
  },
  {
    title: 'Pick and pay.',
    points: ['Choose the offer you like. Nothing is booked until you pick one.', 'Your invoice shows the job price, the processing fee and VAT before you pay.', 'When the job is done, confirm it in the app.'],
  },
];

const CHECKS = [
  'A government photo ID, a selfie holding that ID, and a passport photo',
  'A home address',
  'Registered businesses: their CAC number, business registration and proof of business address',
  'Services that need a licence: a copy of the licence',
  'Vendors whose work means a visit to your home or site: usually also a guarantor, proof of address and a sample of their work',
  'Our team reviews every vendor before they are approved to receive requests',
];

function Block({ id, Icon, title, children }: { id: string; Icon: typeof LockIcon; title: string; children: React.ReactNode }) {
  return (
    <Reveal id={id} labelledBy={`${id}-title`} className="rounded-[1.75rem] border border-border/70 bg-card p-6 shadow-sm sm:p-8">
      <span aria-hidden className="flex size-12 items-center justify-center rounded-2xl bg-orange-500/12 text-orange-text"><Icon size={24} /></span>
      <h2 id={`${id}-title`} className="mt-4 text-2xl font-extrabold tracking-tight text-foreground">{title}</h2>
      <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-muted-foreground">{children}</div>
    </Reveal>
  );
}

export function HowItWorksPage() {
  const site = useWebsite();
  const staged = useStagedFlag() === true;
  const ask = whatsappLink(whatsappDigits(site), site?.hero_message ?? 'Hi AskAlert, I need help.');
  return (
    <>
      <section className="relative overflow-hidden bg-navy-950 pb-20 pt-16 text-surface sm:pb-24 sm:pt-20">
        <div aria-hidden className="site-drift-a pointer-events-none absolute inset-0 bg-[radial-gradient(26rem_26rem_at_6%_28%,color-mix(in_srgb,var(--color-orange-500)_24%,transparent),transparent_70%)]" />
        <div aria-hidden className="site-drift-b pointer-events-none absolute inset-0 bg-[radial-gradient(24rem_24rem_at_96%_84%,color-mix(in_srgb,var(--chart-2)_28%,transparent),transparent_70%)]" />
        <div className={`relative ${WRAP}`}>
          <p className="site-fade-up text-xs font-extrabold uppercase tracking-[0.2em] text-orange-400">How it works</p>
          <h1 className="site-fade-up mt-3 max-w-3xl text-balance text-4xl font-extrabold tracking-tight sm:text-6xl" style={{ animationDelay: '80ms' }}>Ask once. Compare offers. Choose who to hire.</h1>
          <p className="site-fade-up mt-5 max-w-2xl text-lg text-surface/80" style={{ animationDelay: '160ms' }}>AskAlert does the asking around for you in Lagos, Nigeria. Here is what happens at each step, and what to expect about payment, checks and privacy.</p>
          <div className="site-fade-up mt-8 flex flex-col gap-3 sm:flex-row" style={{ animationDelay: '240ms' }}>
            <a href={ask} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-14 items-center justify-center gap-2.5 rounded-full bg-gradient-to-r from-orange-500 to-orange-400 px-7 text-base font-extrabold text-navy-900"><WhatsAppIcon size={22} />Ask on WhatsApp</a>
            <Link href="/auth/sign-up/" className="inline-flex min-h-14 items-center justify-center rounded-full border border-surface/30 px-7 text-base font-bold text-surface hover:bg-surface/10">Get started</Link>
          </div>
        </div>
      </section>

      <Reveal id="steps" labelledBy="steps-title" className="bg-background py-16 sm:py-24">
        <div className={WRAP}>
          <SectionHead id="steps-title" eyebrow="The 3 steps" title="From a message to a booked job" />
          <ol className="mt-10 space-y-5">
            {STEPS.map((s, i) => (
              <li key={s.title} className="grid gap-4 rounded-[1.75rem] border border-border/70 bg-card p-6 shadow-sm sm:grid-cols-[4rem_1fr] sm:p-8">
                <span aria-hidden className="flex size-14 items-center justify-center rounded-2xl bg-orange-500 text-2xl font-extrabold text-navy-900">{i + 1}</span>
                <div>
                  <h3 className="text-xl font-extrabold text-foreground"><span className="sr-only">Step {i + 1}: </span>{s.title}</h3>
                  <ul className="mt-3 space-y-2 text-[15px] text-muted-foreground">
                    {s.points.map((p) => <li key={p} className="flex gap-2.5"><CheckIcon size={18} className="mt-0.5 shrink-0 text-success" />{p}</li>)}
                  </ul>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </Reveal>

      <div className="bg-surface-subtle py-16 sm:py-24 dark:bg-navy-950/60">
        <div className={`${WRAP} grid gap-5`}>
          <Block id="payment" Icon={ReceiptIcon} title="How payment works">
            <p>You pay AskAlert once, through our payment partner, Flutterwave. Before you pay, the invoice shows the job price, the processing fee and VAT. AskAlert then pays the vendor for the job.</p>
            {staged ? <p>Where a booking offers it, you can choose how much the vendor gets when the job starts, and how much after you confirm the job is done. The amounts always add up to the job price.</p> : null}
            <p>Every payment gets a receipt in your account. AskAlert is not a bank.</p>
          </Block>
          <Block id="checks" Icon={BadgeCheckIcon} title="How vendors are checked">
            <p>Before a vendor is approved, they send us:</p>
            <ul className="space-y-2">{CHECKS.map((c) => <li key={c} className="flex gap-2.5"><CheckIcon size={18} className="mt-0.5 shrink-0 text-success" />{c}</li>)}</ul>
          </Block>
          <Block id="privacy" Icon={LockIcon} title="Your privacy">
            <p>Vendors see your request, not your phone number. Phone numbers, emails and exact addresses are normally shared only once a booking is confirmed, and we may hide them in messages before that.</p>
            <p>Messages that pass through AskAlert are stored and may be checked automatically for scams and abuse. Read the <Link href="/privacy/" className="inline-flex min-h-11 items-center font-bold text-foreground underline decoration-orange-500 decoration-2 underline-offset-4">Privacy notice</Link> for the full details.</p>
          </Block>
          <Block id="problems" Icon={LifebuoyIcon} title="If something goes wrong">
            <p>Open the booking in the app and use Report a problem, or message us. A person on our team reads what both sides say and looks at the evidence, then decides in line with our <Link href="/terms/" className="inline-flex min-h-11 items-center font-bold text-foreground underline decoration-orange-500 decoration-2 underline-offset-4">Terms</Link> and the booking terms.</p>
          </Block>
          <div className="mt-4 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
            <Link href="/plans/" className="inline-flex min-h-12 items-center gap-2 rounded-full border border-border bg-card px-6 text-[15px] font-bold text-foreground">See the plans <ArrowRightIcon size={18} /></Link>
            <Link href="/#faq" className="inline-flex min-h-12 items-center px-2 text-[15px] font-bold text-foreground underline decoration-orange-500 decoration-2 underline-offset-4">Quick answers</Link>
          </div>
        </div>
      </div>
      <SiteChrome />
    </>
  );
}
