'use client';

/**
 * The homepage hero (H22). A looping market video behind a dark wash (poster first; the video loads after the first paint, a
 * smaller file on phones, none for reduced motion or data saver), two slow drifting shapes, the headline rising word by word with
 * an orange line drawn under "the chasing.", the ask box, and the phone. Scrolling moves the words, the phone and the video at
 * different speeds. The trust card overlaps the bottom edge; the category strip follows it.
 */
import Link from './site-link';
import { useEffect, useRef, useState } from 'react';
import { NEUTRAL_COPY, stagedCopy } from '@askalert/core';
import { useStagedFlag } from '../../lib/staged-wording';
import type { Website } from '../../lib/website';
import { AskBox } from './ask-box';
import { HeroPhone } from './hero-phone';
import { useReducedMotion, useSaveData } from './motion';

const LINE_ONE = ['Tell', 'AskAlert', 'what', 'you', 'need.'];
const LINE_TWO = ['It', 'does', 'the', 'chasing.'];
const WORD_GAP_MS = 90;
/** When the last word has risen: the underline starts, then the trust card items appear. */
export const HEADLINE_DONE_MS = (LINE_ONE.length + LINE_TWO.length) * WORD_GAP_MS + 450;

const STAGED_SUBLINE = stagedCopy(true).heroSubline;
/** The words both sub lines start with, up to the last whole word. */
const SHARED_SUBLINE = (() => {
  let i = 0;
  while (i < STAGED_SUBLINE.length && STAGED_SUBLINE[i] === NEUTRAL_COPY.heroSubline[i]) i += 1;
  return STAGED_SUBLINE.slice(0, STAGED_SUBLINE.lastIndexOf(' ', i) + 1);
})();

/** `last`: this group ends the line, so its last word takes no space after it. */
function Words({ words, start, className, last = true }: { words: string[]; start: number; className?: string; last?: boolean }) {
  return (
    <>
      {words.map((word, i) => (
        <span key={word + i} className={`site-word ${className ?? ''}`} style={{ animationDelay: `${(start + i) * WORD_GAP_MS}ms` }}>
          {word}
          {i < words.length - 1 || !last ? '\u00a0' : ''}
        </span>
      ))}
    </>
  );
}

function HeroVideo({ still }: { still: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (still) return undefined;
    const phone = window.matchMedia('(max-width: 767px)').matches;
    const pick = () => setSrc(phone ? '/brand/askalert-header-banner-mobile.webm' : '/brand/askalert-header-banner.mp4');
    // The still picture is there from the start. Playing a video is heavy work for a phone, so there it waits until the page has settled.
    let timer = 0;
    const settle = () => { timer = window.setTimeout(pick, phone ? 5000 : 1200); };
    if (document.readyState === 'complete') settle();
    else window.addEventListener('load', settle, { once: true });
    return () => {
      window.removeEventListener('load', settle);
      window.clearTimeout(timer);
    };
  }, [still]);
  useEffect(() => {
    const video = ref.current;
    if (!video || !src) return;
    video.muted = true;
    void video.play().catch(() => undefined);
  }, [src]);
  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden">
      <div className="absolute inset-0 origin-center [transform:scale(calc(1.04+var(--hero-p,0)*0.08))]">
        {/* The poster is the still picture: it is all a visitor with reduced motion or data saver gets. */}
        <img src="/brand/askalert-images-1.jpg" alt="" width={1600} height={900} fetchPriority="high" decoding="async" className="absolute inset-0 h-full w-full object-cover opacity-45" />
        {src ? (
          <video ref={ref} className="absolute inset-0 h-full w-full object-cover opacity-50 transition-opacity duration-1000" muted loop playsInline autoPlay preload="auto" poster="/brand/askalert-images-1.jpg" aria-hidden tabIndex={-1}>
            {src.endsWith('.webm') ? <source src={src} type="video/webm" /> : null}
            {/* Phones that cannot play the small WebM file fall back to the full MP4. */}
            <source src="/brand/askalert-header-banner.mp4" type="video/mp4" />
          </video>
        ) : null}
      </div>
      <div className="absolute inset-0 bg-[linear-gradient(180deg,color-mix(in_srgb,var(--navy-950)_62%,transparent)_0%,color-mix(in_srgb,var(--navy-950)_70%,transparent)_45%,var(--navy-950)_100%)] lg:bg-[linear-gradient(100deg,color-mix(in_srgb,var(--navy-950)_88%,transparent)_0%,color-mix(in_srgb,var(--navy-950)_62%,transparent)_55%,color-mix(in_srgb,var(--navy-950)_80%,transparent)_100%)]" />
      {/* Two soft glows, as plain gradients: a blur filter this large is slow to draw on a phone. They drift on wide screens only. */}
      <div className="site-drift-a absolute inset-0 bg-[radial-gradient(28rem_28rem_at_8%_32%,color-mix(in_srgb,var(--color-orange-500)_26%,transparent),transparent_70%)]" />
      <div className="site-drift-b absolute inset-0 bg-[radial-gradient(26rem_26rem_at_94%_78%,color-mix(in_srgb,var(--chart-2)_30%,transparent),transparent_70%)]" />
      <div className="absolute inset-0 opacity-[0.07] [background-image:radial-gradient(var(--surface)_1px,transparent_1px)] [background-size:22px_22px] [mask-image:linear-gradient(180deg,black,transparent_75%)]" />
    </div>
  );
}

