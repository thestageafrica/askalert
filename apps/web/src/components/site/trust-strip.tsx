'use client';

/**
 * The trust card that overlaps the bottom of the hero, and the strip of open categories under it.
 * The five items keep the owner's wording exactly. "You choose payout timing" shows only while the staged wording is on (and not
 * before the flag is known). The claims that the app cannot back yet are listed in docs/LEGAL_WORDING_NEEDED.md (H22).
 */
import { useEffect, useState } from 'react';
import { cn } from '@askalert/ui';
import { useSiteCategories } from '../../lib/site-categories';
import { useStagedFlag } from '../../lib/staged-wording';
import { whatsappDigits, whatsappLink, type Website } from '../../lib/website';
import { BadgeCheckIcon, CategoryIcon, GiftIcon, LockIcon, PinIcon, SlidersIcon } from './icons';
import { HEADLINE_DONE_MS } from './hero';
import { useReducedMotion } from './motion';

const ITEMS = [
  { key: 'free', label: 'Free to ask', Icon: GiftIcon },
  { key: 'live', label: 'Live in Lagos', Icon: PinIcon },
  { key: 'verified', label: 'Verified vendors only', Icon: BadgeCheckIcon },
  { key: 'timing', label: 'You choose payout timing', Icon: SlidersIcon },
  { key: 'private', label: 'Private until payment', Icon: LockIcon },
] as const;

export function TrustCard() {
  const staged = useStagedFlag() === true;
  const items = ITEMS.filter((i) => i.key !== 'timing' || staged);
  return (
    <div className="relative z-10 mx-auto -mt-24 w-full max-w-6xl px-4 sm:-mt-28 sm:px-6 lg:px-8">
      <ul aria-label="Why people use AskAlert" className={cn('grid grid-cols-2 gap-x-3 gap-y-5 rounded-[1.75rem] border border-border/70 bg-card p-5 shadow-[0_30px_80px_-40px_color-mix(in_srgb,var(--navy-950)_70%,transparent)] sm:p-7 md:gap-4', items.length === 5 ? 'md:grid-cols-5' : 'md:grid-cols-4')}>
        {items.map(({ key, label, Icon }, i) => (
          <li key={key} className={cn('site-fade-up flex items-center gap-3 md:flex-col md:text-center', items.length % 2 === 1 && i === items.length - 1 && 'col-span-2 justify-center md:col-span-1')} style={{ animationDelay: `${HEADLINE_DONE_MS + 150 + i * 120}ms` }}>
            <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-orange-500/12 text-orange-text ring-1 ring-orange-500/20">
              <Icon size={22} />
            </span>
            <span className="text-[15px] font-bold leading-tight text-foreground">{label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CategoryMarquee({ site }: { site: Website | null | undefined }) {
  const open = useSiteCategories().filter((c) => c.open);
  const reduce = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const digits = whatsappDigits(site);
  useEffect(() => {
    if (!paused) return undefined;
    const t = window.setTimeout(() => setPaused(false), 4000);
    return () => window.clearTimeout(t);
  }, [paused]);
  if (!open.length) return null;

  const chip = (slug: string, name: string, hidden: boolean) => (
    <a
      key={(hidden ? 'b-' : 'a-') + slug}
      href={whatsappLink(digits, `Hi AskAlert, I need help with ${name}`)}
      target="_blank"
      rel="noopener noreferrer"
      aria-hidden={hidden || undefined}
      tabIndex={hidden ? -1 : undefined}
      className="inline-flex min-h-12 shrink-0 items-center gap-2.5 rounded-full border border-border bg-card px-4 text-[15px] font-semibold text-foreground shadow-sm transition hover:-translate-y-0.5 hover:border-orange-500/60 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
    >
      <span aria-hidden className="text-orange-text"><CategoryIcon slug={slug} size={20} /></span>
      {name}
    </a>
  );

  return (
    <div className="mx-auto mt-10 w-full max-w-7xl">
      <p className="flex items-center justify-center gap-2.5 px-4 text-center text-sm font-bold text-foreground">
        <span aria-hidden className="site-pulse-dot size-2.5 rounded-full bg-success" />
        Ask now in Lagos, Nigeria · tap a category
      </p>
      {reduce ? (
        <div className="mt-4 flex snap-x gap-3 overflow-x-auto px-4 pb-3 [scrollbar-width:none] sm:px-6">{open.map((c) => <span key={c.slug} className="snap-start">{chip(c.slug, c.name, false)}</span>)}</div>
      ) : (
        <div
          className="site-marquee-wrap relative mt-4 overflow-hidden py-1 [mask-image:linear-gradient(90deg,transparent,black_8%,black_92%,transparent)]"
          data-paused={paused ? 'true' : 'false'}
          onTouchStart={() => setPaused(true)}
        >
          <div className="site-marquee flex w-max gap-3 pr-3" style={{ ['--marquee-duration' as string]: `${Math.max(24, open.length * 5)}s` }}>
            {open.map((c) => chip(c.slug, c.name, false))}
            {open.map((c) => chip(c.slug, c.name, true))}
          </div>
        </div>
      )}
    </div>
  );
}
