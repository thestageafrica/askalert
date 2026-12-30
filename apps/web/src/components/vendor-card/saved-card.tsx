'use client';

import { Button, cn } from '@askalert/ui';
import { checkedLabel, ratingText, replyText, type VendorCardData } from '../../lib/app/vendor-cards';
import { firstWord, offeredServices } from '../../lib/app/ask-vendor';
import { Avatar } from '../app/avatar';
import { vendorHref } from './vendor-card';

const MOST = 3;

/** One saved vendor: who they are, what they offer, and one main button. */
export function SavedCard({ card, onRemove, action }: { card: VendorCardData; onRemove: () => void; /** The main button, or why there is none. */ action: { label: string; href?: string; onClick?: () => void; loading?: boolean; disabled?: boolean } | { closed: string } }) {
  const checked = checkedLabel(card);
  const facts = [ratingText(card.rating), card.jobs_done > 0 ? `${card.jobs_done} ${card.jobs_done === 1 ? 'job' : 'jobs'} done` : null, checked].filter(Boolean);
  const where = [card.areas.slice(0, 2).join(', ') || null, replyText(card.reply_minutes), card.open_today ? 'Open today' : null].filter(Boolean);
  const offers = offeredServices(card.offers ?? {}).flatMap((c) => c.services.map((s) => s.name));
  const closed = 'closed' in action;
  return (
    <article aria-label={card.name} className="flex h-full flex-col rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <div className={cn('flex items-start gap-3', closed && 'opacity-70')}>
        <Avatar name={card.name} photoUrl={card.avatar_url} size="lg" />
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-base font-extrabold text-foreground">{card.name}</h3>
          <p className="mt-0.5 text-sm text-foreground">{facts.join(' · ')}</p>
          {where.length > 0 ? <p className="mt-0.5 text-sm text-muted-foreground">{where.join(' · ')}</p> : null}
        </div>
        <button type="button" onClick={onRemove} aria-label={`Remove ${card.name} from saved vendors`} className="-mr-2 -mt-2 flex size-11 shrink-0 items-center justify-center rounded-full text-2xl leading-none text-orange-text transition hover:bg-card-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
          <span aria-hidden>♥</span>
        </button>
      </div>
      {offers.length > 0 ? <p className="mt-3 text-sm text-muted-foreground">Offers: {offers.slice(0, MOST).join(', ')}{offers.length > MOST ? ` and ${offers.length - MOST} more` : ''}</p> : null}
      <div className="mt-auto pt-4">
        {closed ? <p className="mb-2 rounded-2xl bg-card-muted px-4 py-3 text-center text-sm font-bold text-muted-foreground">{action.closed}</p> : null}
        <div className={closed ? '' : 'flex flex-wrap gap-2 [&>*]:flex-1 [&>*]:whitespace-nowrap'}>
          {closed ? null : action.href
            ? <Button href={action.href} className="min-h-11 px-3">{action.label}</Button>
            : <Button type="button" className="min-h-11 px-3" loading={action.loading} disabled={action.disabled} onClick={action.onClick}>{action.label}</Button>}
          {closed && card.can_ask === false ? null : <Button href={vendorHref(card.vendor_id)} variant="secondary" className={cn('min-h-11 px-2 text-sm', closed && 'w-full')}>Work and ratings</Button>}
        </div>
      </div>
      <span className="sr-only">{closed ? '' : `Asks ${firstWord(card.name)} only`}</span>
    </article>
  );
}
