'use client';

import { useRefundRules, type RefundRulesTarget } from '../../lib/app/refund-rules';

/** The refund rules, shown above the button that pays. The words and figures come from the server. */
export function RefundRules({ target }: { target: RefundRulesTarget | null }) {
  const state = useRefundRules(target);
  if (state.status === 'none') return null;
  return (
    <section aria-label="Refunds and cancellations" className="rounded-2xl border border-border bg-card p-4 text-left text-sm">
      <p className="font-bold text-foreground">Refunds and cancellations</p>
      {state.status === 'loading' ? <p className="mt-2 text-muted-foreground">Loading the refund rules…</p> : null}
      {state.status === 'failed' ? (
        <p className="mt-2 text-muted-foreground">We could not load the refund rules. Read the Terms before you pay.</p>
      ) : null}
      {state.status === 'ready' ? (
        <>
          <ul className="mt-2 list-disc space-y-1 pl-4 text-muted-foreground">
            {state.rules.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
          {state.vatNote ? <p className="mt-2 text-muted-foreground">{state.vatNote}</p> : null}
        </>
      ) : null}
      <a href="/terms/" className="mt-2 inline-flex min-h-11 items-center font-semibold text-foreground underline underline-offset-2">
        Read the Terms
      </a>
    </section>
  );
}
