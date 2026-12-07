'use client';

import Link from 'next/link';
import { cn } from '@askalert/ui';
import { getActivePlan, getPlanBySlug } from '@askalert/core';
import { usePlanStore } from '../../lib/app/plan-store';

export function VendorPlanMenuCard() {
  const { state, planName, fetchError, ready } = usePlanStore();
  const plan = getActivePlan(state) ?? getPlanBySlug('vendor_free');
  const limits = plan?.limits;
  const chatRemaining = Math.max(0, (limits?.chatMessages ?? 0) - state.usage.chatMessages);
  const leadLimit = (limits?.leadAlertsPerMonth ?? 0) + state.bonusLeadAlerts;
  const leadRemaining = Math.max(0, leadLimit - state.usage.leadAlerts);

  return (
    <Link
      href="/vendor/plan/"
      className="mx-2 mb-2 mt-1 block overflow-hidden rounded-xl border border-orange-500/20 bg-orange-500/8 transition hover:bg-orange-500/14"
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1.5">
        <span className="text-[10px] font-black uppercase tracking-widest text-orange-400">Your plan</span>
        <span className="text-xs font-bold text-foreground">{planName}</span>
      </div>
      {fetchError ? (
        <p className="px-3 pb-2 text-[11px] text-warning">{fetchError}</p>
      ) : ready ? (
        <div className="grid grid-cols-2 divide-x divide-border/40 border-t border-border/30">
          <AllowanceMini label="Chat" remaining={chatRemaining} limit={limits?.chatMessages ?? 0} />
          <AllowanceMini label="Leads" remaining={leadRemaining} limit={leadLimit} />
        </div>
      ) : (
        <div className="flex h-8 items-center justify-center border-t border-border/30">
          <div className="size-3.5 animate-spin rounded-full border-2 border-border border-t-orange-500" aria-label="Loading" />
        </div>
      )}
    </Link>
  );
}

function AllowanceMini({ label, remaining, limit }: { label: string; remaining: number; limit: number }) {
  const pct = limit > 0 ? Math.round(((limit - remaining) / limit) * 100) : 0;
  return (
    <div className="px-3 py-2">
      <p className="text-[9px] text-muted-foreground">{label}</p>
      <p className={cn('text-xs font-bold tabular-nums', pct >= 100 ? 'text-warning' : pct >= 80 ? 'text-orange-400' : 'text-foreground')}>
        {remaining} <span className="font-normal text-muted-foreground">/ {limit}</span>
      </p>
    </div>
  );
}
