'use client';

import { useEffect, useState } from 'react';
import type { AdminRpcClient } from '@askalert/db';
import { Button } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';

type Health = {
  ok: boolean;
  checked_at: string;
  dead_letters_24h: number;
  outbox_failed_24h: number;
  outbox_sending: number;
  webhook_age_seconds: number | null;
  payments_pending: number;
  bookings_unpaid: number;
  last_watchdog: Record<string, unknown> | null;
  providers: Record<string, string>;
  runbooks: Array<{ title: string; href: string }>;
};

function rpcClient(): AdminRpcClient | null {
  return adminBrowserClient() as unknown as AdminRpcClient | null;
}

export function HealthView() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    const client = rpcClient();
    if (!client) return;
    void client.rpc('admin_loop_health').then((result) => {
      if (result.error) {
        setError(result.error.message);
        return;
      }
      setHealth(result.data as Health);
    });
  };

  useEffect(() => {
    load();
  }, []);

  const runWatchdogs = async () => {
    const client = rpcClient();
    if (!client) return;
    setBusy(true);
    await client.rpc('admin_run_watchdogs');
    setBusy(false);
    load();
  };

  if (error) {
    return <p className="text-sm text-muted-foreground">{error}</p>;
  }
  if (!health) {
    return <div className="h-40 animate-pulse rounded-[1.75rem] bg-card-muted" aria-busy />;
  }

  const cards = [
    { label: 'Dead letters (24h)', value: health.dead_letters_24h },
    { label: 'Outbox failed (24h)', value: health.outbox_failed_24h },
    { label: 'Outbox sending', value: health.outbox_sending },
    {
      label: 'Webhook age (sec)',
      value: health.webhook_age_seconds ?? '—',
    },
    { label: 'Payments pending', value: health.payments_pending },
    { label: 'Bookings unpaid', value: health.bookings_unpaid },
  ];

  return (
    <div className="space-y-6">
      <header className="rounded-[1.75rem] border border-border/60 bg-card p-6">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-orange-text">
          Prompt 89
        </p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight">Loop health</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Checked {new Date(health.checked_at).toLocaleString('en-NG')}.
        </p>
        <Button
          type="button"
          className="mt-4 min-h-11"
          loading={busy}
          onClick={() => void runWatchdogs()}
        >
          Run watchdogs now
        </Button>
      </header>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <div key={card.label} className="rounded-2xl border border-border bg-card p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {card.label}
            </p>
            <p className="mt-2 text-2xl font-extrabold">{card.value}</p>
          </div>
        ))}
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-5">
          <h2 className="text-lg font-extrabold">Providers</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {Object.entries(health.providers ?? {}).map(([name, status]) => (
              <li key={name} className="flex justify-between gap-3">
                <span className="text-muted-foreground">{name}</span>
                <span className="font-semibold">{status}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-2xl border border-border bg-card p-5">
          <h2 className="text-lg font-extrabold">Runbooks</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {(health.runbooks ?? []).map((item) => (
              <li key={item.href}>
                <a className="font-semibold text-orange-text underline" href={item.href}>
                  {item.title}
                </a>
              </li>
            ))}
          </ul>
          {health.last_watchdog ? (
            <p className="mt-4 text-xs text-muted-foreground">
              Last watchdog: {JSON.stringify(health.last_watchdog)}
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );
}
