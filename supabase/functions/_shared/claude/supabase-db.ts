// Edge Function glue: the runner's gate and record, over the service-role RPCs. Ids and counts only.
import { createClaudeClient, createRoleRunner, type CallRecord, type GateResult, type RunnerDb } from './index.ts';

type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

export function createSupabaseRunnerDb(admin: Rpc): RunnerDb {
  return {
    async gate(role, userId, requestId) {
      const { data, error } = await admin.rpc('service_claude_gate', {
        p_role: role,
        p_user_id: userId,
        p_request_id: requestId,
      });
      if (error || !data) throw new Error('gate_unavailable');
      return data as GateResult;
    },
    async record(entry: CallRecord) {
      await admin.rpc('service_claude_record', {
        p_role: entry.role,
        p_model: entry.model,
        p_input: entry.usage.input,
        p_output: entry.usage.output,
        p_cached: entry.usage.cached,
        p_latency_ms: entry.latencyMs,
        p_outcome: entry.outcome,
        p_error_code: entry.errorCode ?? null,
        p_user_id: entry.userId ?? null,
        p_request_id: entry.requestId ?? null,
        p_conversation_id: entry.conversationId ?? null,
        p_attempts: entry.attempts,
      });
    },
  };
}

/** One runner for any Edge Function. The key is read from the Supabase secret, here and nowhere else. */
export function createEdgeRunner(admin: Rpc) {
  const client = createClaudeClient({ apiKey: Deno.env.get('ANTHROPIC_API_KEY') });
  return createRoleRunner({ client, db: createSupabaseRunnerDb(admin) });
}
