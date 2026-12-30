'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { visitWhen } from '@askalert/core';
import { authClient } from '../../lib/auth/supabase-auth';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { fetchQuoteCard, localQuoteCard, type QuoteCardData } from '../../lib/app/quote-card';
import type { Quote } from '../../lib/app/types';
import type { VendorCardData } from '../../lib/app/vendor-cards';
import { readBreakdownLines } from '../../lib/app/quote-lines';
import { money } from '../../lib/app/booking-plan';
import { VendorCard } from '../vendor-card/vendor-card';

const chip = 'rounded-full bg-card-muted px-3 py-1 text-xs font-semibold';

/** Until the server's card arrives: only the name, with nothing claimed. */
export const plainCard = (quote: Quote): VendorCardData => ({
  vendor_id: quote.vendorId ?? '', name: quote.vendorAlias, avatar_url: null, checked: { identity: false, business: false },
  rating: { count: 0, stars: null, average: null, is_new: true }, jobs_done: 0, areas: [], reply_minutes: null, open_today: false, pitch: null, work_photos: 0, work_cover: null,
  saved: false, shortlisted: false,
});

/** This vendor's own price and terms. An inspection fee is never shown as the price of the service. */
export function QuoteTerms({ quote }: { quote: Quote }) {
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
    // An updated quote keeps its id and gets a new revision.
  }, [quote.id, quote.revision]);

  const inspection = card.quote_type === 'inspection_first';
  const offeredVisit = inspection && typeof quote.breakdown?.visitAt === 'string' ? visitWhen(quote.breakdown.visitAt) : null;
  return (
    <div className="mt-3 rounded-2xl bg-card-muted/60 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-lg font-extrabold text-foreground">{inspection ? card.inspection_text : card.price_text}</p>
          {inspection ? <p className="text-sm text-muted-foreground">{card.job_price_text}</p> : null}
        </div>
        <span className="shrink-0 rounded-full bg-card px-3 py-1 text-xs font-bold text-foreground">{card.type_tag}</span>
      </div>
      <p className="mt-1 text-sm text-foreground">{offeredVisit ? `Visit: ${offeredVisit}` : (card.earliest_availability ?? quote.availability)}</p>
      {card.includes_materials || card.includes_transport || (quote.revision ?? 1) > 1 ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {card.includes_materials ? <span className={chip}>Materials included</span> : null}
          {card.includes_transport ? <span className={chip}>Transport included</span> : null}
          {(quote.revision ?? 1) > 1 ? <span className="rounded-full bg-orange-500/15 px-3 py-1 text-xs font-bold text-orange-text">Updated</span> : null}
        </div>
      ) : null}
      {lines.length > 1 ? (
        <div>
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
      {card.conditions ? <p className="mt-2 text-sm text-foreground"><span className="font-semibold">Vendor&apos;s terms: </span>{card.conditions}</p> : null}
      {quote.reason ? <p className="mt-2 break-words text-sm text-muted-foreground">{quote.reason}</p> : null}
    </div>
  );
}

/** One quote: the vendor's card with their price in it. */
export function QuoteCard({ quote, vendor, actions, onSave, disabled = false, disabledLabel = 'Not chosen' }: {
  quote: Quote;
  vendor?: VendorCardData;
  actions?: ReactNode;
  onSave?: (on: boolean) => void;
  /** A quote the buyer did not choose, or one on a request that has ended. */
  disabled?: boolean;
  disabledLabel?: string;
}) {
  return (
    <VendorCard card={vendor ?? plainCard(quote)} link={Boolean(vendor)} onSave={vendor ? onSave : undefined} highlight={vendor?.shortlisted}
      actions={disabled ? <p className="flex min-h-11 items-center justify-center rounded-full bg-card-muted px-4 text-sm font-bold text-muted-foreground">{disabledLabel}</p> : actions}>
      <QuoteTerms quote={quote} />
    </VendorCard>
  );
}
