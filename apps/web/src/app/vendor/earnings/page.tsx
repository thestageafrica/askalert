'use client';

import Link from 'next/link';
import { Button } from '@askalert/ui';
import { EmptyState } from '../../../components/app/empty-state';
import { useEarnings } from '../../../components/vendor/use-earnings';
import { earningStage, earningStatus, earningTotals } from '../../../lib/vendor/earnings-remote';
import { formatKoboNGN } from '../../../lib/vendor/format-money';
import { askSummaryShortTitle } from '../../../lib/format-ask-summary';

function day(iso: string): string {
  return new Date(iso).toLocaleDateString('en-NG', { dateStyle: 'medium', timeZone: 'Africa/Lagos' });
}

export default function VendorEarningsPage() {
  const { rows, reload } = useEarnings();
  const now = Date.now();
  const totals = earningTotals(rows ?? [], now);

  return (
    <div>
      <h1 className="text-3xl font-extrabold tracking-tight">Earnings</h1>
      <p className="mt-2 text-sm text-muted-foreground">What you have earned and which job each amount came from.</p>
      <Link href="/vendor/account/payout/" className="mt-1 inline-flex min-h-11 items-center text-sm font-bold text-orange-text">
        Bank account for earnings
      </Link>

      {rows === undefined ? (
        <div className="mt-6 h-24 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />
      ) : rows === null ? (
        <div className="mt-6 rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm text-danger">
          <p>We could not load your earnings.</p>
          <Button variant="secondary" className="mt-3 min-h-11" onClick={() => void reload()}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          <section aria-label="Totals" className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Total label="Paid this month" amount={totals.monthMinor} />
            <Total label="Waiting to be paid" amount={totals.waitingMinor} />
            <Total label="Paid in total" amount={totals.paidMinor} />
          </section>

          <section aria-labelledby="by-job" className="mt-6">
            <h2 id="by-job" className="text-base font-extrabold text-foreground">
              By job
            </h2>
            {rows.length === 0 ? (
              <div className="mt-3">
                <EmptyState
                  title="No earnings yet"
                  description="When a buyer pays for a job, the amount shows here."
                  action={<Button href="/vendor/bookings/">View bookings</Button>}
                />
              </div>
            ) : (
              <ul className="mt-3 space-y-3">
                {rows.map((row) => (
                  <li key={row.id} className="rounded-[1.5rem] border border-border/70 bg-card p-5 shadow-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                          {[row.service_name, row.job_ref].filter(Boolean).join(' · ') || 'Job'}
                        </p>
                        <p className="mt-1 text-sm font-extrabold text-foreground">
                          {askSummaryShortTitle(row.job_title ?? '', 'Job')}
                        </p>
                      </div>
                      <p className="shrink-0 text-base font-extrabold tabular-nums text-foreground">
                        {formatKoboNGN(row.amount_minor)}
                      </p>
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {earningStage(row.stage)} · {earningStatus(row, now)} · {day(row.paid_at ?? row.created_at)}
                    </p>
                    {row.request_id ? (
                      <Link
                        href={`/vendor/bookings/detail/?id=${row.request_id}`}
                        className="mt-1 inline-flex min-h-11 items-center text-sm font-bold text-orange-text"
                      >
                        View job
                      </Link>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <p className="mt-6 text-sm text-muted-foreground">
            Something missing or wrong?{' '}
            <Link href="/vendor/disputes/?new=1" className="font-bold text-orange-text">
              Open Dispute/Support
            </Link>
          </p>
        </>
      )}
    </div>
  );
}

function Total({ label, amount }: { label: string; amount: number }) {
  return (
    <div className="rounded-[1.25rem] border border-border/60 bg-card px-4 py-3">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-extrabold tabular-nums">{formatKoboNGN(amount)}</p>
    </div>
  );
}
