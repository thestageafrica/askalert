'use client';

import { useEffect, useState } from 'react';
import type { AdminRpcClient } from '@askalert/db';
import { Button } from '@askalert/ui';
import { fetchAdminPayouts, type AdminPayoutRow } from '../../lib/payments-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { formatNairaFromKobo } from '../../lib/format-naira';

function rpcClient(): AdminRpcClient | null {
  return adminBrowserClient() as unknown as AdminRpcClient | null;
}

export function PayoutsView() {
  const [rows, setRows] = useState<AdminPayoutRow[]>([]);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState<string | null>(null);

  useEffect(() => {
    const client = rpcClient();
    if (!client) return;
    void fetchAdminPayouts(client, filter).then((result) => {
      setRows(result.rows);
      setTotal(result.total);
    });
  }, [filter]);

  return (
    <div className="space-y-6">
      <header className="rounded-[1.75rem] border border-border/60 bg-card p-6">
        <h1 className="text-3xl font-extrabold tracking-tight">Payouts</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Vendor share ledger from DIRECT_SPLIT charges. {total} rows.
        </p>
      </header>
      <div className="flex flex-wrap gap-2">
        {[null, 'pending', 'processing', 'paid', 'failed'].map((value) => (
          <Button
            key={value ?? 'all'}
            type="button"
            variant={filter === value ? 'primary' : 'ghost'}
            className="min-h-11"
            onClick={() => setFilter(value)}
          >
            {value ?? 'All'}
          </Button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No payouts yet.</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-sm"
            >
              <div>
                <p className="font-semibold">
                  {formatNairaFromKobo(row.amount_minor)} · {row.status}
                </p>
                <p className="text-xs text-muted-foreground">
                  Vendor {row.vendor_profile_id.slice(0, 8)}…
                  {row.failure_reason ? ` · ${row.failure_reason}` : ''}
                </p>
              </div>
              <p className="text-xs text-muted-foreground">
                {new Date(row.created_at).toLocaleString('en-NG')}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
