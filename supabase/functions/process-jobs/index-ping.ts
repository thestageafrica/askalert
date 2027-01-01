/** IndexNow: tells Bing the public address of a post that came out, moved or went away (migration 559). Only public addresses are sent. */
type JobClient = { rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };
type Due = { key?: unknown; paths?: unknown; ids?: unknown };

export async function pingIndex(client: JobClient, siteUrl: string, send: typeof fetch = fetch): Promise<number> {
  const { data, error } = await client.rpc('index_ping_claim', { p_limit: 50 });
  if (error) return 0;
  const due = (data ?? {}) as Due;
  const paths = Array.isArray(due.paths) ? due.paths.filter((path): path is string => typeof path === 'string' && /^\/blog\/[a-z0-9-]+\/$/.test(path)) : [];
  if (typeof due.key !== 'string' || !due.key || paths.length === 0) return 0;
  const site = siteUrl.replace(/\/$/, '');
  // Bing takes the key file's folder as the limit: this one covers /blog/ and nothing else.
  const res = await send('https://api.indexnow.org/indexnow', {
    method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ host: new URL(site).host, key: due.key, keyLocation: `${site}/blog/indexnow.txt`, urlList: paths.map((path) => site + path) }),
  });
  // Busy or broken: the addresses are handed out again in 10 minutes, three times at most.
  if (res.status === 429 || res.status >= 500) return 0;
  await client.rpc('index_ping_done', { p_ids: due.ids });
  return paths.length;
}
