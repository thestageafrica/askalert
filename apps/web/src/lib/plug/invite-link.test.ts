import { afterEach, describe, expect, it, vi } from 'vitest';
import { INVITE_COOKIE, handleInvite, type InviteEnv } from './invite-link';

const ID = '11111111-1111-4111-8111-111111111111';
const SITE = 'https://www.askalert.com';
const env: InviteEnv = { PLUG_LINK_SECRET: 's3cret', NEXT_PUBLIC_SUPABASE_URL: 'https://db.test', NEXT_PUBLIC_WHATSAPP_NUMBER: '+234 800 111 2222' };
const cookie = `other=1; ${INVITE_COOKIE}=${ID}`;

function server(reply: object) {
  const calls: { url: string; secret: string | null; body: Record<string, string> }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, secret: new Headers(init.headers).get('x-plug-secret'), body: JSON.parse(String(init.body)) as Record<string, string> });
    return new Response(JSON.stringify(reply));
  });
  return calls;
}
const get = (path: string, headers: Record<string, string> = {}, e = env) => handleInvite(new Request(`${SITE}${path}`, { headers }), e);
afterEach(() => vi.unstubAllGlobals());

describe('the invite link', () => {
  it('sets a cookie scripts cannot read, without the code, and moves to an address without the code', async () => {
    const calls = server({ ok: true, id: ID, days: 30 });
    const res = await get('/p/K7M3QAB9', { 'cf-connecting-ip': '1.2.3.4' });
    expect([res.status, res.headers.get('location'), res.headers.get('cache-control')]).toEqual([302, '/invite/', 'no-store']);
    expect(res.headers.get('set-cookie')).toBe(`${INVITE_COOKIE}=${ID}; Path=/p; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`);
    expect(JSON.stringify([...res.headers])).not.toContain('K7M3QAB9');
    expect(calls[0]).toMatchObject({ url: 'https://db.test/functions/v1/plug-code', secret: 's3cret', body: { action: 'open', code: 'K7M3QAB9', ip: '1.2.3.4' } });
  });

  it('a revoked or unknown code, or a missing secret, gives the friendly page and sets nothing', async () => {
    server({ ok: false, code: 'invalid' });
    const res = await get('/p/K7M3QAB9/');
    expect([res.headers.get('location'), res.headers.get('set-cookie')]).toEqual(['/invite/?state=unknown', null]);
    const calls = server({ ok: true, id: ID });
    expect((await get('/p/K7M3QAB9', {}, {})).headers.get('location')).toBe('/invite/?state=unknown');
    expect((await get('/p/%E0%A4%A')).headers.get('location')).toBe('/invite/?state=unknown');
    expect(calls).toEqual([]);
  });

  it('says only whether an invite was opened', async () => {
    expect(await (await get('/p/state', { cookie })).json()).toEqual({ invited: true });
    expect(await (await get('/p/state', { cookie: `${INVITE_COOKIE}=nonsense` })).json()).toEqual({ invited: false });
  });

  it('opens WhatsApp with the message ready, and a plain hello when there is no invite', async () => {
    server({ ok: true, join: 'K7M3QAB9' });
    expect((await get('/p/whatsapp', { cookie })).headers.get('location')).toBe('https://wa.me/2348001112222?text=JOIN%20K7M3QAB9');
    expect((await get('/p/whatsapp')).headers.get('location')).toBe('https://wa.me/2348001112222?text=Hello');
  });

  it('gives a ticket to our own page only', async () => {
    const calls = server({ ok: true, ticket: ID });
    const post = (origin: string, headers: Record<string, string>) =>
      handleInvite(new Request(`${SITE}/p/ticket`, { method: 'POST', headers: { origin, ...headers }, body: '{"mode":"vendor"}' }), env);
    expect((await post('https://evil.test', { cookie })).status).toBe(403);
    expect(await (await post(SITE, {})).json()).toEqual({ ticket: null });
    expect(calls).toEqual([]);
    expect(await (await post(SITE, { cookie })).json()).toEqual({ ticket: ID });
    expect(calls[0]?.body).toMatchObject({ action: 'ticket', id: ID, mode: 'vendor' });
  });
});
