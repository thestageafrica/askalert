import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { AdminSupportCase } from '../../lib/support-admin';

vi.setConfig({ testTimeout: 30_000 });
beforeAll(() => vi.stubGlobal('React', React));
const seen = vi.hoisted(() => ({ role: 'support' }));
vi.mock('../../lib/admin-store', () => ({ useAdminStore: () => ({ role: seen.role }) }));
vi.mock('../../lib/admin-auth', () => ({ useAdminAuth: () => ({ user: { id: 's1' } }) }));

const item: AdminSupportCase = {
  kind: 'ticket', id: 't1', status: 'open', subject: 'Plan', message: 'How does it renew?', opened_by: 'buyer', booking_issue: false, booking_id: null, request_id: null,
  resolution_note: null, created_at: '2026-12-14T09:00:00Z', job_title: null, job_ref: null, messages: [], photos: [], category: 'payment', money: null, assignee: null,
  waiting_since: '2026-12-14T09:00:00Z', due_at: '2026-12-14T17:00:00Z', late: true, escalated: false, rating: null, rating_note: null, joined_ref: null, linked: null,
  linked_from: [], notes: [{ id: 'n1', body: 'Check the payout first', at: '2026-12-14T10:00:00Z', by: 'Ada' }],
};
const show = async (role: string) => {
  seen.role = role;
  const { CaseTools } = await import('./case-tools');
  return renderToStaticMarkup(<CaseTools item={item} staff={[{ id: 's1', name: 'Bola' }]} onChanged={async () => undefined} onOpen={() => undefined} />);
};

describe('staff tools on a case', () => {
  it('support can take it, note it and link it, and sees that it is late', async () => {
    const html = await show('support');
    for (const text of ['Take it', 'Add note', 'Link or join', 'late', 'Only staff can read these.']) expect(html).toContain(text);
  });
  it('finance can only leave a note; read-only staff only read', async () => {
    const finance = await show('finance');
    expect(finance).toContain('Add note');
    expect(finance).not.toContain('Take it');
    expect(finance).not.toContain('Link or join');
    const reader = await show('read_only');
    expect(reader).toContain('Check the payout first');
    expect(reader).not.toContain('Add note');
  });
});
