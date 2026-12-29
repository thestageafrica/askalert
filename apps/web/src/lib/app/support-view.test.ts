import { describe, expect, it } from 'vitest';
import type { SupportCase } from './support-remote';
import { caseChip, caseNote, caseRef, caseSteps, filterCases, groupByDay, needsYourReply, relativeTime, tabCounts } from './support-view';

const NOW = Date.parse('2026-12-15T12:00:00Z');
const make = (patch: Partial<SupportCase>): SupportCase => ({
  kind: 'claim',
  id: 'abcdef12-0000-0000-0000-000000000000',
  status: 'open',
  subject: 'Leaking pipe',
  message: 'It still leaks',
  opened_by: 'buyer',
  request_id: 'r1',
  booking_id: null,
  payout_frozen: false,
  resolution_note: null,
  created_at: '2026-12-14T09:00:00Z',
  job_title: 'Kitchen sink',
  job_ref: 'ASK-1',
  messages: [],
  photos: [],
  ...patch,
});
const msg = (mine: boolean, role: 'buyer' | 'vendor' | 'admin', at: string) => ({ id: at, role, mine, body: 'x', created_at: at, avatar_url: null });

describe('Dispute/Support view logic', () => {
  it('builds a reference people can quote', () => {
    expect(caseRef(make({}))).toBe('DS-ABCDEF');
    expect(caseRef(make({ kind: 'ticket' }))).toBe('SP-ABCDEF');
  });

  it('knows whose turn it is', () => {
    expect(needsYourReply(make({ messages: [msg(false, 'admin', '2026-12-15T10:00:00Z')] }))).toBe(true);
    expect(needsYourReply(make({ messages: [msg(true, 'buyer', '2026-12-15T10:00:00Z')] }))).toBe(false);
    expect(needsYourReply(make({ status: 'resolved', messages: [msg(false, 'admin', '2026-12-15T10:00:00Z')] }))).toBe(false);
    expect(caseNote(make({})).text).toBe('Waiting for AskAlert');
    expect(caseNote(make({ messages: [msg(false, 'admin', '2026-12-15T10:00:00Z')] }))).toEqual({ text: 'AskAlert replied. Your turn', tone: 'action' });
    expect(caseNote(make({ status: 'resolved' })).tone).toBe('done');
  });

  it('says whose turn it is on the chip, and where a joined message went', () => {
    expect(caseChip(make({ messages: [msg(false, 'admin', '2026-12-15T10:00:00Z')] }))).toBe('waiting');
    expect(caseChip(make({ status: 'in_progress' }))).toBe('in_progress');
    expect(caseNote(make({ kind: 'ticket', status: 'resolved' })).text).toBe('Answered');
    expect(caseNote(make({ kind: 'ticket', status: 'closed', joined_ref: 'SP-123456' })).text).toBe('Joined with SP-123456');
  });

  it('moves the progress bar with the status', () => {
    expect(caseSteps(make({})).current).toBe(0);
    expect(caseSteps(make({ status: 'under_review' })).current).toBe(1);
    expect(caseSteps(make({ kind: 'ticket', status: 'closed' })).steps[2]).toBe('Answered');
  });

  it('counts, filters and sorts by latest activity', () => {
    const a = make({ id: 'a1', created_at: '2026-12-10T00:00:00Z' });
    const b = make({ id: 'b1', created_at: '2026-12-11T00:00:00Z', subject: 'Late arrival' });
    const c = make({ id: 'c1', status: 'resolved', subject: 'Old one' });
    expect(tabCounts([a, b, c])).toEqual({ open: 2, closed: 1, all: 3 });
    expect(filterCases([a, b, c], 'open', '').map((x) => x.id)).toEqual(['b1', 'a1']);
    expect(filterCases([a, b, c], 'closed', '').map((x) => x.id)).toEqual(['c1']);
    expect(filterCases([a, b, c], 'all', 'late').map((x) => x.id)).toEqual(['b1']);
    expect(filterCases([a, b, c], 'all', 'ds-b1').map((x) => x.id)).toEqual(['b1']);
  });

  it('says how long ago in Lagos days', () => {
    expect(relativeTime('2026-12-15T11:58:00Z', NOW)).toBe('2 min ago');
    expect(relativeTime('2026-12-15T09:00:00Z', NOW)).toBe('3 h ago');
    expect(relativeTime('2026-12-14T09:00:00Z', NOW)).toBe('Yesterday');
  });

  it('groups messages under day headings', () => {
    const groups = groupByDay(
      [msg(true, 'buyer', '2026-12-14T09:00:00Z'), msg(false, 'admin', '2026-12-15T09:00:00Z'), msg(true, 'buyer', '2026-12-15T10:00:00Z')],
      NOW,
    );
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([['Yesterday', 1], ['Today', 2]]);
  });
});
