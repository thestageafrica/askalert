'use client';

import { useEffect, useState } from 'react';
import { Badge, Button, cn } from '@askalert/ui';
import { visitWhen } from '@askalert/core';
import { authClient } from '../../lib/auth/supabase-auth';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { fetchQuoteCard, localQuoteCard, type QuoteCardData } from '../../lib/app/quote-card';
import type { Quote } from '../../lib/app/types';
import { readBreakdownLines } from '../../lib/app/quote-lines';
import { money } from '../../lib/app/booking-plan';

const chip = 'rounded-full bg-card-muted px-3 py-1 text-xs font-semibold';

/**
 * One quote. Type tag, price block and button text follow the quote type from the server's
 * quote card; an inspection fee is never shown as the price of the service.
 */
export function QuoteCard({
  quote,
  disabled,
  onBook,
  chosen = false,
}: {
  quote: Quote;
  disabled: boolean;
  onBook: (quote: Quote) => void;
  /** The quote the buyer chose: shown as "Your quote" with no button. The pay step is the Next step card above. */
  chosen?: boolean;
}) {
  const [card, setCard] = useState<QuoteCardData>(() => localQuoteCard(quote));
  const [showItems, setShowItems] = useState(false);
  const lines = quote.quoteKind === 'inspection_offer' ? [] : readBreakdownLines(quote.breakdown);

  useEffect(() => {
    const client = authClient();
    if (!client || !webSupabaseEnabled()) return;
    let cancelled = false;
    void fetchQuoteCard(client, quote.id).then((c) => {
      if (!cancelled && c) setCard(c);
    });
    return () => {
      cancelled = true;
    };
  }, [quote.id]);

  const inspection = card.quote_type === 'inspection_first';
  const offeredVisit = inspection && typeof quote.breakdown?.visitAt === 'string' ? visitWhen(quote.breakdown.visitAt) : null;
  return (
    <article
      className={cn(
        'rounded-[1.5rem] border bg-card p-4 shadow-sm',
        quote.recommended ? 'border-orange-500/40 bg-gradient-to-br from-orange-500/10 to-card' : 'border-border/70',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-base font-extrabold text-foreground">{quote.vendorAlias}</p>
          <p className="mt-1 text-sm text-muted-foreground">{card.earliest_availability ?? quote.availability}</p>
        </div>
        <span className="shrink-0 rounded-full bg-navy-950/10 px-3 py-1 text-xs font-bold text-foreground">{card.type_tag}</span>
      </div>

      <div className="mt-3">
        {inspection ? (
          <>
            <p className="text-base font-extrabold text-foreground">{card.inspection_text}</p>
            <p className="text-sm text-muted-foreground">{card.job_price_text}</p>
            {offeredVisit ? <p className="mt-1 text-sm font-semibold text-foreground">Visit: {offeredVisit}</p> : null}
          </>
        ) : (
          <p className="text-base font-extrabold text-foreground">{card.price_text}</p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {quote.verified ? <Badge variant="verified" /> : null}
        <span className={chip}>{quote.rating != null ? `${quote.rating.toFixed(1)} rating` : 'No ratings yet'}</span>
        {quote.responseTimeMinutes != null ? (
          <span className={chip}>
            {quote.responseTimeMinutes < 60 ? `${quote.responseTimeMinutes} min reply` : `${Math.round(quote.responseTimeMinutes / 60)} hr reply`}
          </span>
        ) : null}
        {card.includes_materials ? <span className={chip}>Materials included</span> : null}
        {card.includes_transport ? <span className={chip}>Transport included</span> : null}
        {(quote.revision ?? 1) > 1 ? <span className="rounded-full bg-orange-500/15 px-3 py-1 text-xs font-bold text-orange-text">Updated</span> : null}
        {quote.recommended ? (
          <span className="rounded-full bg-orange-500 px-3 py-1 text-xs font-bold text-navy-900">Recommended</span>
        ) : null}
      </div>
      {lines.length > 1 ? (
        <div className="mt-3">
          <button type="button" aria-expanded={showItems} onClick={() => setShowItems((v) => !v)} className="min-h-11 text-sm font-semibold text-orange-text underline">
            {showItems ? 'Hide items' : 'See items'}
          </button>
          {showItems ? (
            <ul className="divide-y divide-border/60 text-sm">
              {lines.map((line, i) => (
                <li key={`${line.name}-${i}`} className="flex justify-between gap-3 py-1.5">
                  <span className="min-w-0 break-words">{line.name}</span>
                  <span className="shrink-0 tabular-nums">{money(line.amount_minor)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {card.conditions ? (
        <p className="mt-3 text-sm text-foreground">
          <span className="font-semibold">Vendor&apos;s terms: </span>
          {card.conditions}
        </p>
      ) : null}
      {quote.reason ? <p className="mt-3 text-sm text-muted-foreground">{quote.reason}</p> : null}

      {chosen ? null : (
        <Button className="mt-4 min-h-11 w-full" disabled={disabled} onClick={() => onBook(quote)}>
          {disabled ? 'Not chosen' : card.button_text}
        </Button>
      )}
    </article>
  );
}
