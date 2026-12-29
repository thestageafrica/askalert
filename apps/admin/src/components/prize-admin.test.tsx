import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PrizeCampaignCard } from './prize-admin-view';
import { can } from '../lib/permissions';
import { keyWords, openDetails, prizeEnd, prizeFields, prizeForm, prizeSchema, type PrizeCampaign } from '../lib/prize-admin';

vi.stubGlobal('React', React);
vi.mock('../lib/admin-store', () => ({ useAdminStore: () => ({ role: 'super_admin' }) }));
const draft: PrizeCampaign = {
  id: 'c1', title: 'A generator', description: '', prize_type: 'PHYSICAL', prize_value_kobo: 50000000, period_months: 1, starts_on: '2027-01-31', ends_at: '2027-02-27T23:00:00Z', closes_at: '2027-02-25T23:00:00Z', status: 'DRAFT',
  max_entries_per_user: 3, min_job_value_kobo: 0, entries_per_referrals: 5, eligible_mode: 'buyer', terms_version: 1, terms_text: 'Terms', seed_commitment: null, free_entry_enabled: false, frozen_at: null, entries_hash: null, drand_round: null,
  cancel_reason: null, entries: 0, removed: 0, checks: { legal: false, key: false, terms: true, image: false, seed: false, dates: true, alone: true }, image: null,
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
    expect(show(draft)).toContain('Set the secret PRIZE_WINNER_KEY');
    const ready = { ...draft, seed_commitment: 'a'.repeat(64), checks: { legal: true, key: true, terms: true, image: true, seed: true, dates: true, alone: true } };
    expect(show(ready)).not.toMatch(/<button[^>]*disabled=""[^>]*>Go live/);
    const live = show({ ...ready, status: 'LIVE', entries: 4, removed: 1 });
    expect(live).toContain('4 tickets in, 1 removed');
    expect([...live.matchAll(/<button[^>]*>([^<]*)/g)].map((m) => m[1])).toEqual(['Cancel the draw']);
    expect(show(ready, false)).not.toContain('<button');
  });
  it('says clearly when the key for the winners’ details is missing, late or lost', () => {
    const now = new Date().toISOString();
    expect(keyWords({ ready: true, seen_at: now, unreadable: 0 })).toBeNull();
    for (const seen_at of [null, now]) expect(keyWords({ ready: false, seen_at, unreadable: 0 })).toContain('PRIZE_WINNER_KEY is not set');
    expect(keyWords({ ready: false, seen_at: '2026-01-01T00:00:00Z', unreadable: 0 })).toContain('has not reported');
    expect(keyWords({ ready: true, seen_at: now, unreadable: 2 })).toContain('2 winners');
  });
  it('opens details on the server and says why when it cannot', async () => {
    const client = (reply: { data: unknown; error: unknown }) => ({ functions: { invoke: vi.fn(async () => reply) } });
    expect(await openDetails(client({ data: { ok: true, details: { name: 'A' } }, error: null }), 'w', 'why')).toEqual({ details: { name: 'A' }, problem: null });
    const refused = await openDetails(client({ data: null, error: { context: new Response(JSON.stringify({ ok: false, code: 'fresh_code_required' }), { status: 403 }) } }), 'w', 'why');
    expect(refused.problem).toContain('authenticator code');
    expect((await openDetails(client({ data: null, error: new Error('x') }), 'w', 'why')).problem).toContain('did not work');
    expect([can('super_admin', 'admin_prize_details'), can('finance', 'admin_prize_details'), can('operations', 'admin_prize_details')]).toEqual([true, false, false]);
  });
  it('reads the server’s list, and only a super admin changes it', () => {
    expect(prizeSchema.safeParse({ on: false, key: { ready: false, seen_at: null, unreadable: 0 }, signoffs: [], campaigns: [draft] }).success).toBe(true);
    expect([can('super_admin', 'admin_save_prize_campaign'), can('operations', 'admin_save_prize_campaign'), can('finance', 'admin_prize_go_live')]).toEqual([true, false, false]);
  });
});
