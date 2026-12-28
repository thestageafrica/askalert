'use client';

import { Suspense, useCallback, useState } from 'react';
import { PayoutsView } from '../../components/payments/payouts-view';
import { BankReviewDesk } from '../../components/payments/bank-review-desk';
import { ReleaseQueue } from '../../components/payments/release-queue';
import { ReconciliationPanel } from '../../components/payments/reconciliation-panel';
import { useAdminStore } from '../../lib/admin-store';
import { LoadingRows, PageHeader, StatGrid, StatTile } from '../../components/admin-ui';

const SECTIONS = [
  { href: '#release-queue', label: 'To release' },
  { href: '#reconciliation', label: 'Provider settlements' },
  { href: '#bank-reviews', label: 'Account checks' },
  { href: '#payout-ledger', label: 'Ledger' },
] as const;

export default function PayoutsPage() {
  // New bank accounts are checked by super admin and operations.
  const finance = useAdminStore().role === 'finance';
  const [queue, setQueue] = useState<{ ready: number; frozen: number; failed: number } | null>(null);
  const [differences, setDifferences] = useState<number | null>(null);
  const [accounts, setAccounts] = useState<number | null>(null);
  const [ledgerTotal, setLedgerTotal] = useState<number | null>(null);
  const onCounts = useCallback((c: { ready: number; frozen: number; failed: number }) => setQueue(c), []);
  const onDifferences = useCallback((n: number) => setDifferences(n), []);
  const onAccounts = useCallback((n: number) => setAccounts(n), []);
  const onTotal = useCallback((n: number) => setLedgerTotal(n), []);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Money"
        title="Payouts"
        description="Release vendor payouts, match them to provider settlements and check new bank accounts."
      />
      <StatGrid className="lg:grid-cols-5">
        <StatTile label="Ready to release" value={queue?.ready ?? 0} loading={queue === null} tone={queue?.ready ? 'warning' : 'neutral'} />
        <StatTile label="Stopped by an issue" value={queue?.frozen ?? 0} loading={queue === null} tone={queue?.frozen ? 'danger' : 'neutral'} />
        <StatTile label="Failed" value={queue?.failed ?? 0} loading={queue === null} tone={queue?.failed ? 'danger' : 'neutral'} />
        <StatTile label="Different amounts" value={differences ?? 0} loading={differences === null} tone={differences ? 'danger' : 'neutral'} />
        {finance ? null : <StatTile label="Accounts to check" value={accounts ?? 0} loading={accounts === null} tone={accounts ? 'warning' : 'neutral'} hint={ledgerTotal === null ? undefined : `${ledgerTotal} ledger rows`} />}
      </StatGrid>
      <nav aria-label="On this page" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 aa-scroll">
        {SECTIONS.filter((s) => !finance || s.href !== '#bank-reviews').map((s) => (
          <a
            key={s.href}
            href={s.href}
            className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-border bg-card px-4 text-sm font-bold hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          >
            {s.label}
          </a>
        ))}
      </nav>
      <Suspense fallback={<LoadingRows rows={2} />}>
        <ReleaseQueue onCounts={onCounts} />
      </Suspense>
      <ReconciliationPanel onDifferences={onDifferences} />
      {finance ? null : <BankReviewDesk onCount={onAccounts} />}
      <Suspense fallback={<LoadingRows rows={3} />}>
        <PayoutsView onTotal={onTotal} />
      </Suspense>
    </div>
  );
}
