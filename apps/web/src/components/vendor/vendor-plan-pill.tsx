'use client';

import Link from 'next/link';
import { cn } from '@askalert/ui';
import { usePlanStore } from '../../lib/app/plan-store';
import { useVendorPlanAllowances } from '../../lib/vendor/use-vendor-plan-allowances';

export function VendorPlanMenuCard() {
  const { planName, fetchError, ready } = usePlanStore();
  const { chatRemaining, chatLimit, chatLabel, chatCovered, leadRemaining, leadLimit, leadLabel } =
    useVendorPlanAllowances();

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
          <AllowanceMini label="Chat" remaining={chatRemaining} limit={chatLimit} label2={chatLabel} covered={chatCovered} />
          <AllowanceMini label="Leads" remaining={leadRemaining} limit={leadLimit} label2={leadLabel} />
        </div>
      ) : (
        <div className="flex h-8 items-center justify-center border-t border-border/30">
          <div className="size-3.5 animate-spin rounded-full border-2 border-border border-t-orange-500" aria-label="Loading" />
        </div>
      )}
    </Link>
  );
}

function AllowanceMini({
  label,
  remaining,
  limit,
  label2,
  covered = false,
}: {
  label: string;
  remaining: number;
  limit: number;
  label2: string;
  covered?: boolean;
}) {
  const pct = !covered && limit > 0 ? Math.round(((limit - remaining) / limit) * 100) : 0;
  return (
    <div className="px-3 py-2">
      <p className="text-[9px] text-muted-foreground">{label}</p>
      <p
        className={cn(
          'text-xs font-bold tabular-nums',
          pct >= 100 ? 'text-warning' : pct >= 80 ? 'text-orange-400' : 'text-foreground',
        )}
        title={label2}
      >
        {remaining} <span className="font-normal text-muted-foreground">/ {limit}</span>
      </p>
    </div>
  );
}
