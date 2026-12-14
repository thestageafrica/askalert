'use client';

import { money, type BookingPlan } from '../../lib/app/booking-plan';
import { quoteChanges, type QuoteChange } from '../../lib/app/job-quote';

function changeText(c: QuoteChange): string {
  if (c.kind === 'added') return `Added: ${c.name} ${money(c.amount_minor)}`;
  if (c.kind === 'removed') return `Removed: ${c.name} ${money(c.amount_minor)}`;
  return `${c.name}: ${money(c.from_minor)} is now ${money(c.amount_minor)}`;
}

/** The itemised job price, what changed since the last version, and what is left to pay. */
export function JobQuoteCard({ plan }: { plan: BookingPlan }) {
  const quote = plan.job_quote;
  if (!quote) return null;
  const previous = quote.previous ?? null;
  const changes = previous ? quoteChanges(previous.items, quote.items) : [];
  const noteChanged = previous !== null && (previous.note ?? '') !== (quote.note ?? '');
  const credit = plan.credited_fee_minor ?? 0;
  return (
    <section className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <h2 className="text-xs font-bold uppercase tracking-wide text-orange-text">
        {quote.status === 'accepted' ? 'Accepted price' : quote.version > 1 ? `Job price, version ${quote.version}` : 'Job price'}
      </h2>
      <ul className="mt-3 divide-y divide-border/60 text-sm">
        {quote.items.map((item, i) => (
          <li key={`${item.name}-${i}`} className="flex justify-between gap-3 py-2">
            <span className="min-w-0 break-words text-foreground">{item.name}</span>
            <span className="shrink-0 tabular-nums text-foreground">{money(item.amount_minor)}</span>
          </li>
        ))}
      </ul>
      <dl className="mt-1 space-y-1 border-t border-border pt-2 text-sm">
        <div className="flex justify-between font-extrabold text-foreground">
          <dt>Total</dt>
          <dd className="tabular-nums">{money(quote.total_minor)}</dd>
        </div>
        {credit > 0 ? (
          <>
            <div className="flex justify-between text-muted-foreground">
              <dt>Inspection fee already paid</dt>
              <dd className="tabular-nums">−{money(credit)}</dd>
            </div>
            <div className="flex justify-between font-semibold text-foreground">
              <dt>Balance</dt>
              <dd className="tabular-nums">{money(plan.balance_minor)}</dd>
            </div>
          </>
        ) : null}
      </dl>
      {quote.note ? (
        <p className="mt-3 whitespace-pre-line break-words rounded-2xl bg-card-muted px-3 py-2 text-sm text-foreground">{quote.note}</p>
      ) : null}
      {quote.change_note ? (
        <p className="mt-3 break-words text-sm text-muted-foreground">
          {plan.caller_role === 'vendor' ? 'The buyer asked' : 'You asked'}: “{quote.change_note}”
        </p>
      ) : null}
      {previous ? (
        <div className="mt-3 rounded-2xl border border-orange-500/40 bg-orange-500/10 px-3 py-2 text-sm text-foreground">
          <p className="font-semibold">
            Job price change since version {previous.version}: {money(previous.total_minor)} is now {money(quote.total_minor)}
          </p>
          <ul className="mt-1 space-y-0.5">
            {changes.map((c, i) => (
              <li key={i} className="break-words">{changeText(c)}</li>
            ))}
            {noteChanged ? <li>The note was edited.</li> : null}
            {changes.length === 0 && !noteChanged ? <li>No lines changed.</li> : null}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
