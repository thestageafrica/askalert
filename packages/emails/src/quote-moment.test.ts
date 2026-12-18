import { describe, expect, it } from 'vitest';
import {
  QUOTE_MOMENT_MILESTONES,
  QUOTE_MOMENT_WINDOW_MINUTES,
  decideQuoteMomentEmail,
  effectiveMilestone,
  quoteMomentRank,
  type OtherEmailDelivery,
} from './quote-moment';

const NOW = new Date('2026-12-18T10:00:00Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();

type Row = { id: string; milestone: string; status: string; createdAt: string };

/**
 * Drain a request's email queue the way the Edge Function does: one row at a time, lowest priority number first is NOT
 * assumed (the real order is creation order), and every send is recorded so the next row sees it.
 */
function drain(rows: Row[]): { sent: string[]; skipped: string[] } {
  const sent: string[] = [];
  const skipped: string[] = [];
  const state = rows.map((r) => ({ ...r }));
  for (const row of state) {
    const others: OtherEmailDelivery[] = state.filter((o) => o.id !== row.id);
    const decision = decideQuoteMomentEmail(row, others, NOW);
    if (decision.send) {
      row.status = 'sent';
      sent.push(row.milestone);
    } else {
      row.status = 'skipped';
      skipped.push(row.milestone);
    }
  }
  return { sent, skipped };
}

describe('one email per moment', () => {
  it('lists the six milestones, shortlist first', () => {
    expect([...QUOTE_MOMENT_MILESTONES].sort()).toEqual(
      ['first_quote', 'negotiation_update', 'quotes_ready', 'shortlist_ready', 'updated_quote', 'vendor_offer'].sort(),
    );
    expect(quoteMomentRank('shortlist_ready')).toBe(0);
    expect(quoteMomentRank('first_quote')).toBe(QUOTE_MOMENT_MILESTONES.length - 1);
    expect(quoteMomentRank('payment_due')).toBeNull();
  });

  it('a revised quote is read as updated_quote', () => {
    expect(effectiveMilestone('vendor_offer', { updated: true })).toBe('updated_quote');
    expect(effectiveMilestone('vendor_offer', { updated: false })).toBe('vendor_offer');
    expect(effectiveMilestone('first_quote', { updated: true })).toBe('first_quote');
  });

  it('every pair of milestones queued for the same moment sends exactly one email', () => {
    for (const a of QUOTE_MOMENT_MILESTONES) {
      for (const b of QUOTE_MOMENT_MILESTONES) {
        if (a === b) continue;
        for (const order of [
          [a, b],
          [b, a],
        ]) {
          const rows: Row[] = order.map((milestone, i) => ({ id: `r${i}`, milestone, status: 'queued', createdAt: minutesAgo(1) }));
          const { sent, skipped } = drain(rows);
          expect(sent, `${order.join(' then ')}`).toHaveLength(1);
          expect(skipped).toHaveLength(1);
        }
      }
    }
  });

  it('all six queued at once send exactly one: the shortlist', () => {
    const rows: Row[] = [...QUOTE_MOMENT_MILESTONES].reverse().map((milestone, i) => ({
      id: `r${i}`,
      milestone,
      status: 'queued',
      createdAt: minutesAgo(2),
    }));
    // First in the queue is first_quote. It must wait for the shortlist, which is queued behind it.
    const first = decideQuoteMomentEmail(rows[0]!, rows.slice(1), NOW);
    expect(first).toEqual({ send: false, note: 'same_moment' });
    const shortlist = rows.find((r) => r.milestone === 'shortlist_ready')!;
    expect(decideQuoteMomentEmail(shortlist, rows.filter((r) => r !== shortlist), NOW)).toEqual({ send: true });
  });

  it('an email already sent for this moment blocks the others', () => {
    const sent = { id: 'a', milestone: 'first_quote', status: 'sent', createdAt: minutesAgo(3) };
    const later = { id: 'b', milestone: 'shortlist_ready', createdAt: minutesAgo(0) };
    expect(decideQuoteMomentEmail(later, [sent], NOW)).toEqual({ send: false, note: 'same_moment' });
  });

  it('a new moment, outside the window, is a new email', () => {
    const old = { id: 'a', milestone: 'first_quote', status: 'sent', createdAt: minutesAgo(QUOTE_MOMENT_WINDOW_MINUTES + 5) };
    const next = { id: 'b', milestone: 'vendor_offer', createdAt: minutesAgo(0) };
    expect(decideQuoteMomentEmail(next, [old], NOW)).toEqual({ send: true });
  });

  it('other milestones and skipped or failed rows never block', () => {
    const next = { id: 'b', milestone: 'first_quote', createdAt: minutesAgo(0) };
    expect(decideQuoteMomentEmail(next, [{ id: 'a', milestone: 'payment_due', status: 'sent', createdAt: minutesAgo(1) }], NOW)).toEqual({ send: true });
    expect(decideQuoteMomentEmail(next, [{ id: 'a', milestone: 'shortlist_ready', status: 'skipped', createdAt: minutesAgo(1) }], NOW)).toEqual({ send: true });
    expect(decideQuoteMomentEmail({ id: 'x', milestone: 'payment_due', createdAt: minutesAgo(0) }, [{ id: 'a', milestone: 'first_quote', status: 'sent', createdAt: minutesAgo(1) }], NOW)).toEqual({ send: true });
  });
});
