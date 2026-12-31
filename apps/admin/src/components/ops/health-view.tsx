'use client';

import { Gate } from '../gate';
import { useState } from 'react';
import { z } from 'zod';
import { Button } from '@askalert/ui';
import { adminRpc } from '../../lib/admin-rpc';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { PartFailed, partCode, useHealthPart } from './health-part';
import { RecordView } from '../record-view';

const watchSchema = z.object({
  checked_at: z.string(), dead_letters_24h: z.number(), outbox_failed_24h: z.number(), outbox_sending: z.number(), webhook_age_seconds: z.number().nullable(), payments_pending: z.number(),
  bookings_unpaid: z.number(), last_watchdog: z.record(z.string(), z.unknown()).nullable(), providers: z.record(z.string(), z.string()).nullish(),
  runbooks: z.array(z.object({ title: z.string(), href: z.string() })).nullish(),
});

export function HealthView() {
  const { data: health, code, reload } = useHealthPart(watchSchema, 'admin_loop_health');
  const [busy, setBusy] = useState(false);
  const [notRun, setNotRun] = useState<string | null>(null);

  const runWatchdogs = async () => {
    const client = adminBrowserClient();
    if (!client) return;
    setBusy(true);
    const { error } = await adminRpc(client, 'admin_run_watchdogs');
    setBusy(false);
    setNotRun(error ? partCode(error) : null);
    if (!error) reload();
  };

  if (!health) {
    if (code) return <PartFailed code={code} onRetry={reload} />;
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
      {code ? <PartFailed code={code} onRetry={reload} /> : null}
      <header className="rounded-[1.75rem] border border-border/60 bg-card p-6">
        <h2 className="text-xl font-extrabold tracking-tight">Watchdogs and runbooks</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Checked {new Date(health.checked_at).toLocaleString('en-NG')}.
        </p>
        <Gate rpc="admin_run_watchdogs"><Button
          type="button"
          className="mt-4 min-h-11"
          loading={busy}
          onClick={() => void runWatchdogs()}
        >
          Run watchdogs now
        </Button></Gate>
        {notRun ? <p role="alert" className="mt-3 text-sm">The watchdogs did not run. Reason code: {notRun}</p> : null}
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
        <div className="min-w-0 rounded-2xl border border-border bg-card p-5">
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
        <div className="min-w-0 rounded-2xl border border-border bg-card p-5">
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
            <div className="mt-4 min-w-0">
              <h3 className="text-sm font-bold">Last watchdog run</h3>
              <RecordView value={health.last_watchdog} />
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
