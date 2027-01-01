/** Hands waiting staff notices to the admin-push function. It asks the database first, so a quiet minute costs one small question. */
type Db = { from: (table: string) => { select: (columns: string) => { is: (column: string, value: null) => { limit: (n: number) => PromiseLike<{ data: unknown[] | null }> } } } };

export async function drainAdminPush(db: Db, env: (name: string) => string | undefined, get: typeof fetch = fetch): Promise<{ sent: number } | { skipped: string }> {
  const { data } = await db.from('admin_push_outbox').select('id').is('taken_at', null).limit(1);
  if (!data?.length) return { skipped: 'nothing' };
  const [url, key, secret] = [env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), env('CRON_SHARED_SECRET')];
  if (!url || !key || !secret) return { skipped: 'not_configured' };
  const res = await get(`${url}/functions/v1/admin-push`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-askalert-cron-secret': secret, authorization: `Bearer ${key}` },
    body: JSON.stringify({ action: 'drain' }),
    signal: AbortSignal.timeout(20_000),
  });
  const reply = (await res.json().catch(() => ({}))) as { ok?: boolean; sent?: number; code?: string };
  return reply.ok ? { sent: reply.sent ?? 0 } : { skipped: reply.code ?? `http_${res.status}` };
}
