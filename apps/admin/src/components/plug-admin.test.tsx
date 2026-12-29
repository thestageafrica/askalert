import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PlugCodeResult, PlugReportBody, PlugReviewItem } from './plug-admin-view';
import { PlugGoLive } from './plug-switches';
import { can } from '../lib/permissions';
import { budgetWords, evidenceText, funnelRows, plugCsv, plugProblem, share, type PlugReport, type PlugReview } from '../lib/plug-admin';
import { mayOpenPage } from '../lib/roles';

vi.stubGlobal('React', React);
vi.mock('../lib/admin-store', () => ({ useAdminStore: () => ({ role: 'super_admin' }) }));
const review: PlugReview = { id: 'r1', referral_id: 'f1', reason_code: 'burst', evidence: { friends: 5, minutes: 60 }, note: null, created_at: '2026-03-01T23:30:00Z', decided_at: null, referral_status: 'JOINED', mode: 'buyer', referrer_id: '11111111-1111', invitee_id: '22222222-2222' };
const report: PlugReport = { funnel: [10, 8, 4, 4, 2, 1], reward_cost_minor: 500000, cleared_commission_minor: 300000, sign_ups: 40, sources: { LINK: 6, TYPED: 2, WHATSAPP: 0, LATE_ENTRY: 0 }, joined: 8, flagged: 2, budget: { budget_minor: 10000000, spent_minor: 8500000, level: 'warning' } };

describe('the go-live checklist', () => {
  it('stays not ready until the privacy confirmation is recorded, and then shows who can check it', () => {
    const none = renderToStaticMarkup(<PlugGoLive list={{ on: false, card_days: 180, privacy: null }} onRecord={async () => undefined} />);
    expect(none).toMatch(/Not ready.*Record it.*after 180 days/s);
    const done = renderToStaticMarkup(<PlugGoLive list={{ on: false, card_days: 90, privacy: { at: '2026-12-29T10:00:00Z', note: 'Published with the new card sentence', page: 'https://www.askalert.com/privacy/' } }} onRecord={async () => undefined} />);
    expect(done).toMatch(/Ready.*29 Dec 2026/s);
    expect(done).not.toContain('Record it');
    expect(plugProblem('plug_privacy_required')).toContain('Privacy Policy');
  });
});

describe('the Plug console', () => {
  it('works out the drop-off and shares without dividing by nothing', () => {
    expect(funnelRows(report.funnel).map((r) => r.lost)).toEqual([null, 20, 50, 0, 50, 50]);
    expect(funnelRows([0, 0, 0, 0, 0, 0]).every((r) => r.lost === null)).toBe(true);
    expect([share(2, 8), share(1, 3), share(0, 0)]).toEqual(['25%', '33.3%', 'None yet']);
  });
  it('says when the budget is nearly used and when it has stopped', () => {
    expect(budgetWords(report.budget)).toMatch(/85,000.*of.*100,000.*At 100%/);
    expect(budgetWords({ ...report.budget, level: 'stopped' })).toContain('no new reward is given');
  });
  it('puts only the named columns in the file, and no formula', () => {
    const csv = plugCsv('referrals', [{ id: 'a', status: 'JOINED', flag: '=1+1', referrer_id: 'secret', phone: '0800' }]);
    expect(csv?.split('\n')[0]).toBe('id,status,mode,source,created_at,joined_at,cleared_at,flag,end_reason');
    expect(csv).not.toMatch(/secret|0800/);
    expect(csv).toContain(`"'=1+1"`);
    expect(plugCsv('rewards', { not: 'a list' })).toBeNull();
  });
  it('shows a review with its evidence, and buttons only to those who may decide', () => {
    const show = (editable: boolean, row = review) => renderToStaticMarkup(<PlugReviewItem row={row} editable={editable} ask={() => {}} />);
    expect(evidenceText(review.evidence)).toBe('5 friends, 60 minutes');
    expect(show(true)).toMatch(/Many friends in a short time.*2 Mar 2026.*Approve.*Reject/s);
    expect(show(false)).not.toContain('<button');
    expect(show(true, { ...review, decided_at: '2026-03-02T00:00:00Z' })).not.toContain('<button');
  });
  it('shows cost against commission, and a code without its owner', () => {
    expect(renderToStaticMarkup(<PlugReportBody report={report} />)).toMatch(/Rewards cost more by.*2,000/s);
    const found = { found: true as const, code_id: 'c-id', status: 'ACTIVE', mode: 'buyer', created_at: '2026-03-01T00:00:00Z', revoked_at: null, joined: 3, cleared: 1, ended: 0, flagged: 0 };
    expect(renderToStaticMarkup(<PlugCodeResult code={found} onRevoke={() => {}} />)).toMatch(/3 joined, 1 cleared.*Revoke/s);
    expect(renderToStaticMarkup(<PlugCodeResult code={{ ...found, status: 'REVOKED' }} onRevoke={() => {}} />)).not.toContain('<button');
    expect(renderToStaticMarkup(<PlugCodeResult code={{ found: false }} onRevoke={null} />)).toContain('No code like that');
  });
  it('gives finance the page, support the queue and only operations the reversal', () => {
    expect(mayOpenPage('finance', '/plug')).toBe(true);
    expect([can('support', 'admin_plug_review'), can('support', 'admin_plug_end_referral'), can('operations', 'admin_plug_end_referral'), can('finance', 'admin_plug_review'), can('read_only', 'admin_plug_find_code')]).toEqual([true, false, true, false, false]);
    expect(plugProblem('already_decided')).toContain('already decided');
  });
});
