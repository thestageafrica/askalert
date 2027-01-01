import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@askalert/ui';

/** The panel every home section sits in, in both modes. */
export const homeCard = 'rounded-3xl border border-border/60 bg-card shadow-sm';
export const homeRow = 'flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-border/60 bg-card px-4 py-3 transition hover:border-orange-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

export function HomeHeading({ id, title, note, href, link = 'See all' }: { id: string; title: string; note?: string; href?: string; link?: string }) {
  return (
    <div className="mb-3 flex min-h-11 items-center justify-between gap-3">
      <div>
        <h2 id={id} className="text-base font-extrabold tracking-tight text-foreground lg:text-lg">{title}</h2>
        {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      </div>
      {href ? <Link href={href} className="inline-flex min-h-11 shrink-0 items-center text-sm font-bold text-orange-text">{link}</Link> : null}
    </div>
  );
}

/** How much of something is used or done. */
export function HomeMeter({ percent, label, done = false }: { percent: number; label: string; done?: boolean }) {
  const value = Math.min(100, Math.max(0, Math.round(percent)));
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-border/70">
      <div className={cn('h-full rounded-full transition-all duration-500 motion-reduce:transition-none', done ? 'bg-success' : 'bg-orange-500')} style={{ width: `${value}%` }} />
    </div>
  );
}

export function greeting(hour: number): string {
  if (hour < 12) return 'Good morning';
  return hour < 17 ? 'Good afternoon' : 'Good evening';
}

/** The dark panel at the top of both home screens. */
export function HomeHero({ image, flip = false, art = false, children, className }: { image?: string; /** Mirrors a photo whose person stands on the left, so the words do not cover them. */ flip?: boolean; /** The soft picture on the right (switch buyer_banner_art, off). Fades out to the left and bottom, so the words keep their contrast. */ art?: boolean; children: ReactNode; className?: string }) {
  return (
    <section className={cn('relative overflow-hidden bg-navy-950 text-surface shadow-lg', className)}>
      {image ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image} alt="" className={`pointer-events-none absolute inset-0 size-full object-cover ${flip ? 'object-[35%_35%]' : 'object-[78%_center]'}${flip ? ' -scale-x-100' : ''}`} />
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-r from-navy-950 via-navy-950/90 to-navy-950/40" />
        </>
      ) : null}
      {art ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/site-shots/banner-bg.webp" alt="" aria-hidden width={600} height={300} loading="lazy" decoding="async" className="pointer-events-none absolute inset-y-0 right-0 h-full w-3/4 object-cover opacity-35 [mask-image:linear-gradient(to_left,black_30%,transparent),linear-gradient(to_top,transparent,black_45%)] [mask-composite:intersect] [-webkit-mask-composite:source-in]" />
      ) : null}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_45%_60%_at_95%_0%,_var(--glow-orange),_transparent_70%)]" />
      <div className="relative">{children}</div>
    </section>
  );
}
