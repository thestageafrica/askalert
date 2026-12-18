import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFS, LOCKED_LINE, PREF_GROUPS, applyToggle, confirmUnsubscribe, settingsPath } from './prefs';

describe('notification settings logic', () => {
  it('everything defaults on, in both modes', () => {
    for (const mode of ['buyer', 'vendor'] as const) {
      const p = DEFAULT_PREFS(mode);
      expect([p.email, p.whatsapp, p.push]).toEqual([true, true, true]);
      expect(Object.values(p.email_groups).every(Boolean)).toBe(true);
      expect(Object.values(p.whatsapp_groups).every(Boolean)).toBe(true);
    }
  });

  it('a group off changes only that channel and that group', () => {
    const next = applyToggle(DEFAULT_PREFS('buyer'), 'email', 'quotes', false);
    expect(next.email_groups).toEqual({ quotes: false, booking: true, messages: true, reminders: true });
    expect(next.whatsapp_groups.quotes).toBe(true);
    expect([next.email, next.whatsapp, next.push]).toEqual([true, true, true]);
  });

  it('a master switch changes only that channel; push has no groups', () => {
    const next = applyToggle(DEFAULT_PREFS('vendor'), 'whatsapp', null, false);
    expect([next.email, next.whatsapp, next.push]).toEqual([true, false, true]);
    expect(applyToggle(DEFAULT_PREFS('vendor'), 'push', 'quotes', false)).toEqual(DEFAULT_PREFS('vendor'));
  });

  it('has the four groups, worded for each mode, and the locked line', () => {
    expect(PREF_GROUPS.map((g) => g.key)).toEqual(['quotes', 'booking', 'messages', 'reminders']);
    expect(PREF_GROUPS.find((g) => g.key === 'messages')!.label).toEqual({ buyer: 'Messages from vendors', vendor: 'Messages from buyers' });
    expect(LOCKED_LINE).toBe('Always sent: sign-in, security, payments');
  });

  it('copy rules: no escrow, hold, protected or staged wording, and no budget wording vendor-facing', () => {
    const text = JSON.stringify(PREF_GROUPS) + LOCKED_LINE;
    expect(text).not.toMatch(/escrow|\bhold|\bheld\b|protected|staged|paystack|budget/i);
  });

  it('settings live at the served static paths', () => {
    expect(settingsPath('buyer')).toBe('/app/notifications/settings/');
    expect(settingsPath('vendor')).toBe('/vendor/notifications/settings/');
  });
});

describe('the unsubscribe page call', () => {
  const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it('turns the group off with the signed token and says which', async () => {
    const f = reply(200, { ok: true, mode: 'vendor', group: 'reminders' });
    expect(await confirmUnsubscribe('tok', 'https://x.supabase.co', f)).toEqual({ ok: true, mode: 'vendor', group: 'reminders' });
    expect(f).toHaveBeenCalledWith('https://x.supabase.co/functions/v1/unsubscribe', expect.objectContaining({ method: 'POST', body: JSON.stringify({ token: 'tok' }) }));
  });

  it('expired, invalid and failed links are told apart', async () => {
    expect(await confirmUnsubscribe('tok', 'https://x.supabase.co', reply(410, { ok: false }))).toEqual({ ok: false, reason: 'expired' });
    expect(await confirmUnsubscribe('tok', 'https://x.supabase.co', reply(400, { ok: false }))).toEqual({ ok: false, reason: 'invalid' });
    expect(await confirmUnsubscribe('tok', 'https://x.supabase.co', reply(500, { ok: false }))).toEqual({ ok: false, reason: 'failed' });
    expect(await confirmUnsubscribe('', 'https://x.supabase.co')).toEqual({ ok: false, reason: 'invalid' });
  });
});
