'use client';

import { useState, type ReactNode } from 'react';
import { formatNairaInput, parseNairaInput } from '@askalert/payments/browser';
import { Button, Input } from '@askalert/ui';
import { money } from '../../lib/app/booking-plan';
import { readQuoteRows, type JobQuoteItem, type QuoteRow } from '../../lib/app/job-quote';
import { DEFAULT_VALID_HOURS, readValidHours, type QuoteSubmission } from '../../lib/app/quote-lines';

type Props = {
  /** Rows to start from. Without any, one empty row: a single price is one line. */
  initialItems?: JobQuoteItem[] | null;
  initialNote?: string;
  initialValidHours?: number;
  /** Booking details have no validity of their own; the lead page does. */
  showValidity?: boolean;
  submitLabel: string;
  busy: boolean;
  /** Shown under the total, for example how the vendor would be paid for it. */
  underTotal?: (totalMinor: number) => ReactNode;
  onSubmit: (submission: QuoteSubmission) => void;
  onCancel?: () => void;
};

/** The one quote composer: Item and Price rows, Add item, a note, the total and how long it stands. */
export function QuoteComposer({
  initialItems,
  initialNote = '',
  initialValidHours = DEFAULT_VALID_HOURS,
  showValidity = false,
  submitLabel,
  busy,
  underTotal,
  onSubmit,
  onCancel,
}: Props) {
  const [rows, setRows] = useState<QuoteRow[]>(() =>
    initialItems && initialItems.length > 0
      ? initialItems.map((i) => ({ name: i.name, amount: formatNairaInput(i.amount_minor) }))
      : [{ name: '', amount: '' }],
  );
  const [note, setNote] = useState(initialNote);
  const [hours, setHours] = useState(String(initialValidHours));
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
    const valid = showValidity ? readValidHours(hours) : ({ ok: true, hours: DEFAULT_VALID_HOURS } as const);
    if (!valid.ok) {
      setError(valid.error);
      return;
    }
    setError(null);
    onSubmit({ items: read.items, note: note.trim(), validHours: valid.hours });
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
      {showValidity ? (
        <Input label="Valid for (hours)" inputMode="numeric" value={hours} maxLength={4} onChange={(e) => setHours(e.target.value.replace(/\D/g, ''))} />
      ) : null}
      <p className="text-xs text-muted-foreground">Phone numbers, email addresses and links are hidden.</p>
      <p className="flex justify-between border-t border-border pt-2 text-sm font-extrabold text-foreground">
        <span>Total</span>
        <span className="tabular-nums">{money(total)}</span>
      </p>
      {underTotal?.(total)}
      {error ? (
        <p role="alert" className="text-sm font-medium text-danger">{error}</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="min-h-11 flex-1" disabled={busy} loading={busy} onClick={send}>
          {submitLabel}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </div>
  );
}
