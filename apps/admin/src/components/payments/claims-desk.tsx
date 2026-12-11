'use client';

import { useEffect, useState } from 'react';
import type { AdminRpcClient } from '@askalert/db';
import { Button } from '@askalert/ui';
import {
  fetchAdminClaims,
  resolveAdminClaim,
  type AdminClaimRow,
} from '../../lib/payments-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { ListToolbar, textMatches, useUrlFilter, withinRange } from '../url-filters';

function rpcClient(): AdminRpcClient | null {
  return adminBrowserClient() as unknown as AdminRpcClient | null;
}

export function ClaimsDesk() {
  const [rows, setRows] = useState<AdminClaimRow[]>([]);
  const [total, setTotal] = useState(0);
  const [statusParam, setStatusParam] = useUrlFilter('status');
  const [q, setQ] = useUrlFilter('q');
  const [range, setRange] = useUrlFilter('range');
  // No choice in the address bar means the open claims; "all" is chosen explicitly.
  const filter: string | null = statusParam === 'all' ? null : statusParam || 'open';
  const setFilter = (value: string | null) => setStatusParam(value ?? 'all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = () => {
    const client = rpcClient();
    if (!client) return;
    void fetchAdminClaims(client, filter).then((result) => {
      setRows(result.rows);
      setTotal(result.total);
    });
  };

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when filter changes
  }, [filter]);

  const resolve = async (claimId: string, outcome: string) => {
    const client = rpcClient();
    if (!client) {
      setNotice('Sign in required.');
      return;
    }
    setBusyId(claimId);
    const result = await resolveAdminClaim(client, {
      claimId,
      outcome,
      note: `Resolved as ${outcome}`,
      amountMinor: outcome === 'goodwill_credit' ? 5_000_00 : null,
    });
    setBusyId(null);
    setNotice(result.ok ? 'Claim updated.' : result.error);
    reload();
  };

  const shown = rows.filter((row) => withinRange(row.created_at, range) && textMatches(q, [row.kind, row.summary, row.outcome]));

  return (
    <div className="space-y-6">
      <header className="rounded-[1.75rem] border border-border/60 bg-card p-6">
        <h1 className="text-3xl font-extrabold tracking-tight">Claims desk</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Outcomes never freeze or release customer funds unless an approved escrow provider is
          enabled. {total} claims.
        </p>
      </header>
      {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}
      <div className="flex flex-wrap gap-2">
        {[null, 'open', 'under_review', 'resolved', 'closed'].map((value) => (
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
      <ListToolbar q={q} onQ={setQ} range={range} onRange={setRange} searchHint="Type, outcome or summary" shown={shown.length} total={rows.length} />
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No claims match these filters.</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((row) => (
            <li key={row.id} className="rounded-xl border border-border bg-card p-4 text-sm">
              <p className="font-semibold">
                {row.kind} · {row.status}
                {row.outcome ? ` · ${row.outcome}` : ''}
              </p>
              <p className="mt-1 text-muted-foreground">{row.summary}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {new Date(row.created_at).toLocaleString('en-NG')}
              </p>
              {row.status === 'open' || row.status === 'under_review' ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    className="min-h-11"
                    loading={busyId === row.id}
                    onClick={() => void resolve(row.id, 'goodwill_credit')}
                  >
                    Goodwill credit
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11"
                    loading={busyId === row.id}
                    onClick={() => void resolve(row.id, 'vendor_refund')}
                  >
                    Vendor refund
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11"
                    loading={busyId === row.id}
                    onClick={() => void resolve(row.id, 'no_action')}
                  >
                    No action
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
