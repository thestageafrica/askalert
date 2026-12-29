import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AdminRole } from '../lib/roles';
import { TERMS_START, drawSchema, type PrizeCampaign, type PrizeDraw, type PrizeWinner } from '../lib/prize-admin';
import { PrizeDrawDesk, mayGive } from './prize-draw-desk';

vi.stubGlobal('React', React);
const campaign = { id: 'c1', title: 'A generator', prize_type: 'PHYSICAL', status: 'CLOSED', drand_round: 1000000 } as PrizeCampaign;
const draw: PrizeDraw = { campaign_id: 'c1', status: 'ASKED', mine: true, asked_at: '2027-03-02T00:00:00Z', approved_at: null, run_at: null, tries: 0, can_reduce: false, reduced: false, entries_count: null, winning_ticket: null, winners: [] };
const winner: PrizeWinner = { id: 'w1', user_id: 'u1', ticket: 7, place: 1, status: 'VERIFIED', claim_by: '2027-03-09T00:00:00Z', reason: null, has_details: true, proof: null, steps: [] };
const show = (d?: PrizeDraw, role: AdminRole = 'super_admin', c: Partial<PrizeCampaign> = {}) =>
  renderToStaticMarkup(<PrizeDrawDesk campaign={{ ...campaign, ...c }} draw={d} role={role} call={async () => true} reload={async () => undefined} onAsk={() => undefined} />);
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)/g)].map((m) => m[1]);

describe('the draw desk', () => {
  it('needs two super admins: the one who asked has no confirm button', () => {
    expect(show(undefined, 'super_admin', { status: 'LIVE' })).toBe('');
    expect(buttons(show())).toEqual(['Run draw']);
    expect(buttons(show(undefined, 'operations'))).toEqual([]);
    expect(buttons(show(draw))).toEqual([]);
    expect(buttons(show({ ...draw, mine: false }))).toEqual(['Confirm the draw']);
  });
  it('offers to go on without the public number only when the server allows it', () => {
    expect(buttons(show({ ...draw, status: 'APPROVED', tries: 2 }))).toEqual([]);
    expect(buttons(show({ ...draw, status: 'APPROVED', tries: 3, can_reduce: true }))).toEqual(['Draw without the public number']);
  });
  it('gives an item only with a scanned photo, and a money prize only with a bank reference', () => {
    const drawn: PrizeDraw = { ...draw, status: 'DRAWN', entries_count: 9, winning_ticket: 7, winners: [winner] };
    expect(show(drawn)).toMatch(/<button[^>]*disabled=""[^>]*>Handed over/);
    expect(show({ ...drawn, winners: [{ ...winner, proof: 'clean' }] })).not.toMatch(/<button[^>]*disabled=""[^>]*>Handed over/);
    expect(show(drawn, 'super_admin', { prize_type: 'CASH' })).toMatch(/<button[^>]*disabled=""[^>]*>Paid/);
    expect([mayGive('finance', 'CASH'), mayGive('operations', 'CASH'), mayGive('finance', 'PHYSICAL'), mayGive('operations', 'PHYSICAL'), mayGive('support', 'PHYSICAL')]).toEqual([true, false, false, true, false]);
    expect(buttons(show(drawn, 'support'))).toEqual([]);
    expect(drawSchema.safeParse([drawn]).success).toBe(true);
  });
  it('the starting terms cover each point the lawyer must see and promise nothing', () => {
    for (const word of ['18 or older', 'removed', 'public random number', 'One ticket is drawn', '7 days', 'money', 'Contact', 'cancel', 'Free entry']) expect(TERMS_START).toContain(word);
    expect(TERMS_START).not.toMatch(/guaranteed|you will win|lucky/i);
  });
});
