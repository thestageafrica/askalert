/** What the Earnings screen shows: tabs, months, the chart and the download. Pure, so it can be tested. */
import { countedMinor, earningStage, earningStatus, FEE_ADJUSTED, payoutFigures, type Earning } from './earnings-remote';

export type EarningTab = 'all' | 'waiting' | 'paid' | 'attention';
export type EarningTone = 'paid' | 'ready' | 'waiting' | 'paused' | 'problem' | 'cancelled';

export function earningTone(row: Earning, now: number): EarningTone {
  if (row.status === 'paid') return 'paid';
  if (row.status === 'cancelled') return 'cancelled';
  if (row.status === 'failed') return 'problem';
  if (row.frozen) return 'paused';
  if (row.status === 'processing') return 'ready';
  if (row.review_status && row.review_status !== 'approved') return 'waiting';
  return row.eligible_at && Date.parse(row.eligible_at) <= now ? 'ready' : 'waiting';
}

export const TRACK_STEPS = ['Earned', 'Ready', 'Approved', 'Paid'] as const;

/** How far the money has come: 0 earned, 1 ready, 2 on its way, 3 paid. */
export function earningTrack(row: Earning, now: number): number {
  if (row.status === 'paid') return 3;
  if (row.status === 'processing' || row.status === 'failed') return 2;
  return earningTone(row, now) === 'ready' ? 1 : 0;
}

export function tabOf(row: Earning, now: number): EarningTab {
  const tone = earningTone(row, now);
  if (tone === 'paid') return 'paid';
  if (tone === 'paused' || tone === 'problem') return 'attention';
  return tone === 'cancelled' ? 'all' : 'waiting';
}

export function earningTabCounts(rows: readonly Earning[], now: number): Record<EarningTab, number> {
  const counts: Record<EarningTab, number> = { all: 0, waiting: 0, paid: 0, attention: 0 };
  for (const row of rows) {
    if (row.status === 'cancelled') continue;
    counts.all += 1;
    counts[tabOf(row, now)] += 1;
  }
  return counts;
}

export function filterEarnings(rows: readonly Earning[], tab: EarningTab, query: string, now: number): Earning[] {
  const q = query.trim().toLowerCase();
  return rows.filter(
    (row) =>
      row.status !== 'cancelled' &&
      (tab === 'all' || tabOf(row, now) === tab) &&
      (!q || [row.job_title, row.job_ref, row.service_name].some((field) => field?.toLowerCase().includes(q))),
  );
}

const month = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date(iso)).slice(0, 7);
const monthLabel = (key: string) =>
  new Date(`${key}-15T12:00:00Z`).toLocaleDateString('en-NG', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** The date a row belongs to: when it was paid, or else when it was earned. */
export const earningDate = (row: Earning): string => row.paid_at ?? row.created_at;

export function groupEarningsByMonth(rows: readonly Earning[]): { key: string; label: string; totalMinor: number; rows: Earning[] }[] {
  const groups = new Map<string, Earning[]>();
  for (const row of [...rows].sort((a, b) => Date.parse(earningDate(b)) - Date.parse(earningDate(a)))) {
    const key = month(earningDate(row));
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups].map(([key, list]) => ({
    key,
    label: monthLabel(key),
    totalMinor: list.reduce((sum, r) => sum + countedMinor(r), 0),
    rows: list,
  }));
}

/** The last `count` months, oldest first, with what was paid and what is still to come in each. */
export function monthlyBars(
  rows: readonly Earning[],
  now: number,
  count = 6,
): { key: string; label: string; paidMinor: number; waitingMinor: number }[] {
  const [y, m] = month(new Date(now).toISOString()).split('-').map(Number) as [number, number];
  const bars = Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    return { key, label: d.toLocaleDateString('en-NG', { month: 'short', timeZone: 'UTC' }), paidMinor: 0, waitingMinor: 0 };
  });
  for (const row of rows) {
    if (row.status === 'cancelled') continue;
    const bar = bars.find((b) => b.key === month(earningDate(row)));
    if (!bar) continue;
    if (row.status === 'paid') bar.paidMinor += countedMinor(row);
    else bar.waitingMinor += countedMinor(row);
  }
  return bars;
}

const naira = (minor: number) => `${Math.trunc(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
/** A cell that starts like a formula is made harmless, and quotes are doubled. */
const cell = (value: string) => `"${(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;

export function earningsCsv(rows: readonly Earning[], now: number): string {
  const head = ['Date', 'Job reference', 'Service', 'Job', 'Stage', 'Status', 'Amount (NGN)', 'Payout fee (NGN)', 'You receive (NGN)', 'Fee note', 'Original fee (NGN)', 'Message from AskAlert'];
  const lines = rows.map((row) =>
    [
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date(earningDate(row))),
      row.job_ref ?? '',
      row.service_name ?? '',
      row.job_title ?? '',
      earningStage(row.stage),
      earningStatus(row, now),
      naira(payoutFigures(row).grossMinor),
      naira(payoutFigures(row).feeMinor),
      naira(countedMinor(row)),
      row.fee_adjusted ? FEE_ADJUSTED : '',
      row.fee_adjusted && row.fee_original_minor != null ? naira(row.fee_original_minor) : '',
      row.fee_adjusted ? (row.fee_message ?? '') : '',
    ]
      .map(cell)
      .join(','),
  );
  return [head.map(cell).join(','), ...lines].join('\r\n');
}
