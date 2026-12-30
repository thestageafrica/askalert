import type { Page, WebSocketRoute } from '@playwright/test';

export const USER = '11111111-1111-4111-8111-111111111111';
type Args = Record<string, unknown>;
export type Answers = Record<string, unknown | ((args: Args) => unknown)>;

export type FakeServer = {
  /** Every database function and edge function the page called, in order. */
  calls: Array<{ name: string; args: Args }>;
  count: (name: string) => number;
  /** A live update, as the real server would send it. */
  push: (table: string, type: 'INSERT' | 'UPDATE', record: Args) => void;
};

/** Signs a made-up buyer in and answers every request to the server from `answers`. An unknown function answers null. */
export async function fakeServer(page: Page, answers: Answers): Promise<FakeServer> {
  const calls: FakeServer['calls'] = [];
  const far = Math.floor(Date.now() / 1000) + 86_400;
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const user = { id: USER, aud: 'authenticated', role: 'authenticated', email: 'buyer@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-12-01T00:00:00Z' };
  const token = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: USER, role: 'authenticated', aal: 'aal1', exp: far })}.sig`;
  const session = { access_token: token, refresh_token: 'r', token_type: 'bearer', expires_in: 86_400, expires_at: far, user };
  await page.addInitScript((value) => window.localStorage.setItem('sb-127-auth-token', value), JSON.stringify(session));

  const reply = (name: string, args: Args) => {
    calls.push({ name, args });
    const answer = answers[name];
    return typeof answer === 'function' ? (answer as (a: Args) => unknown)(args) : (answer ?? null);
  };
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  await page.route('http://127.0.0.1:54399/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    const path = new URL(request.url()).pathname;
    const json = (body: unknown) => route.fulfill({ status: 200, headers: cors, json: body });
    const fn = path.match(/^\/(?:rest\/v1\/rpc|functions\/v1)\/([^/]+)/)?.[1];
    if (fn) return json(await reply(fn, (request.postDataJSON() ?? {}) as Args));
    if (path === '/auth/v1/user') return json(user);
    const one = request.headers().accept?.includes('vnd.pgrst.object');
    if (path === '/rest/v1/profiles') {
      const row = { id: USER, display_name: 'Test Buyer', phone_e164: '+2348000000000', phone_verified_at: '2026-12-01T00:00:00Z', avatar_url: null, deletion_requested_at: null };
      return json(one ? row : [row]);
    }
    return json(one ? null : []);
  });

  const joined: Array<{ socket: WebSocketRoute; topic: string; bindings: Array<{ id: number; table?: string }> }> = [];
  await page.routeWebSocket(/127\.0\.0\.1:54399\/realtime/, (socket) => {
    socket.onMessage((raw) => {
      const [joinRef, ref, topic, event, payload] = JSON.parse(String(raw)) as [string, string, string, string, { config?: { postgres_changes?: Array<{ table?: string }> } }];
      const wanted = payload?.config?.postgres_changes ?? [];
      const bindings = wanted.map((w, i) => ({ id: i + 1, ...w }));
      if (event === 'phx_join') joined.push({ socket, topic, bindings });
      socket.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response: event === 'phx_join' ? { postgres_changes: bindings } : {} }]));
    });
  });
  return {
    calls,
    count: (name) => calls.filter((c) => c.name === name).length,
    push: (table, type, record) => {
      for (const { socket, topic, bindings } of joined) {
        const ids = bindings.filter((b) => b.table === table).map((b) => b.id);
        if (ids.length === 0) continue;
        const data = { schema: 'public', table, type, commit_timestamp: new Date().toISOString(), columns: Object.keys(record).map((name) => ({ name, type: 'text' })), record, errors: null };
        socket.send(JSON.stringify([null, null, topic, 'postgres_changes', { ids, data }]));
      }
    },
  };
}
