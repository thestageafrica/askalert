'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { cn } from '@askalert/ui';
import { areaText, checkedLabel, ratingText, replyText, softMarks, type VendorCardData } from '../../lib/app/vendor-cards';
import { Avatar } from '../app/avatar';
import { Stars } from '../app/stars';

const chip = 'inline-flex min-h-7 items-center rounded-full bg-card-muted px-2.5 text-xs font-semibold text-foreground';
export const vendorHref = (vendorId: string): string => `/app/vendor/?id=${encodeURIComponent(vendorId)}`;

export function RatingLine({ rating, className }: { rating: VendorCardData['rating']; className?: string }) {
  return (
    <p className={cn('flex flex-wrap items-center gap-1.5 text-sm text-foreground', className)}>
      {rating.stars !== null ? <Stars tenths={Math.round(rating.stars * 10)} /> : null}
      <span className={rating.is_new ? 'text-muted-foreground' : 'font-bold'}>{ratingText(rating)}</span>
    </p>
  );
}

/**
 * One vendor, the same everywhere: the request page, compare, saved vendors, the vendor page and the vendor's own preview.
 * It shows only what the server says is true; a price is the caller's to add, for its own quote.
 */
export function VendorCard({ card, children, actions, onSave, link = true, highlight = false }: {
  card: VendorCardData;
  /** The quote, between the facts and the buttons. */
  children?: ReactNode;
  actions?: ReactNode;
  onSave?: (on: boolean) => void;
  /** False on the vendor's own page and preview. */
  link?: boolean;
  highlight?: boolean;
}) {
  const checked = checkedLabel(card);
  const area = areaText(card);
  const reply = replyText(card.reply_minutes);
  return (
    <article className={cn('flex h-full flex-col rounded-[1.5rem] border bg-card p-4 shadow-sm', highlight ? 'border-orange-500/60' : 'border-border/70')}>
      <div className="flex items-start gap-3">
        <Avatar name={card.name} photoUrl={card.avatar_url} size="lg" />
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-base font-extrabold text-foreground">
            {link ? <Link href={vendorHref(card.vendor_id)} className="rounded underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">{card.name}</Link> : card.name}
          </h3>
          <RatingLine rating={card.rating} className="mt-0.5" />
        </div>
        {onSave ? (
          <button type="button" aria-pressed={card.saved} aria-label={card.saved ? `Remove ${card.name} from saved vendors` : `Save ${card.name} for next time`} onClick={() => onSave(!card.saved)}
            className={cn('flex size-11 shrink-0 items-center justify-center rounded-full text-2xl leading-none transition hover:bg-card-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', card.saved ? 'text-orange-text' : 'text-muted-foreground')}>
            <span aria-hidden>{card.saved ? '♥' : '♡'}</span>
          </button>
        ) : null}
      </div>
      <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="About this vendor">
        {checked ? <li className={cn(chip, 'bg-success/15')}><span aria-hidden className="mr-1">✓</span>{checked}</li> : null}
        {card.jobs_done > 0 ? <li className={chip}>{card.jobs_done} {card.jobs_done === 1 ? 'job' : 'jobs'} done</li> : null}
        {area ? <li className={chip}>{area}</li> : null}
        {reply ? <li className={chip}>{reply}</li> : null}
        {card.open_today ? <li className={chip}>Open today</li> : null}
      </ul>
      {card.pitch ? <p className="mt-3 line-clamp-3 text-sm text-muted-foreground">{softMarks(card.pitch)}</p> : null}
      {children}
      {actions ? <div className="mt-auto space-y-2 pt-4">{actions}</div> : null}
    </article>
  );
}

export function VendorCardSkeleton() {
  return (
    <div aria-hidden className="space-y-3 rounded-[1.5rem] border border-border/70 bg-card p-4">
      <div className="flex gap-3">
        <div className="size-11 rounded-2xl bg-card-muted motion-safe:animate-pulse" />
        <div className="flex-1 space-y-2">
          <div className="h-4 w-2/3 rounded bg-card-muted motion-safe:animate-pulse" />
          <div className="h-3 w-1/3 rounded bg-card-muted motion-safe:animate-pulse" />
        </div>
      </div>
      <div className="h-7 w-full rounded-full bg-card-muted motion-safe:animate-pulse" />
      <div className="h-11 w-full rounded-full bg-card-muted motion-safe:animate-pulse" />
    </div>
  );
}
