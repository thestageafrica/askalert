'use client';

/** Live plan cards for signed-out visitors: the in-app compare cards with sign-up links instead of a purchase. */
import { useState } from 'react';
import { formatNaira } from '@askalert/payments/browser';
import { Button } from '@askalert/ui';
import type { PublicPlans } from '../../lib/public-plans';
import { getWhatsAppUrl } from '../../lib/site';
import { PlanCompare } from '../app/plan-compare';

export function PublicPlanCards({ mode, plans, onRetry }: { mode: 'buyer' | 'vendor'; plans: PublicPlans | null | 'loading'; onRetry: () => void }) {
  const [months, setMonths] = useState(1);

  if (plans === 'loading') {
    return (
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2" aria-busy="true" aria-label="Loading plans">
        <div className="h-72 animate-pulse rounded-3xl bg-card-muted" />
        <div className="h-72 animate-pulse rounded-3xl bg-card-muted" />
      </div>
    );
  }
  if (!plans) {
    return (
      <div className="space-y-3" role="status">
        <p className="text-sm text-muted-foreground">The plans did not load in time. Check your connection and try again.</p>
        <Button type="button" className="min-h-11" onClick={onRetry}>Try again</Button>
      </div>
    );
  }

  const list = plans[mode];
  const notes = [
    mode === 'buyer' && plans.extra_request_minor
      ? `After your allowance, each extra request costs ${formatNaira({ amountKobo: plans.extra_request_minor, currency: 'NGN' })} from your credit.`
      : null,
    list.some((p) => !p.free)
      ? `Plans do not renew automatically.${plans.vat_added_pct ? ` ${plans.vat_added_pct}% VAT is added at checkout.` : ''} A payment processing fee is shown before you pay.`
      : null,
  ].filter((line): line is string => line !== null);

  return (
    <>
      <PlanCompare
        mode={mode}
        plans={list}
        discounts={plans.discounts}
        months={months}
        onMonths={setMonths}
        action={(plan) =>
          !plan.free ? (
            <Button href={mode === 'vendor' ? '/vendor/plan/' : '/app/plan/'} className="mt-4 min-h-11 w-full">Choose {plan.name}</Button>
          ) : mode === 'vendor' ? (
            <Button href={getWhatsAppUrl('Hi AskAlert, I want to join as a vendor.')} target="_blank" rel="noopener noreferrer" variant="secondary" className="mt-4 min-h-11 w-full">Join as a vendor</Button>
          ) : (
            <Button href="/app" variant="secondary" className="mt-4 min-h-11 w-full">Start free</Button>
          )
        }
      />
      {notes.map((line) => <p key={line} className="mt-3 text-sm text-muted-foreground">{line}</p>)}
    </>
  );
}
