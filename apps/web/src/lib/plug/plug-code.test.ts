import { describe, expect, it, vi } from 'vitest';
import { cardParts, notePayerCard } from '../../../../../supabase/functions/_shared/plug-card';
import { SAME_TIME_MS, networkRange, plugCode, sameSecret, type PlugDeps, type PlugInput } from '../../../../../supabase/functions/_shared/plug-code';

const ID = '11111111-1111-4111-8111-111111111111';
function setup(over: Partial<PlugDeps> = {}) {
  let clock = 0;
  const tried: [string[], string][] = [];
  const waits: number[] = [];
  const deps: PlugDeps = {
    verifyCaptcha: async (token) => token === 'person',
    allowed: async (people, network) => { tried.push([people, network]); return true; },
    offer: async () => ({ on: true, bonus_minor: 0 }),
    open: async (code) => (code === 'GOODCODE' ? { id: ID, days: 30 } : null),
    codeOf: async (id) => (id === ID ? 'GOODCODE' : null),
    ticket: async ({ code, id }) => { clock += code === 'GOODCODE' ? 90 : 5; return code === 'GOODCODE' || id === ID ? ID : null; },
    late: async () => 'applied',
    userId: async () => 'user-1',
    now: () => clock,
    sleep: async (ms) => { waits.push(ms); clock += ms; },
    ...over,
  };
  const ask = (input: Partial<PlugInput>) => plugCode(deps, { action: 'check', code: 'GOODCODE', id: '', mode: 'buyer', device: 'dev', captchaToken: 'person', ip: '1.2.3.4', fromLinkServer: false, ...input });
  return { ask, tried, waits, time: () => clock };
}

describe('network ranges', () => {
  it('puts neighbouring addresses under one limit and leaves others apart', () => {
    expect(networkRange('1.2.3.4')).toBe(networkRange('1.2.3.200'));
    expect(networkRange('1.2.4.4')).not.toBe(networkRange('1.2.3.4'));
    expect(networkRange('2001:0DB8:1:2::9')).toBe('2001:db8:1::/48');
    expect(networkRange('2001:db8:1:ffff:1:2:3:4')).toBe('2001:db8:1::/48');
    expect(networkRange('2001:db8::1')).toBe('2001:db8:0::/48');
    expect(networkRange('')).toBe('');
  });
});

describe('the mark of a payer card', () => {
  it('needs all three parts, reads the same card the same way, and is skipped for anything else', async () => {
    const card = { first_6digits: '553188', last_4digits: '2950', expiry: '09/32' };
    expect(cardParts(card)).toBe(cardParts({ ...card, expiry: '0932' }));
    expect(cardParts({ ...card, expiry: '' })).toBeNull();
    expect(cardParts(undefined)).toBeNull();
    const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>): Promise<unknown> => ({ data: true }));
    await notePayerCard(rpc, 'AA-1', { payment_type: 'banktransfer' });
    expect(rpc).not.toHaveBeenCalled();
    // No secret here, so no mark can be made: the payment must still go on.
    await expect(notePayerCard(rpc, 'AA-1', { card })).resolves.toBeUndefined();
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['feature_on']);
  });

  it('is made only while Plug is on, and nothing readable leaves the function', async () => {
    const card = { first_6digits: '553188', last_4digits: '2950', expiry: '09/32' };
    const sign = vi.spyOn(crypto.subtle, 'sign');
    const logs = (['log', 'info', 'warn', 'error'] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
    vi.stubGlobal('Deno', { env: { get: () => 'a-test-secret' } });
    try {
      for (const answer of [{ data: false }, { data: null }, undefined]) {
        const off = vi.fn(async (_name: string, _args: Record<string, unknown>): Promise<unknown> => answer);
        await notePayerCard(off, 'AA-1', { card });
        expect(off).toHaveBeenCalledTimes(1);
      }
      expect(sign).not.toHaveBeenCalled();
      const on = vi.fn(async (_name: string, _args: Record<string, unknown>): Promise<unknown> => ({ data: true }));
      await notePayerCard(on, 'AA-1', { card });
      expect(on.mock.calls[1]).toEqual(['plug_note_card', { p_tx_ref: 'AA-1', p_mark: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
      expect(JSON.stringify(on.mock.calls)).not.toMatch(/553188|2950/);
      for (const log of logs) expect(log).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });
});

describe('checking a referral code', () => {
  it('gives a ticket for a good code, and one answer after one length of time for every other', async () => {
    const good = setup();
    expect(await good.ask({})).toEqual({ ok: true, ticket: ID });
    const bad = setup();
    expect(await bad.ask({ code: 'REVOKED2' })).toEqual({ ok: false, code: 'invalid' });
    expect(good.time()).toBe(SAME_TIME_MS);
    expect(bad.time()).toBe(SAME_TIME_MS);
  });

  it('needs Turnstile before anything is looked up, and counts the device and the network', async () => {
    const ticket = vi.fn(async () => ID);
    const { ask, tried } = setup({ ticket });
    expect(await ask({ captchaToken: '' })).toEqual({ ok: false, code: 'captcha' });
    expect(ticket).not.toHaveBeenCalled();
    await ask({});
    expect(tried).toEqual([[['d:dev'], 'n:1.2.3.0/24']]);
    expect(await setup({ allowed: async () => false }).ask({})).toEqual({ ok: false, code: 'rate_limited' });
  });

  it('late entry needs a signed-in person and counts the account too', async () => {
    expect(await setup({ userId: async () => null }).ask({ action: 'late' })).toEqual({ ok: false, code: 'not_signed_in' });
    const { ask, tried } = setup();
    expect(await ask({ action: 'late' })).toEqual({ ok: true });
    expect(tried[0]?.[0]).toEqual(['u:user-1', 'd:dev']);
    expect(await setup({ late: async () => 'not_usable' }).ask({ action: 'late' })).toEqual({ ok: false, code: 'not_usable' });
  });

  it('only the link server can open a link or turn an ID into a code', async () => {
    const { ask } = setup();
    for (const action of ['open', 'join', 'ticket']) expect(await ask({ action, id: ID })).toEqual({ ok: false, code: 'not_allowed' });
    expect(await ask({ action: 'open', fromLinkServer: true })).toEqual({ ok: true, id: ID, days: 30 });
    expect(await ask({ action: 'join', id: ID, fromLinkServer: true })).toEqual({ ok: true, join: 'GOODCODE' });
    expect(await ask({ action: 'ticket', id: 'x', fromLinkServer: true })).toEqual({ ok: false, code: 'invalid' });
  });

  it('an empty secret never matches', () => {
    expect(sameSecret('', '')).toBe(false);
    expect(sameSecret('abc', 'abd')).toBe(false);
    expect(sameSecret('abc', 'abc')).toBe(true);
  });
});
