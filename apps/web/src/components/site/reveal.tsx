'use client';

/**
 * Slides a section up 24 px the first time it comes into view, once. The markup is visible without script: the waiting state is
 * only set after the page has loaded, and only for a section that is still below the fold. Reduced motion: no movement (CSS).
 */
import { useEffect, useRef, type ReactNode } from 'react';

export function Reveal({ children, className, id, as: Tag = 'section', labelledBy }: { children: ReactNode; className?: string; id?: string; as?: 'section' | 'div'; labelledBy?: string }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    if (el.getBoundingClientRect().top < window.innerHeight * 0.9) return undefined;
    el.dataset.reveal = 'waiting';
    const show = () => {
      el.dataset.reveal = 'shown';
      io.disconnect();
      window.removeEventListener('scroll', check);
    };
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) show();
    }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });
    // A fast jump (a menu link, a long fling) can pass a section without it ever crossing the line: a section that is in view
    // or already above it is always shown, so nothing stays blank.
    const check = () => {
      if (el.getBoundingClientRect().top < window.innerHeight) show();
    };
    io.observe(el);
    window.addEventListener('scroll', check, { passive: true });
    return () => {
      io.disconnect();
      window.removeEventListener('scroll', check);
    };
  }, []);
  return (
    <Tag ref={ref as never} id={id} aria-labelledby={labelledBy} className={className}>
      {children}
    </Tag>
  );
}

/** The heading block every homepage section uses: small orange eyebrow, a large title, an optional line under it. */
export function SectionHead({ id, eyebrow, title, lead, center = false, tone = 'light' }: { id: string; eyebrow?: string; title: string; lead?: ReactNode; center?: boolean; tone?: 'light' | 'dark' }) {
  return (
    <header className={center ? 'mx-auto max-w-2xl text-center' : 'max-w-2xl'}>
      {eyebrow ? <p className={`text-xs font-extrabold uppercase tracking-[0.2em] ${tone === 'dark' ? 'text-orange-400' : 'text-orange-text'}`}>{eyebrow}</p> : null}
      <h2 id={id} className={`mt-3 text-balance text-3xl font-extrabold tracking-tight sm:text-[2.6rem] sm:leading-[1.1] ${tone === 'dark' ? 'text-surface' : 'text-foreground'}`}>{title}</h2>
      {lead ? <p className={`mt-4 text-pretty text-base sm:text-lg ${tone === 'dark' ? 'text-surface/75' : 'text-muted-foreground'}`}>{lead}</p> : null}
    </header>
  );
}
