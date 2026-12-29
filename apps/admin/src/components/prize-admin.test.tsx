import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PrizeCampaignCard } from './prize-admin-view';
import { can } from '../lib/permissions';
import { prizeEnd, prizeFields, prizeForm, prizeSchema, type PrizeCampaign } from '../lib/prize-admin';

vi.stubGlobal('React', React);
vi.mock('../lib/admin-store', () => ({ useAdminStore: () => ({ role: 'super_admin' }) }));
const draft: PrizeCampaign = {
  id: 'c1', title: 'A generator', description: '', prize_type: 'PHYSICAL', prize_value_kobo: 50000000, period_months: 1, starts_on: '2027-01-31', ends_at: '2027-02-27T23:00:00Z', closes_at: '2027-02-25T23:00:00Z', status: 'DRAFT',
  max_entries_per_user: 3, min_job_value_kobo: 0, entries_per_referrals: 5, eligible_mode: 'buyer', terms_version: 1, terms_text: 'Terms', seed_commitment: null, free_entry_enabled: false, frozen_at: null, entries_hash: null, drand_round: null,
  cancel_reason: null, entries: 0, removed: 0, checks: { legal: false, terms: true, image: false, seed: false, dates: true, alone: true }, image: null,
};

describe('the Prize Draw admin page', () => {
  it('works out the end date like the server, short months included', () => {
    expect([prizeEnd('2027-01-31', 1), prizeEnd('2027-01-15', 3), prizeEnd('2027-11-30', 3), prizeEnd('', 1)]).toEqual(['2027-02-28', '2027-04-15', '2028-02-29', null]);
  });
  it('turns naira into whole kobo and says what is wrong', () => {
    const form = { ...prizeForm(), title: 'A phone', value: '350,000.50', starts_on: '2027-01-01' };
    expect(prizeFields(form)).toMatchObject({ prize_value_kobo: 35000050, period_months: 1, max_entries_per_user: 3, free_entry_enabled: false });
    expect(prizeFields({ ...form, value: '0' })).toContain('worth');
    expect(prizeFields({ ...form, starts_on: '' })).toContain('first day');
    expect(prizeFields({ ...form, cap: '11' })).toContain('1 to 10');
    expect(prizeFields(prizeForm(draft))).toMatchObject({ title: 'A generator', prize_value_kobo: 50000000 });
  });
  it('does not offer to go live until every line of the checklist is yes, and never a way to change tickets', () => {
    const show = (c: PrizeCampaign, editable = true) => renderToStaticMarkup(<PrizeCampaignCard campaign={c} editable={editable} onEdit={() => {}} onAsk={() => {}} call={async () => true} reload={async () => {}} />);
    expect(show(draft)).toMatch(/<button[^>]*disabled=""[^>]*>Go live/);
    expect(show(draft)).toContain('Record the lawyer');
    const ready = { ...draft, seed_commitment: 'a'.repeat(64), checks: { legal: true, terms: true, image: true, seed: true, dates: true, alone: true } };
    expect(show(ready)).not.toMatch(/<button[^>]*disabled=""[^>]*>Go live/);
    const live = show({ ...ready, status: 'LIVE', entries: 4, removed: 1 });
    expect(live).toContain('4 tickets in, 1 removed');
    expect([...live.matchAll(/<button[^>]*>([^<]*)/g)].map((m) => m[1])).toEqual(['Cancel the draw']);
    expect(show(ready, false)).not.toContain('<button');
  });
  it('reads the server’s list, and only a super admin changes it', () => {
    expect(prizeSchema.safeParse({ on: false, signoffs: [], campaigns: [draft] }).success).toBe(true);
    expect([can('super_admin', 'admin_save_prize_campaign'), can('operations', 'admin_save_prize_campaign'), can('finance', 'admin_prize_go_live')]).toEqual([true, false, false]);
  });
});
