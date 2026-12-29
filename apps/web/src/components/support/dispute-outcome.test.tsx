import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SupportCase } from '../../lib/app/support-remote';

vi.mock('../../lib/auth/supabase-auth', () => ({ authClient: () => null }));

const now = Date.parse('2027-01-02T10:00:00Z');
const base: SupportCase = {
  kind: 'claim', id: 'c1', status: 'open', subject: 'Leak', message: 'It leaks', opened_by: 'buyer', booking_id: 'b1', payout_frozen: true,
  resolution_note: null, created_at: '2027-01-01T10:00:00Z', job_title: null, job_ref: null, messages: [], photos: [],
  dispute: { words: null, respond_by: '2027-01-03T10:00:00Z', evidence_until: '2027-01-06T10:00:00Z', can_add: true, redo_at: null, appeal_until: null, appeal: null, refund_waiting: false },
};
const decided: SupportCase = {
  ...base, status: 'resolved', resolution_note: 'The photos show it was not finished.',
  dispute: { ...base.dispute!, respond_by: null, words: { decision: 'You get ₦5,000 back.', next_step: 'The refund is in the queue.' }, appeal_until: '2027-01-09T10:00:00Z' },
};

describe('the dispute parts of a case', () => {
  let ui: typeof import('./dispute-outcome');
  beforeAll(async () => {
    vi.stubGlobal('React', React);
    ui = await import('./dispute-outcome');
  });
  const decision = (item: SupportCase) => renderToStaticMarkup(<ui.DisputeDecision item={item} now={now} onChanged={async () => undefined} />);

  it('says how long this side can answer and add photos', () => {
    const html = renderToStaticMarkup(<ui.DisputeDeadlines item={base} now={now} />);
    expect(html).toMatch(/Please answer by/);
    expect(html).toMatch(/notes and photos until/);
    expect(renderToStaticMarkup(<ui.DisputeDeadlines item={{ ...base, dispute: { ...base.dispute!, can_add: false } }} now={now} />)).toMatch(/has ended/);
    expect(renderToStaticMarkup(<ui.DisputeDeadlines item={decided} now={now} />)).toBe('');
  });
  it('shows the decision, the next step and one appeal', () => {
    const html = decision(decided);
    expect(html).toMatch(/You get ₦5,000 back/);
    expect(html).toMatch(/The refund is in the queue/);
    expect(html).toMatch(/Appeal/);
    expect(html).not.toMatch(/escrow|\bheld\b|\bhold\b/i);
  });
  it('offers no appeal after one was sent or when the time has passed', () => {
    expect(decision({ ...decided, dispute: { ...decided.dispute!, appeal: { status: 'open', outcome: null } } })).toMatch(/Someone else at AskAlert is reading it/);
    expect(decision({ ...decided, dispute: { ...decided.dispute!, appeal_until: '2027-01-01T10:00:00Z' } })).not.toMatch(/appeal/i);
  });
});
