'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { cn } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import { fetchMyPlanState } from '../../lib/app/plan-remote';
import { money } from '../../lib/app/usage';

/** Both wallets side by side. The vendor one is read only for someone who is a vendor. */
export function WalletBalances({ vendor }: { vendor: boolean }) {
  const [balances, setBalances] = useState<{ label: string; href: string; minor: number }[]>([]);
  useEffect(() => {
    const client = authClient();
    if (!client) return;
    const wallets = [{ mode: 'buyer' as const, label: 'Buyer credit', href: '/app/credits/' }];
    const wanted = vendor ? [...wallets, { mode: 'vendor' as const, label: 'Vendor credit', href: '/vendor/credits/' }] : wallets;
    void Promise.all(wanted.map(async (w) => {
      const state = await fetchMyPlanState(client, w.mode).catch(() => null);
      return state ? { label: w.label, href: w.href, minor: state.walletBalanceMinor } : null;
    })).then((found) => setBalances(found.filter((b) => b !== null)));
  }, [vendor]);

  if (balances.length === 0) return null;
  return (
    <div className={cn('grid gap-2', balances.length > 1 ? 'grid-cols-2' : 'grid-cols-1')}>
      {balances.map((b) => (
        <Link key={b.label} href={b.href} className="flex min-h-16 flex-col justify-center rounded-2xl border border-border/60 bg-card px-4 shadow-sm transition hover:border-orange-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
          <span className="text-xs font-semibold text-muted-foreground">{b.label}</span>
          <span className="text-lg font-extrabold tabular-nums text-foreground">{money(b.minor)}</span>
        </Link>
      ))}
    </div>
  );
}
