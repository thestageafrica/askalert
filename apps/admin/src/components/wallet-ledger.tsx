'use client';

import { useEffect, useState } from 'react';
import { adminRpc } from '../lib/admin-rpc';
import { formatNairaFromKobo } from '../lib/format-naira';
import { walletLedgerSchema, type WalletLedger } from '../lib/phase14';
import { adminBrowserClient } from '../lib/supabase-browser';

/** The movements of one wallet. Opening it is recorded. */
export function WalletLedgerList({ userId, mode }: { userId: string; mode: 'buyer' | 'vendor' }) {
  const [open, setOpen] = useState(false);
  const [ledger, setLedger] = useState<WalletLedger | null>(null);

  useEffect(() => {
    setLedger(null);
    const client = adminBrowserClient();
    if (!open || !client) return;
    void adminRpc(client, 'admin_wallet_ledger', { p_user_id: userId, p_mode: mode }).then((res) => {
      const parsed = walletLedgerSchema.safeParse(res.data);
      setLedger(parsed.success ? parsed.data : { balance_minor: 0, rows: [] });
    });
  }, [open, userId, mode]);

  return (
    <details className="rounded-xl border border-border p-3" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold capitalize">{mode} wallet ledger</summary>
      {ledger === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : ledger.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No movements.</p>
      ) : (
        <ul className="space-y-1 text-xs">
          {ledger.rows.map((row) => (
            <li key={row.id} className="flex flex-wrap justify-between gap-2 border-t border-border py-1">
              <span>{new Date(row.created_at).toLocaleString('en-NG', { timeZone: 'Africa/Lagos' })} · {row.entry_type} · {row.reason}{row.staff_id ? ` · staff ${row.staff_id.slice(0, 8)}` : ''}</span>
              <span className="tabular-nums font-semibold">{formatNairaFromKobo(row.amount_credits)} → {formatNairaFromKobo(row.balance_after)}</span>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