export function SiteHero({ site, children }: { site: Website | null | undefined; children?: React.ReactNode }) {
  const reduce = useReducedMotion();
  const saveData = useSaveData();
  const flag = useStagedFlag();
  const root = useRef<HTMLElement>(null);

  // Scroll progress through the hero, 0 to 1, as a CSS variable: the words, phone and video read it at their own speeds.
  useEffect(() => {
    const el = root.current;
    if (!el || reduce) return undefined;
    let frame = 0;
    const sync = () => {
      frame = 0;
      const p = Math.min(1, Math.max(0, window.scrollY / Math.max(1, el.offsetHeight)));
      el.style.setProperty('--hero-p', p.toFixed(3));
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(sync);
    };
    sync();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [reduce]);

  // The sub line ends differently when the staged wording is on. The shared words show at once (they are the largest text a visitor
  // waits for); only the ending waits, unseen and keeping its place, until the flag is known.
  const subline = stagedCopy(flag === true).heroSubline;
  const ending = subline.slice(SHARED_SUBLINE.length);

  return (
    <section ref={root} aria-labelledby="hero-title" className="relative isolate overflow-hidden bg-navy-950 pb-36 pt-28 text-surface sm:pb-40 sm:pt-32 lg:min-h-[52rem] lg:pb-48 lg:pt-36">
      <HeroVideo still={reduce || saveData} />
      <div className="relative mx-auto grid w-full max-w-7xl items-center gap-12 px-4 sm:px-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:px-8">
        <div className="[transform:translateY(calc(var(--hero-p,0)*-70px))] [opacity:calc(1-var(--hero-p,0)*1.1)]">
          <p className="site-fade-up inline-flex min-h-9 items-center gap-2 rounded-full border border-surface/15 bg-surface/[0.06] px-3.5 text-[13px] font-semibold text-surface/85 backdrop-blur">
            <span className="site-pulse-dot size-2 rounded-full bg-success" aria-hidden />
            Lagos, Nigeria · Verified vendors
          </p>
          <h1 id="hero-title" className="mt-6 text-[2.6rem] font-extrabold leading-[1.04] tracking-[-0.03em] sm:text-6xl lg:text-[4.6rem]">
            <span className="block"><Words words={LINE_ONE} start={0} /></span>
            <span className="relative mt-1 block text-orange-400">
              <Words words={LINE_TWO.slice(0, 2)} start={LINE_ONE.length} last={false} />
              <span className="relative inline-block">
                <Words words={LINE_TWO.slice(2)} start={LINE_ONE.length + 2} />
                <svg aria-hidden viewBox="0 0 300 16" preserveAspectRatio="none" className="site-underline absolute -bottom-2 left-0 h-3 w-full text-orange-500" style={{ animationDelay: `${HEADLINE_DONE_MS - 200}ms` }}>
                  <path d="M3 11C70 4 180 2 297 8" stroke="currentColor" strokeWidth="5" strokeLinecap="round" fill="none" />
                </svg>
              </span>
            </span>
          </h1>
          <p className="mt-7 max-w-xl text-lg leading-relaxed text-surface/80 sm:text-xl">
            {SHARED_SUBLINE}
            <span className={`transition-opacity duration-500 ${flag === null ? 'opacity-0' : ''}`}>{ending}</span>
          </p>
          <div className="site-fade-up mt-8" style={{ animationDelay: `${HEADLINE_DONE_MS - 150}ms` }}>
            <AskBox site={site} />
            <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
              <Link href="/auth/sign-up/" className="inline-flex min-h-12 items-center justify-center rounded-full border border-surface/30 bg-surface/[0.04] px-6 text-[15px] font-bold text-surface transition hover:border-surface/60 hover:bg-surface/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400">
                Get started
              </Link>
              <p className="text-[15px] text-surface/75">
                Already have an account?{' '}
                <Link href="/auth/sign-in/" className="inline-flex min-h-11 items-center font-bold text-surface underline decoration-orange-400 decoration-2 underline-offset-4 hover:text-orange-400">Sign in</Link>
              </p>
            </div>
          </div>
        </div>
        <div className="hidden justify-center sm:flex [transform:translateY(calc(var(--hero-p,0)*-140px))]">
          <div className="site-float">
            <HeroPhone />
          </div>
        </div>
      </div>
      {children}
    </section>
  );
}
