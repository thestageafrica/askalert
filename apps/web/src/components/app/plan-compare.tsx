'use client';

/** The plan cards and the 1 to 6 month choice. Used in the app and on the public pages, so both say the same thing. */
import type { ReactNode } from 'react';
import { formatNaira } from '@askalert/payments/browser';
import { cn } from '@askalert/ui';
import { featureRows, termPrice, type HubPlan, type PlanDiscount } from '../../lib/app/plan-hub';

const naira = (minor: number) => formatNaira({ amountKobo: minor, currency: 'NGN' });

export function PlanCompare({
  mode,
  plans,
  discounts,
  months,
  onMonths,
  currentId = null,
  action,
}: {
  mode: 'buyer' | 'vendor';
  plans: HubPlan[];
  discounts: PlanDiscount[];
  months: number;
  onMonths: (months: number) => void;
  currentId?: string | null;
  action: (plan: HubPlan) => ReactNode;
}) {
  const pct = discounts.find((d) => d.months === months)?.pct ?? 0;
  return (
    <div className="space-y-3">
      {plans.some((p) => !p.free) ? (
        <div role="group" aria-label="Months to pay for" className="flex flex-wrap gap-2">
          {discounts.map((d) => (
            <button
              key={d.months}
              type="button"
              aria-pressed={months === d.months}
              onClick={() => onMonths(d.months)}
              className={cn('min-h-11 rounded-full border px-3 text-sm font-bold', months === d.months ? 'border-orange-500 bg-orange-500/10 text-foreground' : 'border-border text-muted-foreground')}
            >
              {d.months} {d.months === 1 ? 'month' : 'months'}
              {d.pct > 0 ? <span className="ml-1 text-xs text-orange-text">Save {d.pct}%</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        {plans.map((plan) => {
          const isCurrent = plan.id === currentId;
          const total = termPrice(plan.price_minor, months, pct);
          return (
            <article key={plan.id} className={cn('flex flex-col rounded-3xl border border-border/60 bg-card p-4', isCurrent && 'border-orange-500')}>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-extrabold text-foreground">{plan.name}</h3>
                {isCurrent ? <span className="rounded-full border border-border px-2 py-0.5 text-xs font-bold text-foreground">Current</span> : null}
                {plan.badge ? <span className="rounded-full bg-orange-500/10 px-2 py-0.5 text-xs font-bold text-orange-text">{plan.badge}</span> : null}
              </div>
              <p className="text-sm text-muted-foreground">{plan.description}</p>
              <p className="mt-2 text-2xl font-extrabold text-foreground">{plan.free ? 'Free' : naira(Math.round(total / months / 100) * 100)}<span className="text-sm font-normal text-muted-foreground">{plan.free ? '' : ' a month'}</span></p>
              {plan.free || months === 1 ? null : <p className="text-xs text-muted-foreground">{naira(total)} for {months} months</p>}
              <dl className="mt-3 divide-y divide-border/50 text-sm">
                {featureRows(mode, plan).map((row) => (
                  <div key={row.label} className="flex justify-between gap-3 py-1.5"><dt className="text-muted-foreground">{row.label}</dt><dd className="font-bold text-foreground">{row.value}</dd></div>
                ))}
              </dl>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                {plan.bullets.map((b) => <li key={b}>{b}</li>)}
              </ul>
              <div className="mt-auto">{action(plan)}</div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
