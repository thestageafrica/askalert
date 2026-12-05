'use client';

import { useEffect, useState } from 'react';
import type { AdminRpcClient } from '@askalert/db';
import { adminBrowserClient } from '../../lib/supabase-browser';

type Funnel = {
  requests: number;
  matched: number;
  quoted: number;
  accepted: number;
  paid: number;
  completed: number;
  reviewed: number;
  match_rate: number | null;
  quote_rate: number | null;
  by_channel: Record<string, number>;
  unmet_heat: Array<{ category: string; area: string; count: number }>;
  cost: Record<string, unknown>;
};

function rpcClient(): AdminRpcClient | null {
  return adminBrowserClient() as unknown as AdminRpcClient | null;
}

export function FunnelView() {
  const [funnel, setFunnel] = useState<Funnel | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const client = rpcClient();
    if (!client) return;
    void client.rpc('admin_loop_funnel', {}).then((result) => {
      if (result.error) {
        setError(result.error.message);
        return;
      }
      setFunnel(result.data as Funnel);
    });
  }, []);

  if (error) {
    return <p className="text-sm text-muted-foreground">{error}</p>;
  }
  if (!funnel) {
    return <div className="h-40 animate-pulse rounded-[1.75rem] bg-card-muted" aria-busy />;
  }

  const stages = [
    { label: 'Requests', value: funnel.requests },
    { label: 'Matched', value: funnel.matched },
    { label: 'Quoted', value: funnel.quoted },
    { label: 'Accepted', value: funnel.accepted },
    { label: 'Paid', value: funnel.paid },
    { label: 'Completed', value: funnel.completed },
    { label: 'Reviewed', value: funnel.reviewed },
  ];

  return (
    <div className="space-y-6">
      <header className="rounded-[1.75rem] border border-border/60 bg-card p-6">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-orange-text">
          Prompt 89
        </p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight">Loop funnel</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Last 30 days. Match rate{' '}
          {funnel.match_rate != null ? `${Math.round(funnel.match_rate * 100)}%` : '—'}; quote rate{' '}
          {funnel.quote_rate != null ? `${Math.round(funnel.quote_rate * 100)}%` : '—'}.
        </p>
      </header>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        {stages.map((stage) => (
          <div key={stage.label} className="rounded-2xl border border-border bg-card p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {stage.label}
            </p>
            <p className="mt-2 text-2xl font-extrabold">{stage.value}</p>
          </div>
        ))}
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-5">
          <h2 className="text-lg font-extrabold">By channel</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {Object.entries(funnel.by_channel ?? {}).map(([channel, count]) => (
              <li key={channel} className="flex justify-between gap-3">
                <span className="text-muted-foreground">{channel}</span>
                <span className="font-semibold">{count}</span>
              </li>
            ))}
            {Object.keys(funnel.by_channel ?? {}).length === 0 ? (
              <li className="text-muted-foreground">No requests in range.</li>
            ) : null}
          </ul>
        </div>
        <div className="rounded-2xl border border-border bg-card p-5">
          <h2 className="text-lg font-extrabold">Unmet demand heat</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {(funnel.unmet_heat ?? []).map((row) => (
              <li
                key={`${row.category}-${row.area}`}
                className="flex justify-between gap-3"
              >
                <span className="text-muted-foreground">
                  {row.category} · {row.area}
                </span>
                <span className="font-semibold">{row.count}</span>
              </li>
            ))}
            {(funnel.unmet_heat ?? []).length === 0 ? (
              <li className="text-muted-foreground">No unmet demand rows.</li>
            ) : null}
          </ul>
        </div>
      </section>
    </div>
  );
}
