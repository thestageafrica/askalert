'use client';

import { useEffect, useState } from 'react';
import { Input } from '@askalert/ui';
import { getInspectionFunnel, type InspectionFunnel as Funnel } from '@askalert/db';
import { dateDaysAgo, requestAdminClient } from '../../lib/request-admin';

const STEPS: ReadonlyArray<{ key: keyof Omit<Funnel, 'from' | 'to'>; label: string }> = [
  { key: 'requests', label: 'Requests' },
  { key: 'inspections_booked', label: 'Visits booked' },
  { key: 'paid', label: 'Visit fee paid' },
  { key: 'completed', label: 'Completed' },
  { key: 'quotes', label: 'Quotes sent' },
  { key: 'approvals', label: 'Quotes approved' },
  { key: 'jobs', label: 'Jobs paid' },
  { key: 'warranty_claims', label: 'Warranty claims' },
];

/** Real counts for a date range. Each visit counts at every step it reached. */
export function InspectionFunnel() {
  const [from, setFrom] = useState(() => dateDaysAgo(29));
  const [to, setTo] = useState(() => dateDaysAgo(0));
  const [funnel, setFunnel] = useState<Funnel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [configured, setConfigured] = useState(true);

  useEffect(() => {
    const client = requestAdminClient();
    if (!client) {
      setConfigured(false);
      return;
    }
    let cancelled = false;
    setFunnel(null);
    setError(null);
    void getInspectionFunnel(client, { from: from || null, to: to || null }).then((result) => {
      if (cancelled) {
        return;
      }
      if (result.ok) {
        setFunnel(result.value);
      } else {
        setError(result.error);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [from, to]);

  return (
    <section className="space-y-3" aria-labelledby="funnel-title">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="funnel-title" className="text-base font-extrabold">
            Visit funnel
          </h2>
          <p className="text-sm text-muted-foreground">
            Counted by the day the request or visit was made, Lagos time.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Input label="From" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          <Input label="To" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </div>
      </div>

      {!configured ? (
        <p className="rounded-2xl border border-dashed border-border bg-card p-4 text-sm text-muted-foreground">
          This build is not connected to Supabase, so there are no counts to show.
        </p>
      ) : error ? (
        <p role="alert" className="rounded-2xl border border-danger/40 bg-card p-4 text-sm text-danger">
          {error}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((step) => (
            <div key={step.key} className="rounded-2xl border border-border bg-card p-4">
              <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{step.label}</p>
              {funnel ? (
                <p className="mt-2 text-2xl font-extrabold">{funnel[step.key]}</p>
              ) : (
                <div className="mt-2 h-8 w-12 animate-pulse rounded bg-card-muted" aria-busy="true" />
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
