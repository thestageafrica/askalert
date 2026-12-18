import { describe, expect, it } from 'vitest';
import { renderEmail } from './email';
import { signUnsubscribeToken, unsubscribeHeaders, unsubscribeLinks, verifyUnsubscribeToken } from './unsubscribe';

const SECRET = 'test-unsubscribe-secret';
const UID = '11111111-1111-4111-8111-111111111111';
const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const sign = (group: 'quotes' | 'booking' | 'messages' | 'reminders' = 'quotes', mode: 'buyer' | 'vendor' = 'buyer') =>
  signUnsubscribeToken({ uid: UID, mode, group }, SECRET, { nowMs: NOW });

describe('unsubscribe token', () => {
  it('a valid token names the person, mode and group, and carries no address or name', async () => {
    const token = await sign('reminders', 'vendor');
    const verdict = await verifyUnsubscribeToken(token, SECRET, { nowMs: NOW + 1000 });
    expect(verdict).toEqual({ ok: true, payload: { uid: UID, mode: 'vendor', group: 'reminders', exp: NOW + 30 * 24 * 3600 * 1000 } });
    expect(JSON.stringify(verdict)).not.toMatch(/@|\+234/);
  });

  it('an expired token is refused', async () => {
    const token = await sign();
    expect(await verifyUnsubscribeToken(token, SECRET, { nowMs: NOW + 31 * 24 * 3600 * 1000 })).toEqual({ ok: false, code: 'expired' });
  });

  it('a tampered token is refused (body changed, signature changed, other secret)', async () => {
    const token = await sign('quotes');
    const [body, sig] = token.split('.');
    const other = await sign('booking');
    expect(await verifyUnsubscribeToken(`${other.split('.')[0]}.${sig}`, SECRET, { nowMs: NOW })).toEqual({ ok: false, code: 'tampered' });
    expect(await verifyUnsubscribeToken(`${body}.${sig!.slice(0, -2)}AA`, SECRET, { nowMs: NOW })).toEqual({ ok: false, code: 'tampered' });
    expect(await verifyUnsubscribeToken(token, 'another-secret', { nowMs: NOW })).toEqual({ ok: false, code: 'tampered' });
  });

  it('a token for one group does not turn off another', async () => {
    const token = await sign('quotes');
    expect(await verifyUnsubscribeToken(token, SECRET, { nowMs: NOW, expectGroup: 'booking' })).toEqual({ ok: false, code: 'wrong_group' });
    expect(await verifyUnsubscribeToken(token, SECRET, { nowMs: NOW, expectGroup: 'quotes' })).toMatchObject({ ok: true });
    expect(await verifyUnsubscribeToken(token, SECRET, { nowMs: NOW, expectMode: 'vendor' })).toEqual({ ok: false, code: 'wrong_mode' });
  });

  it('junk is malformed, never an exception', async () => {
    for (const junk of ['', 'abc', 'a.b.c', '....', '%%%.%%%', 'x'.repeat(700)]) {
      const verdict = await verifyUnsubscribeToken(junk, SECRET, { nowMs: NOW });
      expect(verdict.ok).toBe(false);
    }
  });

  it('signing without a secret fails loudly', async () => {
    await expect(signUnsubscribeToken({ uid: UID, mode: 'buyer', group: 'quotes' }, '')).rejects.toThrow('unsubscribe_secret_missing');
  });
});

describe('unsubscribe link and headers in an email', () => {
  const base = {
    subject: 'A quote', label: 'Your request', heading: 'A quote', intro: 'You have a new quote.', button: { label: 'Open', path: '/app/requests/' },
    footnote: 'Short note.', manage: 'buyer' as const, logoUrl: 'https://www.askalert.com/logo.png', siteUrl: 'https://www.askalert.com',
  };

  it('shows the unsubscribe link in html and text when one is given, and not when it is left out (locked messages)', async () => {
    const { pageUrl } = unsubscribeLinks(await sign(), 'https://www.askalert.com', 'https://x.supabase.co/functions/v1');
    const withLink = renderEmail({ ...base, unsubscribeUrl: pageUrl });
    expect(withLink.html).toContain('Unsubscribe from these emails');
    expect(withLink.html).toContain('https://www.askalert.com/unsubscribe/?t=');
    expect(withLink.text).toContain('Unsubscribe from these emails: https://www.askalert.com/unsubscribe/?t=');
    const locked = renderEmail(base);
    expect(locked.html).not.toContain('Unsubscribe');
    expect(locked.text).not.toContain('Unsubscribe');
  });

  it('an unsubscribe link that is not https is ignored', () => {
    expect(renderEmail({ ...base, unsubscribeUrl: 'http://evil.test/u' }).html).not.toContain('Unsubscribe');
  });

  it('the headers are the one-click pair', () => {
    expect(unsubscribeHeaders('https://x.supabase.co/functions/v1/unsubscribe?t=abc')).toEqual({
      'List-Unsubscribe': '<https://x.supabase.co/functions/v1/unsubscribe?t=abc>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });
});
