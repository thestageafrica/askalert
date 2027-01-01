import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { AccountView, Appeal } from '../lib/account-actions';

let Panel: typeof import('./account-panel').AccountPanel;
let Card: typeof import('./appeals-view').AppealCard;
beforeAll(async () => {
  vi.stubGlobal('React', React);
  Panel = (await import('./account-panel')).AccountPanel;
  Card = (await import('./appeals-view')).AppealCard;
}, 120_000);

const view = (over: Partial<AccountView>): AccountView => ({
  mode: 'on', state: 'active', until: null, since: null, reason: null, payouts_open: false, can_act: true, can_ban: true, staff: false, restrict_days: 30, suspend_days: 7, restrictions: [], history: [], appeal: null, would_block: 0,
  open_bookings: [], waiting_payouts: { count: 0, amount_minor: 0 }, open_refunds: 0, ...over,
});
const draw = (over: Partial<AccountView>) => renderToStaticMarkup(<Panel userId="u1" data={view(over)} />);
const off = (html: string, label: string) => new RegExp(`<button[^>]* disabled=""[^>]*>${label}</button>`).test(html);

describe('the account panel', () => {
  it('each role gets the buttons it may use', () => {
    expect(['Restrict', 'Suspend', 'Ban', 'Restore'].map((l) => off(draw({}), l))).toEqual([false, false, false, true]);
    expect(['Restrict', 'Suspend', 'Ban'].map((l) => off(draw({ can_ban: false }), l))).toEqual([false, false, true]);
    expect(['Restrict', 'Suspend', 'Ban', 'Restore'].every((l) => off(draw({ can_act: false, can_ban: false, state: 'suspended' }), l))).toBe(true);
    expect(off(draw({ state: 'banned', can_ban: false }), 'Restore')).toBe(true);
  });
  it('a staff account cannot be stopped here', () => {
    expect(['Restrict', 'Suspend', 'Ban'].every((l) => off(draw({ staff: true }), l))).toBe(true);
  });
  it('lists what is paused, by whom and until when', () => {
    const html = draw({ restrictions: [{ id: 'r1', feature: 'create_request', until: '2027-01-14T09:00:00Z', reason: 'abuse', by: 'Support' }] });
    expect(html).toContain('Until 14 Jan 2027 · abuse report · by Support');
    expect(html).toContain('Restricted');
  });
  it('says when nothing is really blocked, and names what staff must finish', () => {
    expect(draw({ mode: 'off' })).toContain('nothing is blocked yet');
    const html = draw({ state: 'suspended', waiting_payouts: { count: 1, amount_minor: 4500000 }, open_refunds: 2 });
    expect(html).toContain('1 payout waiting');
    expect(html).toContain('2 refunds not finished');
  });
});

describe('an appeal', () => {
  const row: Appeal = { id: 'a1', user_id: 'u1', body: 'It was not me.', photos: [], status: 'open', sent_at: '2027-01-02T09:00:00Z', decided_at: null, answer: '', by: null, action: 'ban', features: [], reason: 'spam', note: '', until: null, actioned_at: '2027-01-01T09:00:00Z', earlier: 1 };
  it('about a ban waits for a super admin', () => {
    const shown = (ban: boolean) => renderToStaticMarkup(<Card row={row} canDecide canOverturnBan={ban} onDecide={async () => null} />);
    expect(off(shown(false), 'Overturn')).toBe(true);
    expect(off(shown(true), 'Overturn')).toBe(false);
    expect(shown(true)).toContain('1 earlier action');
  });
});

describe('the chips at the top of the page', () => {
  it('follow the account record, and an appeal shows beside them', async () => {
    const { accountChips } = await import('../lib/account-actions');
    const words = (over: Partial<AccountView>, other = { deleted: false, roleStopped: false }) => accountChips(view(over), other).map((c) => c.text);
    expect(words({})).toEqual(['Active']);
    expect(words({ state: 'suspended', appeal: { id: 'a', at: '2027-01-01T00:00:00Z' } })).toEqual(['Suspended', 'Appeal waiting']);
    expect(words({ state: 'banned' })).toEqual(['Banned']);
    expect(words({ restrictions: [{ id: 'r', feature: 'chat', until: '2027-01-14T09:00:00Z', reason: 'abuse', by: 'Support' }] })).toEqual(['Restricted']);
    expect(words({}, { deleted: true, roleStopped: false })).toEqual(['Account deleted']);
    expect(words({}, { deleted: false, roleStopped: true })).toEqual(['Suspended']);
  });
});
