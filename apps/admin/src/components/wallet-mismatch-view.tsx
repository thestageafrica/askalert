'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { adminRpc } from '../lib/admin-rpc';
import { useAdminStore } from '../lib/admin-store';
import { walletMismatchSchema, type WalletMismatches } from '../lib/cost-reports';
import { formatNairaFromKobo } from '../lib/format-naira';
import { mayOpenPage } from '../lib/roles';
import { adminBrowserClient } from '../lib/supabase-browser';
import { EmptyState, LoadingRows, Notice, PageHeader } from './admin-ui';

export function WalletMismatchList({ rows, linked }: { rows: WalletMismatches; linked: boolean }) {
  if (rows.length === 0) return <EmptyState title="Every wallet adds up" description="Each balance equals the sum of its movements." />;
  return (
    <ul className="space-y-2">
      {rows.map((w) => (
        <li key={`${w.user_id}:${w.mode}`} className="space-y-1 rounded-xl border border-border bg-card p-3 text-sm">
          <p className="break-all font-mono text-xs">{w.user_id}</p>
          <p className="font-semibold">{w.mode === 'buyer' ? 'Buyer' : 'Vendor'} wallet: out by {formatNairaFromKobo(w.balance_minor - w.ledger_minor)}</p>
          <p className="text-muted-foreground">Balance {formatNairaFromKobo(w.balance_minor)}, movements add up to {formatNairaFromKobo(w.ledger_minor)}.</p>
          {linked ? <Link href={`/users/detail/?id=${encodeURIComponent(w.user_id)}`} className="inline-flex min-h-11 items-center font-semibold underline">Open the user page</Link> : null}
        </li>
      ))}
    </ul>
  );
}

export function WalletMismatchView() {
  const { role } = useAdminStore();
  const [rows, setRows] = useState<WalletMismatches | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const client = adminBrowserClient();
    if (!client) return setFailed(true);
    void adminRpc(client, 'admin_wallet_mismatches').then((res) => {
      const parsed = walletMismatchSchema.safeParse(res.data);
      setFailed(!parsed.success);
      if (parsed.success) setRows(parsed.data);
    });
  }, []);
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Money" title="Wallet check" description="Wallets whose balance is not the sum of their movements. This page changes nothing, and each look is recorded in the audit log." />
      {failed ? <Notice tone="warning">Could not read this list. It is for a super admin or finance.</Notice> : null}
      {rows ? <WalletMismatchList rows={rows} linked={mayOpenPage(role, '/users/detail')} /> : failed ? null : <LoadingRows rows={3} label="Checking wallets" />}
    </div>
  );
}
