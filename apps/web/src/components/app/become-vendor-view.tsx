'use client';

import Link from 'next/link';
import { Button } from '@askalert/ui';
import { useMode } from '../../lib/auth/mode-provider';
import { useCategories } from '../../lib/use-categories';
import { HomeHero, homeCard } from './home-parts';
import { MenuIcon, type MenuIconName } from './menu-parts';

const FORM = '/vendor/onboarding/';

// Only what the app does today. No customer numbers, no promised income, and no commission rate: buyers read this page too.
const BEFORE = ['You post every day and wait for a DM.', 'People ask "how much?" and disappear.', 'You pay for adverts that reach the wrong area.', 'You chase customers for your money.'];
const WITH = ['Requests that match your service come to you.', 'You see the job, area and date before you reply.', 'You are matched by area, so you skip the wrong ones.', 'The buyer pays on AskAlert, and you follow every payment in Earnings.'];

const STEPS = [
  { title: 'Tell us what you do', text: 'Pick your services, your areas and your usual prices.' },
  { title: 'Get verified', text: 'Send your ID and documents. Our team checks each one.' },
  { title: 'Receive matched requests', text: 'We alert you on WhatsApp and in the app when a buyer needs you.' },
  { title: 'Send your price and work', text: 'The buyer compares offers and picks. You do the job and get paid to your bank account.' },
] as const;

const GAINS: { icon: MenuIconName; title: string; text: string }[] = [
  { icon: 'leads', title: 'Buyers who are ready', text: 'Every lead starts with a person who has told us what they need, where and when.' },
  { icon: 'legal', title: 'A badge that opens doors', text: 'Buyers see that your identity was checked. That matters when you are going into someone’s home.' },
  { icon: 'chat', title: 'Work from WhatsApp', text: 'Read the request, ask questions and reply from the app you already use all day.' },
  { icon: 'quote', title: 'You set your price', text: 'Nobody fixes it for you. You decide what to charge and which jobs to take.' },
  { icon: 'person', title: 'A profile that sells for you', text: 'Show photos of past work. Ratings from real jobs build up in one place.' },
  { icon: 'money', title: 'Clear records', text: 'See each job, each payment and your receipts without searching through old chats.' },
];

const NEEDS = ['A valid ID (NIN or BVN)', 'Your phone, for a photo of your face', 'Photos of your past work', 'A bank account in your name or business name', 'CAC number, if your business is registered'];

const QUESTIONS = [
  { q: 'Does it cost anything to join?', a: 'No. Creating your vendor profile and getting verified is free. There are paid plans if you later want more leads each month.' },
  { q: 'How does AskAlert make money?', a: 'We take a commission when a buyer pays you through AskAlert, and we sell plans and credit. Your Earnings page shows every charge and what you receive.' },
  { q: 'My business is not registered. Can I join?', a: 'Yes. You can join as an individual with your ID. If you have a CAC registration, add it.' },
  { q: 'Can I still use AskAlert as a buyer?', a: 'Yes. You keep one account. Once you are approved, a Buyer and Vendor button appears in your menu.' },
  { q: 'Where do you work now?', a: 'We are starting in Lekki and Victoria Island, Lagos.' },
];

