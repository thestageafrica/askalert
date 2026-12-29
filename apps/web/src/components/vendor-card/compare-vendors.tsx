'use client';

import { Button, Sheet } from '@askalert/ui';
import { checkedLabel, ratingText, replyText, type VendorCardData } from '../../lib/app/vendor-cards';
import { localQuoteCard } from '../../lib/app/quote-card';
import type { Quote } from '../../lib/app/types';

/** Up to three vendors side by side. Each column is one vendor's own quote. */
export function CompareVendors({ quotes, cards, open, onClose, onSelect }: {
  quotes: readonly Quote[];
  cards: ReadonlyMap<string, VendorCardData>;
  open: boolean;
  onClose: () => void;
  onSelect: (quote: Quote) => void;
}) {
  const columns = quotes.map((quote) => ({ quote, terms: localQuoteCard(quote), card: quote.vendorId ? cards.get(quote.vendorId) : undefined }));
  type Column = (typeof columns)[number];
  const yes = (value: boolean | null | undefined) => (value ? 'Yes' : 'Not stated');
  const rows: Array<[string, (c: Column) => string]> = [
    ['Price', (c) => c.terms.price_text ?? c.terms.inspection_text ?? ''],
    ['When', (c) => c.terms.earliest_availability ?? c.quote.availability],
    ['Rating', (c) => (c.card ? ratingText(c.card.rating) : 'New on AskAlert')],
    ['Jobs done', (c) => String(c.card?.jobs_done ?? 0)],
    ['Checked', (c) => (c.card && checkedLabel(c.card)) || 'Not yet'],
    ['Replies', (c) => replyText(c.card?.reply_minutes ?? null) ?? 'Not known yet'],
    ['Materials', (c) => yes(c.terms.includes_materials)],
    ['Transport', (c) => yes(c.terms.includes_transport)],
    ['Work photos', (c) => String(c.card?.work_photos ?? 0)],
  ];
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())} title="Compare vendors">
      <div className="overflow-x-auto pb-4" tabIndex={0} role="region" aria-label="Comparison, scroll sideways for more">
        <table className="w-full min-w-[30rem] table-fixed text-left text-sm">
          <thead>
            <tr>
              <th scope="col" className="w-24 p-2"><span className="sr-only">What</span></th>
              {columns.map((c) => <th key={c.quote.id} scope="col" className="break-words p-2 font-extrabold text-foreground">{c.quote.vendorAlias}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, read]) => (
              <tr key={label} className="border-t border-border/60 align-top">
                <th scope="row" className="p-2 text-xs font-semibold text-muted-foreground">{label}</th>
                {columns.map((c) => <td key={c.quote.id} className="break-words p-2 text-foreground">{read(c)}</td>)}
              </tr>
            ))}
            <tr className="border-t border-border/60">
              <td />
              {columns.map((c) => (
                <td key={c.quote.id} className="p-2">
                  <Button type="button" className="min-h-11 w-full" onClick={() => onSelect(c.quote)}>Select<span className="sr-only"> {c.quote.vendorAlias}</span></Button>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </Sheet>
  );
}
