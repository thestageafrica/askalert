/**
 * claude-test-connection: admin_super only. Makes one tiny call to confirm the key and a model work.
 * Returns whether it worked, the model, the latency and an error code. It never returns the key, the
 * prompt or the reply. The key is read from the Supabase secret ANTHROPIC_API_KEY.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { preflight, jsonCors } from '../_shared/cors.ts';
import { staffPassed, verifyUser } from '../_shared/auth.ts';
import { buildMessagesRequest, connectionTestInput, createClaudeClient, describeConnectionFailure } from '../_shared/claude/index.ts';
import { createSupabaseRunnerDb } from '../_shared/claude/supabase-db.ts';

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return preflight(request);
  if (request.method !== 'POST') return jsonCors({ error: 'method_not_allowed' }, 405, request);

  const auth = await verifyUser(request);
  if (!auth.ok) return auth.response;
  if (!(await staffPassed(auth))) return jsonCors({ code: 'second_step_required' }, 403, request);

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
  const input = connectionTestInput(row.model as string);
  // Field names only, so an admin can see what was sent without seeing any value.
  let requestFields: string[] = [];
  try {
    requestFields = Object.keys(buildMessagesRequest(input));
  } catch {
    requestFields = [];
  }
  try {
    const c = await client.complete(input);
    await db.record({ role: 'moderator', model: c.model, usage: c.usage, latencyMs: c.latencyMs, outcome: 'ok', attempts: c.attempts, userId: auth.userId });
    return jsonCors({ ok: true, model: c.model, latencyMs: c.latencyMs }, 200, request);
  } catch (error) {
    const failure = describeConnectionFailure(error);
    const { code } = failure;
    // Function log: codes, status, the API's own error type and its masked, truncated message. Never the key, headers or request text.
    console.error(JSON.stringify({ fn: 'claude-test-connection', model: row.model, ...failure, requestFields }));
    await db.record({ role: 'moderator', model: row.model as string, usage: { input: 0, output: 0, cached: 0 }, latencyMs: null, outcome: code === 'timeout' ? 'timeout' : 'error', errorCode: code, attempts: 1, userId: auth.userId });
    return jsonCors({ ok: false, model: row.model, ...failure, requestFields }, 200, request);
  }
});
