'use client';

import { useState } from 'react';
import { formatNairaInput, parseNairaInput } from '@askalert/payments/browser';
import { Button, Input } from '@askalert/ui';
import { money } from '../../lib/app/booking-plan';
import { readQuoteRows, type JobQuote, type JobQuoteItem, type QuoteRow } from '../../lib/app/job-quote';

type Props = {
  /** The version being edited, or null for the first price. */
  quote: JobQuote | null;
  busy: boolean;
  onSend: (items: JobQuoteItem[], note: string) => void;
};

/** One line per item with its price, a note to the buyer, and the total before sending. */
export function JobQuoteForm({ quote, busy, onSend }: Props) {
  const [rows, setRows] = useState<QuoteRow[]>(() =>
    quote
      ? quote.items.map((i) => ({ name: i.name, amount: formatNairaInput(i.amount_minor) }))
      : [{ name: '', amount: '' }],
  );
  const [note, setNote] = useState(quote?.note ?? '');
  const [error, setError] = useState<string | null>(null);

  const total = rows.reduce((sum, r) => sum + (parseNairaInput(r.amount) ?? 0), 0);
  const change = (index: number, patch: Partial<QuoteRow>) =>
    setRows((all) => all.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  const send = () => {
    const read = readQuoteRows(rows, parseNairaInput);
    if (!read.ok) {
      setError(read.error);
      return;
    }
    setError(null);
    onSend(read.items, note.trim());
  };

  return (
    <div className="space-y-3">
      {rows.map((row, i) => (
        <div key={i} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Input label={i === 0 ? 'Item' : undefined} aria-label={`Item ${i + 1}`} value={row.name} maxLength={80} onChange={(e) => change(i, { name: e.target.value })} />
          </div>
          <div className="w-28 shrink-0">
            <Input
              label={i === 0 ? 'Price (₦)' : undefined}
              aria-label={`Price of item ${i + 1} in naira`}
              inputMode="decimal"
              value={row.amount}
              onChange={(e) => change(i, { amount: e.target.value.replace(/[^\d.,]/g, '') })}
            />
          </div>
          <button
            type="button"
            aria-label={`Remove item ${i + 1}`}
            disabled={rows.length === 1}
            onClick={() => setRows((all) => all.filter((_, x) => x !== i))}
            className="min-h-11 min-w-11 shrink-0 rounded-full border border-border text-lg text-muted-foreground disabled:opacity-40"
          >
            ×
          </button>
        </div>
      ))}
      <Button type="button" variant="secondary" className="min-h-11 w-full" disabled={rows.length >= 30} onClick={() => setRows((all) => [...all, { name: '', amount: '' }])}>
        Add item
      </Button>
      <Input label="Additional note to buyer (optional)" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
      <p className="text-xs text-muted-foreground">Phone numbers, email addresses and links are hidden.</p>
      <p className="flex justify-between border-t border-border pt-2 text-sm font-extrabold text-foreground">
        <span>Total</span>
        <span className="tabular-nums">{money(total)}</span>
      </p>
      {error ? (
        <p role="alert" className="text-sm font-medium text-danger">{error}</p>
      ) : null}
      <Button type="button" className="min-h-11 w-full" disabled={busy} loading={busy} onClick={send}>
        {quote ? 'Send new price' : 'Send'}
      </Button>
    </div>
  );
}
