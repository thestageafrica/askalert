'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { authClient } from '../../../lib/auth/supabase-auth';
import { getVendorBankState, type VendorBankState } from '../../../lib/vendor/vendor-bank-remote';
import { CheckIcon, ClockIcon, WalletIcon } from '../../support/icons';

/** Where earnings are paid. Shows the bank and the last four digits only. */
export function BankCard() {
  const [state, setState] = useState<VendorBankState | null | undefined>(undefined);
  useEffect(() => {
    const client = authClient();
    if (!client) return setState(null);
    void getVendorBankState(client).then((r) => setState(r.ok ? r.data : null));
  }, []);

  const account = state?.account ?? null;
  const pausedUntil = account?.paused_until && Date.parse(account.paused_until) > Date.now() ? account.paused_until : null;
  return (
    <section aria-labelledby="bank-title" className="rounded-[1.5rem] border border-border/70 bg-card p-5 shadow-sm">
      <div className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-xl bg-card-muted text-foreground">
          <WalletIcon size={20} />
        </span>
        <h2 id="bank-title" className="text-sm font-extrabold text-foreground">
          Paid to
        </h2>
      </div>
      {state === undefined ? (
        <div className="mt-4 h-14 animate-pulse rounded-xl bg-card-muted" aria-busy="true" />
      ) : account ? (
        <>
          <p className="mt-4 text-base font-extrabold text-foreground">{account.bank_name}</p>
          <p className="text-sm tabular-nums text-muted-foreground">Account ending {account.last4}</p>
          <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-success/15 px-2.5 py-1 text-[11px] font-bold text-foreground">
            <CheckIcon size={14} className="text-success" /> Confirmed
          </p>
          {pausedUntil ? (
            <p role="status" className="mt-3 flex gap-2 rounded-xl border border-warning/50 bg-warning/10 p-3 text-xs text-foreground">
              <ClockIcon size={16} className="mt-0.5 shrink-0" />
              <span>
                Payments to you are paused until{' '}
                {new Date(pausedUntil).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' })} because the account was changed.
              </span>
            </p>
          ) : null}
          <Link href="/vendor/account/payout/" className="mt-3 inline-flex min-h-11 items-center text-sm font-bold text-orange-text">
            Change bank account ›
          </Link>
        </>
      ) : (
        <>
          <p className="mt-4 text-sm text-muted-foreground">Add your bank account so we know where to send what you earn.</p>
          <Button href="/vendor/account/payout/" className="mt-3 min-h-11 w-full">
            Add bank account
          </Button>
        </>
      )}
    </section>
  );
}
