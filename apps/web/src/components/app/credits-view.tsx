'use client';

import { useEffect, useState } from 'react';
import { formatNaira } from '@askalert/payments/browser';
import { Button, Skeleton } from '@askalert/ui';
import { AppHeader } from './app-header';
import { CreditPackPicker } from './credit-pack-picker';
import { authClient } from '../../lib/auth/supabase-auth';
import { createPaymentInvoice } from '../../lib/checkout-remote';
import { fetchPacks, startingPack, type CreditPacks } from '../../lib/app/credit-packs';
import { useFeatureSwitches } from '../../lib/app/feature-switches';
import { usePlanStore } from '../../lib/app/plan-store';
import { navigateStatic } from '../../lib/app/static-nav';

export function CreditsView({ mode = 'buyer' }: { mode?: 'buyer' | 'vendor' }) {
  const { walletBalanceMinor, creditPackMinor, completePurchase, usingMockFallback, planName } = usePlanStore();
  const planHref = mode === 'vendor' ? '/vendor/plan/' : '/app/plan/';
  const usageHref = mode === 'vendor' ? '/vendor/usage/' : '/app/usage/';
  const switches = useFeatureSwitches();
  const [packs, setPacks] = useState<CreditPacks | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void fetchPacks(mode).then((found) => {
      setPacks(found);
      setChosen(startingPack(found.packs));
    });
  }, [mode]);

  // Every top-up is paid for at the checkout; the credits arrive when the payment is verified.
  const topUp = async () => {
    if (usingMockFallback) {
      await completePurchase('credit_pack');
      return;
    }
    const client = authClient();
    if (!client) {
      setError('Connect your account to continue.');
      return;
    }
    setBusy(true);
    setError(null);
    const made = await createPaymentInvoice(client, 'credit_topup', packs?.on && chosen ? { pack_id: chosen } : {}, mode);
    setBusy(false);
    if (made.ok) navigateStatic(`/checkout/?id=${encodeURIComponent(made.paymentId)}`);
    else setError(made.error);
  };

  const price = packs?.on ? packs.packs.find((p) => p.id === chosen)?.price_minor : creditPackMinor;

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
          <p className="text-xs font-semibold uppercase tracking-wide text-orange-text">{mode === 'vendor' ? 'Vendor balance' : 'Balance'}</p>
          <p className="mt-2 text-3xl font-extrabold text-foreground">
            {formatNaira({ amountKobo: walletBalanceMinor, currency: 'NGN' })}
          </p>
          <p className="mt-2 text-sm text-muted-foreground">
            Plan: {planName}. Costs show in credits, never in tokens.
          </p>
          <div className="mt-4 space-y-3">
            {packs === null ? (
              <Skeleton className="h-11 w-full" />
            ) : (
              <>
                {packs.on ? <CreditPackPicker packs={packs.packs} chosen={chosen} vatAdded={packs.vat_added} onChoose={setChosen} /> : null}
                <Button type="button" className="min-h-11 w-full" loading={busy} disabled={price === undefined} onClick={() => void topUp()}>
                  Top up{price === undefined ? '' : ` ${formatNaira({ amountKobo: price, currency: 'NGN' })}`}
                </Button>
              </>
            )}
            {error ? <p role="alert" className="text-sm font-semibold text-notice-danger-text">{error}</p> : null}
            <Button href={planHref} variant="secondary" className="min-h-11 w-full">
              Your plan
            </Button>
            {switches?.usage_history ? (
              <Button href={usageHref} variant="ghost" className="min-h-11 w-full">
                {mode === 'vendor' ? 'Vendor usage' : 'Buyer usage'}
              </Button>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}
