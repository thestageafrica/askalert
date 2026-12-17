import { ClaudeError, type ClaudeClient, type ClaudeMessage, type ClaudeUsage } from './client';
import { checkModelText, collectStrings } from './guard';
import { parseJsonObject, validateAgainstSchema, type JsonSchema } from './schema';
import type { AgentRole } from './context';

export type GateResult = {
  allowed: boolean;
  reason?: string | null;
  model?: string;
  fallback_model?: string | null;
  max_input_tokens?: number;
  max_output_tokens?: number;
  temperature?: number;
};

export type CallOutcome = 'ok' | 'error' | 'timeout' | 'rate_limited' | 'overloaded' | 'invalid_output' | 'blocked_output';

export type CallRecord = {
  role: AgentRole;
  model: string;
  usage: ClaudeUsage;
  latencyMs: number | null;
  outcome: CallOutcome;
  errorCode?: string;
  attempts: number;
  userId?: string | null;
  requestId?: string | null;
  conversationId?: string | null;
};

/** What the runner needs from the database. Implemented over Supabase RPCs in the Edge Functions. */
export type RunnerDb = {
  gate: (role: AgentRole, userId: string | null, requestId: string | null) => Promise<GateResult>;
  record: (entry: CallRecord) => Promise<void>;
};

export type RoleRequest<T> = {
  role: AgentRole;
  system: { stable: string; dynamic?: string };
  messages: ClaudeMessage[];
  /** When set, the reply must be one JSON object that matches it. */
  schema?: JsonSchema;
  /** Amounts (naira) the code computed; any other amount in the reply is rejected. null skips the check. */
  allowedNaira?: ReadonlyArray<number> | null;
  /** Figures that must not appear in any form (the buyer's ceiling or target, when the caller holds them). */
  forbiddenNaira?: ReadonlyArray<number>;
  userId?: string | null;
  requestId?: string | null;
  conversationId?: string | null;
  /** Used when Claude is unavailable, over a cap, or its answer is rejected. Never waits on Claude. */
  fallback: () => T;
};

export type RoleResult<T> =
  | { source: 'claude'; value: T; text: string; model: string; usage: ClaudeUsage }
  | { source: 'fallback'; value: T; reason: string };

const OUTCOME_FOR_ERROR: Record<string, CallOutcome> = { timeout: 'timeout', rate_limited: 'rate_limited', overloaded: 'overloaded' };

export function createRoleRunner(deps: { client: ClaudeClient; db: RunnerDb }) {
  async function attempt(model: string, req: RoleRequest<unknown>, gate: GateResult, messages: ClaudeMessage[]) {
    try {
      const c = await deps.client.complete({
        model,
        system: req.system,
        messages,
        maxTokens: gate.max_output_tokens ?? 500,
        temperature: gate.temperature,
        schema: req.schema,
      });
      return { ok: true as const, c };
    } catch (err) {
      const e = err instanceof ClaudeError ? err : new ClaudeError('error');
      await deps.db.record({
        role: req.role, model, usage: { input: 0, output: 0, cached: 0 }, latencyMs: null,
        outcome: OUTCOME_FOR_ERROR[e.code] ?? 'error', errorCode: e.code, attempts: 1,
        userId: req.userId, requestId: req.requestId, conversationId: req.conversationId,
      });
      return { ok: false as const, e };
    }
  }

  return {
    async run<T>(req: RoleRequest<T>): Promise<RoleResult<T>> {
      let gate: GateResult;
      try {
        gate = await deps.db.gate(req.role, req.userId ?? null, req.requestId ?? null);
      } catch {
        return { source: 'fallback', value: req.fallback(), reason: 'gate_unavailable' };
      }
      if (!gate.allowed || !gate.model) {
        return { source: 'fallback', value: req.fallback(), reason: gate.reason ?? 'not_allowed' };
      }

      let model = gate.model;
      let messages = req.messages;
      let first = await attempt(model, req, gate, messages);
      if (!first.ok && gate.fallback_model && (first.e.code === 'overloaded' || first.e.code === 'error' || first.e.code === 'server' || first.e.code === 'network' || first.e.code === 'timeout')) {
        model = gate.fallback_model;
        first = await attempt(model, req, gate, messages);
      }
      if (!first.ok) return { source: 'fallback', value: req.fallback(), reason: first.e.code };

      let c = first.c;
      for (let repairs = 0; ; repairs += 1) {
        let parsed: unknown = c.text;
        let problem: string | null = null;
        if (req.schema) {
          parsed = parseJsonObject(c.text);
          if (parsed === undefined) problem = 'not valid JSON';
          else {
            const errors = validateAgainstSchema(req.schema, parsed);
            if (errors.length) problem = errors.slice(0, 5).join('; ');
          }
        }
        const record = (outcome: CallOutcome) =>
          deps.db.record({
            role: req.role, model, usage: c.usage, latencyMs: c.latencyMs, outcome, attempts: c.attempts,
            userId: req.userId, requestId: req.requestId, conversationId: req.conversationId,
          });

        if (problem) {
          await record('invalid_output');
          if (repairs >= 1) return { source: 'fallback', value: req.fallback(), reason: 'invalid_output' };
          messages = [
            ...req.messages,
            { role: 'assistant', content: c.text.slice(0, 1500) },
            { role: 'user', content: `That reply did not match the required JSON shape (${problem}). Reply again with only the corrected JSON object.` },
          ];
          const again = await attempt(model, req, gate, messages);
          if (!again.ok) return { source: 'fallback', value: req.fallback(), reason: again.e.code };
          c = again.c;
          continue;
        }

        const strings = req.schema ? collectStrings(parsed) : [c.text];
        const blocked = strings.some((s) => !checkModelText(s, req.allowedNaira === undefined ? [] : req.allowedNaira, req.forbiddenNaira ?? []).ok);
        if (blocked) {
          await record('blocked_output');
          return { source: 'fallback', value: req.fallback(), reason: 'blocked_output' };
        }
        await record('ok');
        return { source: 'claude', value: parsed as T, text: c.text, model, usage: c.usage };
      }
    },
  };
}
