'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { authClient } from '../../../lib/auth/supabase-auth';
import { getVendorBankState, type VendorBankState } from '../../../lib/vendor/vendor-bank-remote';
import { ClockIcon } from '../../support/icons';
import { BankAccountCard } from '../bank-account-card';

/** Where earnings are paid, drawn as a bank card. Shows the bank, the account name and the last four digits only. */
export function BankCard() {
  const [state, setState] = useState<VendorBankState | null | undefined>(undefined);
  useEffect(() => {
    const client = authClient();
    if (!client) return setState(null);
    void getVendorBankState(client).then((r) => setState(r.ok ? r.data : null));
  }, []);

  const account = state?.account ?? null;
  const pausedUntil = account?.paused_until && Date.parse(account.paused_until) > Date.now() ? account.paused_until : null;
  const inReview = state?.review?.status === 'pending_review';

  return (
    <section aria-labelledby="bank-title" className="space-y-3">
      <h2 id="bank-title" className="text-sm font-extrabold text-foreground">
        Paid to
      </h2>
      {state === undefined ? (
        <div className="aspect-[1.586/1] w-full animate-pulse rounded-[1.5rem] bg-card-muted" aria-busy="true" />
      ) : account ? (
        <>
          <BankAccountCard
            status={pausedUntil ? 'paused' : 'confirmed'}
            bankName={account.bank_name}
            last4={account.last4}
            holderName={account.account_name}
          />
          {pausedUntil ? (
            <p role="status" className="flex gap-2 rounded-xl border border-warning/50 bg-warning/10 p-3 text-xs text-foreground">
              <ClockIcon size={16} className="mt-0.5 shrink-0" />
              <span>
                Payments to you are paused until{' '}
                {new Date(pausedUntil).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' })} because the account was changed.
              </span>
            </p>
          ) : null}
          <Link href="/vendor/account/payout/" className="inline-flex min-h-11 items-center text-sm font-bold text-orange-text">
            Change bank account ›
          </Link>
        </>
      ) : inReview ? (
        <>
          <BankAccountCard status="review" bankName={state?.review?.bank_name} last4={state?.review?.last4} holderName={state?.review?.resolved_name} />
          <p className="text-xs text-muted-foreground">We are checking this account and will tell you the result.</p>
        </>
      ) : (
        <>
          <BankAccountCard status="empty" />
          <Button href="/vendor/account/payout/" className="min-h-11 w-full">
            Add bank account
          </Button>
        </>
      )}
    </section>
  );
}
