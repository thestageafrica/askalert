'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button, Card, cn } from '@askalert/ui';
import {
  DEFAULT_REQUEST_FILTERS,
  STUCK_DEFAULT_HOURS,
  getOpsSummary,
  listRequests,
  maskedBuyer,
  type OpsSummary,
  type AdminRequestRow,
} from '@askalert/db';
import { DbSizeCard } from '../components/db-size-card';
import { PlanSummaryCard } from '../components/plan-summary-card';
import { StatusChip } from '../components/status-chip';
import { useCatalogAdminStore } from '../lib/catalog-admin-store';
import { labelForSlug, requestAdminClient, waitingText } from '../lib/request-admin';

type Tone = 'orange' | 'navy' | 'success' | 'danger';

function summaryCards(summary: OpsSummary): ReadonlyArray<{ label: string; value: number; hint: string; tone: Tone }> {
  return [
    { label: 'Requests today', value: summary.requests_today, hint: 'Sent in since midnight, Lagos time', tone: 'navy' },
    { label: 'Quotes ready', value: summary.quotes_ready, hint: 'Waiting for the buyer to choose', tone: 'success' },
    { label: 'Site visits open', value: summary.inspections_open, hint: 'Booked and not finished', tone: 'orange' },
    { label: 'Bookings today', value: summary.bookings_today, hint: 'Made since midnight, Lagos time', tone: 'navy' },
    {
      label: 'Stuck requests',
      value: summary.stuck,
      hint: `No vendor answer for ${summary.stuck_hours} hours`,
      tone: summary.stuck > 0 ? 'danger' : 'success',
    },
    { label: 'Active vendors', value: summary.active_vendors, hint: 'Approved vendors', tone: 'orange' },
  ];
}

export default function DashboardPage() {
  const catalog = useCatalogAdminStore();
  const [summary, setSummary] = useState<OpsSummary | null>(null);
  const [stuck, setStuck] = useState<AdminRequestRow[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [configured, setConfigured] = useState(true);

  useEffect(() => {
    const client = requestAdminClient();
    if (!client) {
      setConfigured(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      const [numbers, list] = await Promise.all([
        getOpsSummary(client, STUCK_DEFAULT_HOURS),
        listRequests(client, {
          ...DEFAULT_REQUEST_FILTERS,
          stuckOnly: true,
          sort: 'created',
          dir: 'asc',
          pageSize: 5,
        }),
      ]);
      if (cancelled) {
        return;
      }
      if (numbers.ok) {
        setSummary(numbers.value);
      } else {
        setProblem(numbers.error);
      }
      if (list.ok) {
        setStuck(list.value.rows);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const live = catalog.drafts.filter((category) => category.status === 'pilot' || category.status === 'live');
  const draft = catalog.drafts.filter((category) => category.status === 'draft').length;

  return (
    <div className="space-y-7">
      <section className="relative overflow-hidden rounded-[1.75rem] border border-navy-700/30 bg-navy-950 px-5 py-6 text-surface shadow-[0_20px_50px_color-mix(in_srgb,var(--navy-950)_18%,transparent)] sm:px-7">
        <div
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(80%_70%_at_0%_0%,_var(--navy-700),_transparent_55%)]"
          aria-hidden
        />
        <div
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_50%_60%_at_100%_0%,_var(--glow-orange-strong),_transparent_60%)]"
          aria-hidden
        />
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-orange-400">
              Today in Lagos
            </p>
            <h1 className="mt-2 text-3xl font-extrabold tracking-tight">Operations dashboard</h1>
            <p className="mt-2 max-w-xl text-sm text-surface/70">
              {live.length} live categories · {draft} drafts · numbers come from the database.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button href="/catalog/">Manage catalog</Button>
            <Button href="/requests" variant="secondary" className="border-surface/20 bg-surface/10 text-surface hover:bg-surface/15">
              View requests
            </Button>
          </div>
        </div>
      </section>

      {problem ? (
        <p role="alert" className="rounded-2xl border border-danger/40 bg-card p-4 text-sm text-danger">
          {problem}
        </p>
      ) : null}
      {!configured ? (
        <p className="rounded-2xl border border-dashed border-border bg-card p-4 text-sm text-muted-foreground">
          This build is not connected to Supabase, so there are no live numbers to show.
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {summary
          ? summaryCards(summary).map((card) => (
              <Card
                key={card.label}
                className="overflow-hidden border border-border/70 p-0 shadow-[0_12px_28px_color-mix(in_srgb,var(--navy-950)_6%,transparent)]"
              >
                <div
                  className={cn(
                    'h-1.5 w-full',
                    card.tone === 'orange' && 'bg-orange-500',
                    card.tone === 'navy' && 'bg-navy-950',
                    card.tone === 'success' && 'bg-success',
                    card.tone === 'danger' && 'bg-danger',
                  )}
                />
                <div className="p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-orange-text">
                    {card.label}
                  </p>
                  <p className="mt-2 text-3xl font-extrabold tracking-tight">{card.value}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{card.hint}</p>
                </div>
              </Card>
            ))
          : configured && !problem
            ? Array.from({ length: 6 }, (_, index) => (
                <div key={index} className="h-28 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />
              ))
            : null}
        <DbSizeCard />
      </div>

      <PlanSummaryCard />

      <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <Card className="border border-border/70 p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-extrabold">Live categories</h2>
              <p className="text-sm text-muted-foreground">Pilot and live in the published catalog</p>
            </div>
            <Link href="/catalog/" className="text-sm font-semibold text-orange-text">
              All
            </Link>
          </div>
          <ul className="space-y-2">
            {live.slice(0, 5).map((category) => (
              <li key={category.category_slug}>
                <Link
                  href={`/catalog/?category=${encodeURIComponent(category.category_slug)}`}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-border/60 bg-card-muted/60 px-3.5 py-3 transition hover:border-orange-500/30 hover:bg-orange-500/5"
                >
                  <div>
                    <p className="font-bold text-foreground">{category.category_name}</p>
                    <p className="text-xs text-muted-foreground">{category.category_slug}</p>
                  </div>
                  <StatusChip status={category.status} />
                </Link>
              </li>
            ))}
            {live.length === 0 ? (
              <li className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                No live categories yet. Set a category to pilot or live in Catalog, then publish.
              </li>
            ) : null}
          </ul>
        </Card>

        <Card className="border border-border/70 p-5 shadow-sm">
          <h2 className="text-base font-extrabold">Stuck requests</h2>
          <p className="text-sm text-muted-foreground">
            No vendor has answered for {STUCK_DEFAULT_HOURS} hours. Oldest first.
          </p>
          <ul className="mt-4 space-y-3">
            {stuck.map((row) => (
              <li key={row.id}>
                <Link
                  href={`/requests/detail/?id=${encodeURIComponent(row.id)}`}
                  className="block min-h-11 rounded-2xl border border-border/60 bg-card px-3.5 py-3 transition hover:border-orange-500/30"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-foreground">{row.reference}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {labelForSlug(row.category_slug)} · {labelForSlug(row.area_slug)} ·{' '}
                        {maskedBuyer(row.buyer_last4)}
                      </p>
                    </div>
                    <span className="shrink-0 text-[11px] font-semibold text-danger">
                      {waitingText(row.waiting_hours)}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
            {stuck.length === 0 ? (
              <li className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                {summary ? 'No requests are stuck.' : 'Nothing to show yet.'}
              </li>
            ) : null}
          </ul>
        </Card>
      </div>
    </div>
  );
}
