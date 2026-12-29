'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { EmptyState } from '../../app/empty-state';
import { earningTotals, type Earning } from '../../../lib/vendor/earnings-remote';
import {
  earningTabCounts,
  earningsCsv,
  filterEarnings,
  groupEarningsByMonth,
  monthlyBars,
  type EarningTab,
} from '../../../lib/vendor/earnings-view';
import { formatKoboNGN } from '../../../lib/vendor/format-money';
import { DownloadIcon, SearchIcon } from '../../support/icons';
import { useEarnings } from '../use-earnings';
import { BankCard } from './bank-card';
import { EarningsChart } from './earnings-chart';
import { EarningRow, ROW_GRID } from './earnings-row';

const TABS: { value: EarningTab; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'waiting', label: 'Waiting' },
  { value: 'paid', label: 'Paid' },
  { value: 'attention', label: 'Attention' },
];

const STEPS = [
  { title: 'Job done', text: 'The buyer confirms, or it confirms itself after the set time.' },
  { title: 'AskAlert checks', text: 'We look over the job before money moves.' },
  { title: 'Sent to your bank', text: 'The amount goes to the account you confirmed.' },
];

export function EarningsScreen() {
  const { rows, reload } = useEarnings();
  return <EarningsContent rows={rows} reload={reload} />;
}

