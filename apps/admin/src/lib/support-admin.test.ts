import { describe, expect, it } from 'vitest';
import { mayOpenPage } from './roles';
import { can } from './permissions';
import { dueLabel, queueArgs, waitingAge } from './support-admin';

const now = Date.parse('2026-12-16T12:00:00Z');

describe('waitingAge', () => {
  it('goes from calm to urgent as a case waits', () => {
    expect(waitingAge('2026-12-16T11:30:00Z', now)).toMatchObject({ label: 'Under 1 hour', tone: 'success' });
    expect(waitingAge('2026-12-16T02:00:00Z', now)).toMatchObject({ label: '10h', tone: 'warning' });
    expect(waitingAge('2026-12-14T08:00:00Z', now)).toMatchObject({ label: '2d 4h', tone: 'danger' });
  });
});

describe('the queue', () => {
  it('says how long is left before the reply target, then how late it is', () => {
    expect(dueLabel('2026-12-16T17:00:00Z', now)).toEqual({ label: '5h left', tone: 'neutral' });
    expect(dueLabel('2026-12-16T12:30:00Z', now)).toEqual({ label: '30m left', tone: 'warning' });
    expect(dueLabel('2026-12-15T09:00:00Z', now)).toEqual({ label: '1d 3h late', tone: 'danger' });
  });
  it('sends an unused filter as null, and the search words in the body only', () => {
    expect(queueArgs({ status: 'open', kind: '', category: 'payment', assignee: 'me', side: '', older: '24', search: '  leak ' })).toEqual({
      p_status: 'open', p_kind: null, p_category: 'payment', p_assignee: 'me', p_side: null, p_older_hours: 24, p_search: 'leak',
    });
  });
  it('finance opens the page and leaves notes but cannot answer; read-only staff do neither', () => {
    expect(mayOpenPage('finance', '/disputes')).toBe(true);
    expect([can('finance', 'admin_support_note'), can('finance', 'support_case_reply'), can('finance', 'admin_support_assign')]).toEqual([true, false, false]);
    expect([can('read_only', 'admin_support_note'), can('read_only', 'support_case_reply')]).toEqual([false, false]);
  });
});
