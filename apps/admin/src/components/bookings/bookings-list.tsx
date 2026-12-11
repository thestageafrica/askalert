'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { AdminRpcClient } from '@askalert/db';
import { Button, Input, Select } from '@askalert/ui';
import { BOOKING_STAGES, fetchAdminBookings, stageText, type AdminBookingRow } from '../../lib/bookings-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { useUrlFilter } from '../url-filters';

export function BookingsList() {
  const [stage, setStage] = useUrlFilter('stage');
  const [q, setQ] = useUrlFilter('q');
  const [from, setFrom] = useUrlFilter('from');
  const [to, setTo] = useUrlFilter('to');
  const [rows, setRows] = useState<AdminBookingRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const client = adminBrowserClient() as unknown as AdminRpcClient | null;
    if (!client) {
      setError('Supabase is not configured.');
      setRows([]);
      return;
    }
    setRows(null);
    void fetchAdminBookings(client, { stage, q, from, to }).then((result) => {
      if (!result.ok) {
        setError(result.error);
        setRows([]);
        return;
      }
      setError(null);
      setRows(result.rows);
      setTotal(result.total);
    });
  }, [stage, q, from, to]);

  const active = stage !== '' || q !== '' || from !== '' || to !== '';

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-3xl font-extrabold tracking-tight">Bookings</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Every booking with its stage, visit, payouts and any missed-visit decision. No names or phone numbers are shown here.
        </p>
      </header>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Select
          label="Stage"
          value={stage}
          options={[{ value: '', label: 'All stages' }, ...BOOKING_STAGES.map((s) => ({ value: s, label: stageText(s) }))]}
          onChange={(event) => setStage(event.target.value)}
        />
        <Input label="Search" hint="Booking id or service" value={q} maxLength={60} onChange={(event) => setQ(event.target.value)} />
        <Input label="From" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        <Input label="To" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
      </div>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {rows === null ? 'Loading…' : `${rows.length} shown of ${total}`}
        </p>
        {active ? (
          <Button type="button" variant="ghost" className="min-h-11" onClick={() => { setStage(''); setQ(''); setFrom(''); setTo(''); }}>
            Clear filters
          </Button>
        ) : null}
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {rows !== null && rows.length === 0 && !error ? (
        <p className="text-sm text-muted-foreground">No bookings match these filters.</p>
      ) : (
        <ul className="space-y-2">
          {(rows ?? []).map((row) => (
            <li key={row.id}>
              <Link
                href={`/bookings/detail/?id=${encodeURIComponent(row.id)}`}
                className="block rounded-xl border border-border bg-card p-4 text-sm hover:border-orange-400/60"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">
                    {row.category_name ?? row.category_slug ?? 'Booking'} · {stageText(row.current_stage)}
                  </p>
                  <p className="text-xs text-muted-foreground">{new Date(row.created_at).toLocaleString('en-NG')}</p>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {row.total_minor != null ? formatNairaFromKobo(row.total_minor) : '—'}
                  {row.visit_scheduled_at ? ` · visit ${new Date(row.visit_scheduled_at).toLocaleString('en-NG')}` : ''}
                  {row.visit_change_count ? ` · moved ${row.visit_change_count}×` : ''}
                  {row.noshow_outcome ? ` · ${stageText(row.noshow_outcome)}` : ''}
                  {row.disputed ? ' · disputed' : ''}
                  {row.payouts_frozen ? ' · payouts frozen' : row.payouts_pending ? ` · ${row.payouts_pending} payout${row.payouts_pending === 1 ? '' : 's'} pending` : ''}
                </p>
                <p className="mt-1 font-mono text-[11px] text-muted-foreground">{row.id.slice(0, 8)}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
