import { countOf } from '@askalert/core';
import { visitTime } from '../readable';
import { CONFIRM_JOB } from '../wording/confirm-job';
import { canConfirmJob } from './confirm-job';
import { requestHref } from './static-nav';
import type { AppRequest } from './types';

export type NeedsYou = { id: string; kind: 'confirm' | 'quotes' | 'visit'; title: string; reason: string; button: string; href: string };

const HOUR = 3_600_000;

/** "in 6 h", "in 40 min", "in 3 days". Null when it is over or has no end. */
export function timeLeft(iso: string | null | undefined, now: number): string | null {
  const ms = iso ? Date.parse(iso) - now : NaN;
  if (!(ms > 0)) return null;
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  return ms < 48 * HOUR ? `${Math.floor(ms / HOUR)} h` : countOf(Math.floor(ms / (24 * HOUR)), 'day');
}

const lagosDay = (ms: number) => Math.floor((ms + HOUR) / (24 * HOUR));

/** What waits for the buyer: a job to confirm, then a visit today or tomorrow, then quotes to compare. */
export function needsYou(requests: readonly AppRequest[], now: number = Date.now()): NeedsYou[] {
  const rows: Record<NeedsYou['kind'], NeedsYou[]> = { confirm: [], visit: [], quotes: [] };
  for (const r of requests) {
    const base = { title: r.title, href: requestHref(r.id) };
    if (r.booking && canConfirmJob(r.booking)) {
      rows.confirm.push({ ...base, id: `confirm_${r.id}`, kind: 'confirm', reason: `${r.booking.vendorName} says the job is done`, button: CONFIRM_JOB.homeButton });
      continue;
    }
    const visit = r.booking?.stage === 'visit' && !r.ended ? Date.parse(r.booking.visitAt ?? '') : NaN;
    const days = lagosDay(visit) - lagosDay(now);
    if (visit > now && days <= 1) {
      const time = visitTime(r.booking?.visitAt)?.split(', ')[1];
      rows.visit.push({ ...base, id: `visit_${r.id}`, kind: 'visit', reason: `Visit ${days === 0 ? 'today' : 'tomorrow'}, ${time}`, button: 'Open' });
    }
    if (r.status === 'quotes_ready' && r.quotes.length > 0) {
      const ends = r.quotes.map((q) => q.validUntil).filter((v): v is string => Boolean(v) && Date.parse(v ?? '') > now).sort()[0];
      const left = timeLeft(ends, now);
      rows.quotes.push({ ...base, id: `quotes_${r.id}`, kind: 'quotes', reason: `${countOf(r.quotes.length, 'quote')} waiting${left ? ` · expires in ${left}` : ''}`, button: 'Review' });
    }
  }
  return [...rows.confirm, ...rows.visit, ...rows.quotes];
}
