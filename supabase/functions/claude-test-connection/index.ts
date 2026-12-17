/**
 * claude-test-connection: admin_super only. Makes one tiny call to confirm the key and a model work.
 * Returns whether it worked, the model, the latency and an error code. It never returns the key, the
 * prompt or the reply. The key is read from the Supabase secret ANTHROPIC_API_KEY.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { preflight, jsonCors } from '../_shared/cors.ts';
import { verifyUser } from '../_shared/auth.ts';
import { ClaudeError, createClaudeClient } from '../_shared/claude/index.ts';
import { createSupabaseRunnerDb } from '../_shared/claude/supabase-db.ts';

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return preflight(request);
  if (request.method !== 'POST') return jsonCors({ error: 'method_not_allowed' }, 405, request);

  const auth = await verifyUser(request);
  if (!auth.ok) return auth.response;

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) return jsonCors({ code: 'server_misconfigured' }, 500, request);
  const svc = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: roleRow } = await svc
    .from('user_roles')
    .select('role')
    .eq('user_id', auth.userId)
    .eq('role', 'admin_super')
    .eq('status', 'active')
    .maybeSingle();
  if (!roleRow) return jsonCors({ error: 'not_admin_super' }, 403, request);

  const body = (await request.json().catch(() => ({}))) as { role?: string };
  const role = typeof body.role === 'string' && body.role.length < 40 ? body.role : 'moderator';
  const { data: row } = await svc.from('agent_models').select('model, max_output_tokens').eq('role', role).maybeSingle();
  if (!row) return jsonCors({ ok: false, code: 'no_model' }, 200, request);

  const configured = Boolean(Deno.env.get('ANTHROPIC_API_KEY'));
  if (!configured) return jsonCors({ ok: false, code: 'no_key', model: row.model }, 200, request);

  const client = createClaudeClient({ apiKey: Deno.env.get('ANTHROPIC_API_KEY'), maxRetries: 0, timeoutMs: 15_000 });
  const db = createSupabaseRunnerDb(svc);
  try {
    const c = await client.complete({
      model: row.model as string,
      system: { stable: 'Connection test. Reply with the single word: ok.' },
      messages: [{ role: 'user', content: 'ping' }],
      maxTokens: 16,
      temperature: 0,
    });
    await db.record({ role: 'moderator', model: c.model, usage: c.usage, latencyMs: c.latencyMs, outcome: 'ok', attempts: c.attempts, userId: auth.userId });
    return jsonCors({ ok: true, model: c.model, latencyMs: c.latencyMs }, 200, request);
  } catch (error) {
    const code = error instanceof ClaudeError ? error.code : 'error';
    await db.record({ role: 'moderator', model: row.model as string, usage: { input: 0, output: 0, cached: 0 }, latencyMs: null, outcome: code === 'timeout' ? 'timeout' : 'error', errorCode: code, attempts: 1, userId: auth.userId });
    return jsonCors({ ok: false, code, model: row.model }, 200, request);
  }
});