export function EarningsContent({ rows, reload }: { rows: Earning[] | null | undefined; reload: () => Promise<void> }) {
  const [tab, setTab] = useState<EarningTab>('all');
  const [query, setQuery] = useState('');
  const now = Date.now();
  const all = useMemo(() => rows ?? [], [rows]);
  const totals = earningTotals(all, now);
  const counts = earningTabCounts(all, now);
  const shown = filterEarnings(all, tab, query, now);
  const groups = groupEarningsByMonth(shown);
  const waitingCount = counts.waiting + counts.attention;

  const download = () => {
    const blob = new Blob([`﻿${earningsCsv(shown, now)}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `askalert-earnings-${new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(now)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-6xl">
      <h1 className="text-3xl font-extrabold tracking-tight">Earnings</h1>
      <p className="mt-1.5 text-sm text-muted-foreground">What you have earned, and which job each amount came from.</p>

      {rows === undefined ? (
        <div className="mt-6 space-y-4" aria-busy="true" aria-label="Loading your earnings">
          <div className="h-44 animate-pulse rounded-[1.75rem] bg-card-muted" />
          <div className="h-56 animate-pulse rounded-[1.5rem] bg-card-muted" />
        </div>
      ) : rows === null ? (
        <div className="mt-6 rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm text-danger">
          <p className="font-bold">We could not load your earnings.</p>
          <Button variant="secondary" className="mt-3 min-h-11" onClick={() => void reload()}>
            Try again
          </Button>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
          <div className="min-w-0 space-y-6">
            <section aria-label="Summary" className="relative overflow-hidden rounded-[1.75rem] bg-gradient-to-br from-navy-950 to-navy-900 p-5 text-surface shadow-[0_18px_40px_color-mix(in_srgb,var(--navy-950)_25%,transparent)] sm:p-7">
              <div className="pointer-events-none absolute -right-16 -top-20 size-64 rounded-full bg-[radial-gradient(circle,_var(--glow-orange-strong),_transparent_70%)]" aria-hidden />
              <p className="relative text-xs font-bold uppercase tracking-wide text-orange-400">Waiting to be paid</p>
              <p className="relative mt-1 text-4xl font-extrabold tabular-nums tracking-tight sm:text-5xl">{formatKoboNGN(totals.waitingMinor)}</p>
              <p className="relative mt-1 text-sm text-surface/70">
                {waitingCount === 0 ? 'Nothing waiting right now.' : `${waitingCount} ${waitingCount === 1 ? 'payment' : 'payments'} on the way to you.`}
              </p>
              <dl className="relative mt-5 grid grid-cols-2 gap-4 border-t border-surface/10 pt-4">
                <div>
                  <dt className="text-xs text-surface/60">Paid this month</dt>
                  <dd className="mt-0.5 text-lg font-extrabold tabular-nums sm:text-xl">{formatKoboNGN(totals.monthMinor)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-surface/60">Paid in total</dt>
                  <dd className="mt-0.5 text-lg font-extrabold tabular-nums sm:text-xl">{formatKoboNGN(totals.paidMinor)}</dd>
                </div>
              </dl>
            </section>

            <div className="lg:hidden">
              <BankCard />
            </div>

            <EarningsChart bars={monthlyBars(all, now)} />

            <section aria-labelledby="by-job" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="by-job" className="text-base font-extrabold text-foreground">
                  By job
                </h2>
                {all.length > 0 ? (
                  <Button variant="secondary" className="min-h-11 gap-2" onClick={download} disabled={shown.length === 0}>
                    <DownloadIcon size={18} /> Download CSV
                  </Button>
                ) : null}
              </div>

              {all.length === 0 ? (
                <EmptyState
                  title="No earnings yet"
                  description="When a buyer pays for one of your jobs, the amount shows here with the job it came from."
                  action={<Button href="/vendor/bookings/">View bookings</Button>}
                />
              ) : (
                <>
                  <div className="relative">
                    <label htmlFor="earn-search" className="sr-only">
                      Search your earnings
                    </label>
                    <SearchIcon size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <input
                      id="earn-search"
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search by job, service or reference"
                      className="min-h-11 w-full rounded-2xl border border-border bg-card pl-10 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                    />
                  </div>
                  <div role="tablist" aria-label="Show earnings" className="flex gap-1 overflow-x-auto rounded-2xl bg-card-muted p-1">
                    {TABS.map((t) => (
                      <button
                        key={t.value}
                        type="button"
                        role="tab"
                        aria-selected={tab === t.value}
                        onClick={() => setTab(t.value)}
                        className={cn(
                          'flex min-h-11 shrink-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-sm font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
                          tab === t.value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {t.label}
                        <span className={cn('min-w-5 rounded-full px-1.5 text-[11px] tabular-nums', tab === t.value ? 'bg-navy-950 text-surface dark:bg-orange-500 dark:text-navy-900' : 'bg-border/60')}>
                          {counts[t.value]}
                        </span>
                      </button>
                    ))}
                  </div>

                  {groups.length === 0 ? (
                    <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                      Nothing matches.{' '}
                      <button type="button" className="font-bold text-orange-text" onClick={() => { setTab('all'); setQuery(''); }}>
                        Clear filters
                      </button>
                    </p>
                  ) : (
                    groups.map((group) => (
                      <div key={group.key} className="overflow-hidden rounded-[1.5rem] border border-border/70 bg-card shadow-sm">
                        <div className="flex items-center justify-between bg-card-muted px-4 py-2.5">
                          <h3 className="text-xs font-extrabold uppercase tracking-wide text-foreground">{group.label}</h3>
                          <span className="text-xs font-bold tabular-nums text-muted-foreground">{formatKoboNGN(group.totalMinor)}</span>
                        </div>
                        <div className={cn('hidden border-b border-border/60 px-4 py-2 text-[10px] font-bold uppercase tracking-wide text-muted-foreground', ROW_GRID)} aria-hidden>
                          <span>Job</span>
                          <span>For</span>
                          <span>Status</span>
                          <span className="text-right">Amount</span>
                        </div>
                        <ul className="divide-y divide-border">
                          {group.rows.map((row) => (
                            <EarningRow key={row.id} row={row} now={now} />
                          ))}
                        </ul>
                      </div>
                    ))
                  )}
                </>
              )}
            </section>

            <p className="text-sm text-muted-foreground">
              Something missing or wrong?{' '}
              <Link href="/vendor/disputes/?new=1" className="font-bold text-orange-text">
                Open Dispute/Support
              </Link>
            </p>
          </div>

          <aside className="space-y-6 lg:sticky lg:top-24">
            <div className="hidden lg:block">
              <BankCard />
            </div>
            <section aria-labelledby="how-title" className="rounded-[1.5rem] border border-border/70 bg-card p-5 shadow-sm">
              <h2 id="how-title" className="text-sm font-extrabold text-foreground">
                How you get paid
              </h2>
              <ol className="mt-4 space-y-4">
                {STEPS.map((step, i) => (
                  <li key={step.title} className="flex gap-3">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-orange-500 text-xs font-extrabold text-navy-900">{i + 1}</span>
                    <span>
                      <span className="block text-sm font-bold text-foreground">{step.title}</span>
                      <span className="block text-xs text-muted-foreground">{step.text}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
