/**
 * The invite link, https://www.askalert.com/p/<code>, on the server side. It turns the code into a cookie that scripts cannot read and that carries
 * a random ID, not the code, then moves on to a page whose address has no code. Nothing here is logged.
 *   GET  /p/<code>     sets the cookie, then /invite/
 *   GET  /p/state      whether this browser opened an invite
 *   GET  /p/whatsapp   WhatsApp with "JOIN <code>" ready to send
 *   POST /p/ticket     the cookie as a ticket for a sign-up
 * Without PLUG_LINK_SECRET every link says the invite is not open, and nothing is set.
 */
export type InviteEnv = { PLUG_LINK_SECRET?: string; NEXT_PUBLIC_SUPABASE_URL?: string; NEXT_PUBLIC_SUPABASE_ANON_KEY?: string; NEXT_PUBLIC_WHATSAPP_NUMBER?: string };
type Reply = { ok?: boolean; id?: string; days?: number; join?: string; ticket?: string };

export const INVITE_COOKIE = 'aa_invite';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PRIVATE = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' };

const go = (location: string, cookie?: string) =>
  new Response(null, { status: 302, headers: { ...PRIVATE, location, ...(cookie ? { 'set-cookie': cookie } : {}) } });
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...PRIVATE, 'content-type': 'application/json' } });

const cookieId = (request: Request): string | null =>
  new RegExp(`(?:^|;\\s*)${INVITE_COOKIE}=(${UUID})(?:;|$)`).exec(request.headers.get('cookie') ?? '')?.[1] ?? null;

async function ask(request: Request, env: InviteEnv, body: Record<string, string>): Promise<Reply> {
  if (!env.PLUG_LINK_SECRET || !env.NEXT_PUBLIC_SUPABASE_URL) return {};
  try {
    const res = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/plug-code`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-plug-secret': env.PLUG_LINK_SECRET, ...(env.NEXT_PUBLIC_SUPABASE_ANON_KEY ? { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY } : {}) },
      body: JSON.stringify({ ...body, ip: request.headers.get('cf-connecting-ip') ?? '' }),
      signal: AbortSignal.timeout(8000),
    });
    return (await res.json()) as Reply;
  } catch {
    return {};
  }
}

export async function handleInvite(request: Request, env: InviteEnv): Promise<Response> {
  const url = new URL(request.url);
  const part = decodeURIComponentSafe(url.pathname.replace(/^\/p\/?/, '').replace(/\/$/, ''));
  const id = cookieId(request);

  if (part === 'ticket') {
    if (request.method !== 'POST' || request.headers.get('origin') !== url.origin) return json({}, 403);
    if (!id) return json({ ticket: null });
    const { mode } = (await request.json().catch(() => ({}))) as { mode?: unknown };
    return json({ ticket: (await ask(request, env, { action: 'ticket', id, mode: mode === 'vendor' ? 'vendor' : 'buyer' })).ticket ?? null });
  }
  if (request.method !== 'GET') return json({}, 405);
  if (part === 'state') return json({ invited: id !== null });
  if (part === 'whatsapp') {
    const number = (env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? '').replace(/\D/g, '');
    if (!number) return go('/invite/');
    const { join } = id ? await ask(request, env, { action: 'join', id }) : {};
    return go(`https://wa.me/${number}?text=${encodeURIComponent(join ? `JOIN ${join}` : 'Hello')}`);
  }
  const link = part && part.length <= 40 ? await ask(request, env, { action: 'open', code: part, id: id ?? '' }) : {};
  if (!link.ok || !link.id) return go('/invite/?state=unknown');
  const age = Math.min(Math.max(Math.trunc(link.days ?? 30), 1), 90) * 86_400;
  return go('/invite/', `${INVITE_COOKIE}=${link.id}; Path=/p; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`);
}

function decodeURIComponentSafe(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return '';
  }
}
