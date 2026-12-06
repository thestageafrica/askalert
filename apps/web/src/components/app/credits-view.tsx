'use client';

import { formatNaira } from '@askalert/payments/browser';
import { Button } from '@askalert/ui';
import { AppHeader } from './app-header';
import { usePlanStore } from '../../lib/app/plan-store';

export function CreditsView({ mode = 'buyer' }: { mode?: 'buyer' | 'vendor' }) {
  const { walletBalanceMinor, creditPackMinor, buyCreditPack, usingMockFallback, planName } =
    usePlanStore();
  const planHref = mode === 'vendor' ? '/vendor/plan/' : '/app/plan/';

  return (
    <div>
      <AppHeader title="Credits" subtitle="Spend credits when your monthly allowance runs out." />
      <div className="space-y-4 px-4 pt-2">
        {usingMockFallback ? (
          <p className="rounded-2xl border border-border/60 bg-card-muted px-3 py-2 text-sm text-muted-foreground">
            Demo credits only. Connect Supabase for the live ledger.
          </p>
        ) : null}

        <section className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-orange-text">Balance</p>
          <p className="mt-2 text-3xl font-extrabold text-foreground">
            {formatNaira({ amountKobo: walletBalanceMinor, currency: 'NGN' })}
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            Plan: {planName}. Costs show in credits, never in tokens.
          </p>
          <Button type="button" className="mt-4 min-h-11 w-full" onClick={() => buyCreditPack()}>
            Top up{' '}
            {formatNaira({ amountKobo: creditPackMinor, currency: 'NGN' })}
          </Button>
          <Button href={planHref} variant="secondary" className="mt-2 min-h-11 w-full">
            Your plan
          </Button>
        </section>
      </div>
    </div>
  );
}