export function BecomeVendorView() {
  const { vendorCta } = useMode();
  const { categories } = useCategories();
  const next = vendorCta.kind === 'become'
    ? { href: FORM, label: 'Start my vendor profile' }
    : { href: '/vendor/', label: vendorCta.kind === 'pending' ? 'See my application' : 'Go to vendor side' };
  const services = categories.filter((c) => c.status === 'live' || c.status === 'pilot').slice(0, 12);

  return (
    <div className="space-y-10 pb-8 lg:space-y-16">
      <HomeHero image="/brand/askalert-images-2.jpg" flip className="-mx-4 rounded-b-3xl px-4 pb-8 pt-8 lg:mx-0 lg:rounded-3xl lg:px-12 lg:py-20">
        <p className="text-sm font-bold text-orange-400">AskAlert for vendors</p>
        <h1 className="mt-2 max-w-[16ch] text-balance text-4xl font-extrabold leading-[1.08] tracking-tight lg:text-6xl">Your next customer is already asking.</h1>
        <p className="mt-4 max-w-md text-base leading-relaxed text-surface/90 lg:text-lg">People in Lekki and Victoria Island tell us what they need. We bring you the requests that fit your work. You send your price.</p>
        <div className="mt-6 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <Button href={next.href} size="lg" className="min-h-12">{next.label}</Button>
          <p className="text-sm font-semibold text-surface/85">Free to join</p>
        </div>
      </HomeHero>

      <section aria-labelledby="bv-change" className="space-y-4">
        <h2 id="bv-change" className="max-w-[24ch] text-balance text-2xl font-extrabold tracking-tight lg:text-4xl">You are good at your work. Finding customers should not be a second job.</h2>
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:gap-5">
          <div className="rounded-3xl border border-border/60 bg-card-muted p-5 lg:p-7">
            <h3 className="text-base font-extrabold text-muted-foreground">Finding work alone</h3>
            <ul className="mt-4 space-y-3">
              {BEFORE.map((line) => <li key={line} className="flex gap-3 text-sm leading-relaxed text-muted-foreground lg:text-base"><span aria-hidden className="mt-2.5 h-0.5 w-4 shrink-0 rounded-full bg-muted-foreground/60" />{line}</li>)}
            </ul>
          </div>
          <div className="rounded-3xl bg-navy-950 p-5 text-surface shadow-lg lg:p-7">
            <h3 className="text-base font-extrabold text-orange-400">With AskAlert</h3>
            <ul className="mt-4 space-y-3">
              {WITH.map((line) => <li key={line} className="flex gap-3 text-sm font-semibold leading-relaxed lg:text-base"><span className="mt-0.5 text-orange-400"><MenuIcon name="check" /></span>{line}</li>)}
            </ul>
          </div>
        </div>
      </section>

      <section aria-labelledby="bv-steps">
        <h2 id="bv-steps" className="text-2xl font-extrabold tracking-tight lg:text-4xl">From sign-up to paid work</h2>
        <ol className="mt-5 grid grid-cols-1 lg:grid-cols-4 lg:gap-6">
          {STEPS.map((step, index) => (
            <li key={step.title} className="relative flex gap-4 pb-7 last:pb-0 lg:flex-col lg:gap-3 lg:pb-0">
              {index < STEPS.length - 1 ? <span aria-hidden className="absolute bottom-0 left-[1.4rem] top-12 w-0.5 bg-orange-500/30 lg:hidden" /> : null}
              <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-orange-500 text-lg font-extrabold text-navy-900">{index + 1}</span>
              <div>
                <h3 className="text-base font-extrabold lg:text-lg">{step.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground lg:text-base">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="bv-gains">
        <h2 id="bv-gains" className="text-2xl font-extrabold tracking-tight lg:text-4xl">What you get</h2>
        <ul className={`${homeCard} mt-5 grid grid-cols-1 overflow-hidden sm:grid-cols-2 lg:grid-cols-3`}>
          {GAINS.map((gain) => (
            <li key={gain.title} className="flex gap-4 border-b border-border/50 p-5 last:border-b-0 lg:flex-col lg:p-7">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-orange-500/12 text-orange-text"><MenuIcon name={gain.icon} size={22} /></span>
              <div>
                <h3 className="font-extrabold">{gain.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{gain.text}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="bv-who">
        <h2 id="bv-who" className="text-2xl font-extrabold tracking-tight lg:text-4xl">Who it is for</h2>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground lg:text-base">One person with a toolbox or a company with a team. If you serve Lekki or Victoria Island, there is a place for you.</p>
        <ul className="mt-4 flex flex-wrap gap-2">
          {services.map((service) => <li key={service.slug} className="rounded-full border border-border bg-card px-4 py-2 text-sm font-bold">{service.name}</li>)}
        </ul>
      </section>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:items-start lg:gap-10">
        <section aria-labelledby="bv-needs" className={`${homeCard} p-5 lg:p-7`}>
          <h2 id="bv-needs" className="text-xl font-extrabold tracking-tight">Have these ready</h2>
          <ul className="mt-4 space-y-3">
            {NEEDS.map((need) => <li key={need} className="flex gap-3 text-sm font-semibold leading-relaxed"><span className="text-orange-text"><MenuIcon name="check" /></span>{need}</li>)}
          </ul>
          <p className="mt-4 text-sm leading-relaxed text-muted-foreground">Some services ask for one more document. The form tells you which. Buyers never see your ID.</p>
        </section>
        <section aria-labelledby="bv-questions">
          <h2 id="bv-questions" className="text-xl font-extrabold tracking-tight lg:text-2xl">Questions vendors ask</h2>
          <div className="mt-3 divide-y divide-border/60">
            {QUESTIONS.map((item) => (
              <details key={item.q} className="group">
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-lg text-base font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 [&::-webkit-details-marker]:hidden">
                  {item.q}<span aria-hidden className="text-xl text-orange-text transition group-open:rotate-45 motion-reduce:transition-none">+</span>
                </summary>
                <p className="pb-4 text-sm leading-relaxed text-muted-foreground lg:text-base">{item.a}</p>
              </details>
            ))}
          </div>
        </section>
      </div>

      <section aria-labelledby="bv-start" className="rounded-3xl bg-orange-500 p-6 text-navy-900 lg:flex lg:items-center lg:justify-between lg:gap-8 lg:p-10">
        <div>
          <h2 id="bv-start" className="text-balance text-2xl font-extrabold tracking-tight lg:text-4xl">Let the next request find you.</h2>
          <p className="mt-2 text-base font-semibold">Set up your profile now. Our team checks it, then your leads open.</p>
        </div>
        <Link href={next.href} className="mt-5 inline-flex min-h-12 items-center justify-center rounded-full bg-navy-950 px-7 text-base font-extrabold text-surface transition hover:bg-navy-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-950 focus-visible:ring-offset-2 focus-visible:ring-offset-orange-500 lg:mt-0 lg:shrink-0">{next.label}</Link>
      </section>
    </div>
  );
}
