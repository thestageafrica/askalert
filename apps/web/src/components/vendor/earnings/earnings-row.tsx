'use client';

import Link from 'next/link';
import { useState } from 'react';
import { cn } from '@askalert/ui';
import { PAYOUT_FEE_SENTENCE, earningStage, earningStatus, feeAdjustedText, payoutFigures, type Earning } from '../../../lib/vendor/earnings-remote';
import { TRACK_STEPS, earningDate, earningTone, earningTrack, type EarningTone } from '../../../lib/vendor/earnings-view';
import { formatKoboNGN } from '../../../lib/vendor/format-money';
import { ChevronDownIcon } from '../../support/icons';

const PILL: Record<EarningTone, string> = {
  paid: 'bg-success/15 text-foreground',
  ready: 'bg-orange-500/15 text-foreground',
  waiting: 'bg-card-muted text-muted-foreground',
  paused: 'bg-warning/20 text-foreground',
  problem: 'bg-danger/15 text-foreground',
  cancelled: 'bg-card-muted text-muted-foreground',
};
const DOT: Record<EarningTone, string> = {
  paid: 'bg-success',
  ready: 'bg-orange-500',
  waiting: 'bg-muted-foreground',
  paused: 'bg-warning',
  problem: 'bg-danger',
  cancelled: 'bg-muted-foreground',
};

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });
export const ROW_GRID = 'md:grid md:grid-cols-[minmax(0,1fr)_6.5rem_14rem_7.5rem] md:items-center md:gap-4';

export function EarningRow({ row, now }: { row: Earning; now: number }) {
  const [open, setOpen] = useState(false);
  const tone = earningTone(row, now);
  const track = earningTrack(row, now);
  const status = earningStatus(row, now);
  const title = row.job_title?.trim() || row.service_name || 'Job';
  const { grossMinor, feeMinor, netMinor } = payoutFigures(row);
  const feeLine = feeMinor > 0 ? `${formatKoboNGN(grossMinor)} less ${formatKoboNGN(feeMinor)} fee` : null;
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn('block w-full px-4 py-3.5 text-left transition hover:bg-card-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-500', ROW_GRID)}
      >
        <span className="flex items-start justify-between gap-3 md:block">
          <span className="min-w-0">
            <span className="block truncate text-sm font-extrabold text-foreground">{title}</span>
            <span className="block truncate text-xs text-muted-foreground">{[row.part_no && row.part_name ? `${(row.part_count ?? 1) > 1 ? `Part ${row.part_no} of ${row.part_count}: ` : ''}${row.part_name}${row.part_pct ? ` (${row.part_pct}%)` : ''}` : null, row.service_name, row.job_ref].filter(Boolean).join(' · ')}</span>
          </span>
          <span className="shrink-0 text-right md:hidden">
            <span className="block text-base font-extrabold tabular-nums text-foreground">{formatKoboNGN(netMinor)}</span>
            {feeLine ? <span className="block text-xs tabular-nums text-muted-foreground">{feeLine}</span> : null}
          </span>
        </span>
        <span className="mt-2 hidden text-sm text-muted-foreground md:mt-0 md:block">{earningStage(row.stage)}</span>
        <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 md:mt-0">
          <span className={cn('inline-flex items-center gap-1.5 rounded-2xl px-2.5 py-1 text-[11px] font-bold', PILL[tone])}>
            <span className={cn('size-1.5 rounded-full', DOT[tone])} aria-hidden />
            {status}
          </span>
          <span className="text-xs text-muted-foreground md:hidden">
            {earningStage(row.stage)} · {day(earningDate(row))}
          </span>
        </span>
        <span className="hidden items-center justify-end gap-2 text-right md:flex">
          <span>
            <span className="block text-sm font-extrabold tabular-nums text-foreground">{formatKoboNGN(netMinor)}</span>
            {feeLine ? <span className="block text-[11px] tabular-nums text-muted-foreground">{feeLine}</span> : null}
          </span>
          <ChevronDownIcon size={16} className={cn('text-muted-foreground transition', open && 'rotate-180')} />
        </span>
      </button>

      {open ? (
        <div className="space-y-4 bg-card-muted/50 px-4 pb-4 pt-3">
          <ol className="grid grid-cols-4 gap-1.5" aria-label={`Where this money is: ${TRACK_STEPS[track]}`}>
            {TRACK_STEPS.map((step, i) => (
              <li key={step} className="min-w-0">
                <span className={cn('block h-1.5 rounded-full', i <= track ? (tone === 'problem' && i === track ? 'bg-danger' : 'bg-orange-500') : 'bg-border')} />
                <span className={cn('mt-1 block truncate text-[10px] leading-tight', i === track ? 'font-extrabold text-foreground' : 'text-muted-foreground')}>{step}</span>
              </li>
            ))}
          </ol>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Earned</dt>
              <dd className="font-semibold text-foreground">{day(row.created_at)}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{row.paid_at ? 'Paid' : 'Expected'}</dt>
              <dd className="font-semibold text-foreground">
                {row.paid_at ? day(row.paid_at) : row.eligible_at && !row.frozen ? day(row.eligible_at) : 'After the job is confirmed'}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">For</dt>
              <dd className="font-semibold text-foreground">{earningStage(row.stage)}</dd>
            </div>
          </dl>
          <dl className="grid grid-cols-3 gap-3 border-t border-border pt-3 text-sm">
            {(
              [
                ['Amount', grossMinor],
                [row.fee_estimated ? 'Payout fee (expected)' : 'Payout fee', feeMinor],
                [row.status === 'paid' ? 'You received' : 'You receive', netMinor],
              ] as const
            ).map(([label, minor]) => (
              <div key={label}>
                <dt className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{label}</dt>
                <dd className="font-semibold tabular-nums text-foreground">{formatKoboNGN(minor)}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">
            {row.sent_with_another
              ? 'This amount was added to a later payout, which carries one fee.'
              : row.below_minimum
                ? 'Your balance is below the minimum payout. This will be sent with your next payout.'
                : PAYOUT_FEE_SENTENCE}
            {row.carried_in_minor ? ` Includes ${formatKoboNGN(row.carried_in_minor)} carried over from earlier.` : ''}
          </p>
          {row.fee_adjusted ? (
            <p className="break-words text-xs font-semibold text-foreground">
              {feeAdjustedText(row)}
              {row.fee_message ? <span className="block font-normal">Message from AskAlert: {row.fee_message}</span> : null}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-x-5">
            {row.request_id ? (
              <Link href={`/vendor/bookings/detail/?id=${row.request_id}`} className="inline-flex min-h-11 items-center text-sm font-bold text-orange-text">
                View job ›
              </Link>
            ) : null}
            <Link
              href={`/vendor/disputes/?new=1${row.request_id ? `&request=${row.request_id}` : ''}`}
              className="inline-flex min-h-11 items-center text-sm font-bold text-muted-foreground hover:text-foreground"
            >
              Something wrong with this payment?
            </Link>
          </div>
        </div>
      ) : null}
    </li>
  );
}
