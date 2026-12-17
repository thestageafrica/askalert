import { adminRpc } from './admin-rpc';
import { adminBrowserClient } from './supabase-browser';

/** Generation 5 and later (Haiku, Sonnet, Opus, Fable, Mythos) reject a temperature, so the request never sends one. Same rule as packages/agent/src/claude/request.ts. */
export function usesTemperature(model: string): boolean {
  return !/^claude-(haiku|sonnet|opus|fable|mythos)-([5-9]|\d{2,})/.test(model.trim());
}

export type AgentModelRow = {
  role: string;
  model: string;
  fallback_model: string | null;
  max_input_tokens: number;
  max_output_tokens: number;
  temperature: number;
  enabled: boolean;
};
export type AgentPriceRow = {
  model: string;
  input_usd_per_mtok: number;
  output_usd_per_mtok: number;
  cached_input_usd_per_mtok: number;
  confirmed: boolean;
};
export type AgentCaps = {
  per_user_month_kobo: number;
  per_mission_kobo: number;
  platform_day_kobo: number;
  alert_pct: number;
};
export type AgentFx = { usd_ngn: number; confirmed: boolean };
export type AgentConfig = { models: AgentModelRow[]; prices: AgentPriceRow[]; caps: AgentCaps; fx: AgentFx };
export type AiCostRow = {
  role: string;
  model: string;
  calls: number;
  failures: number;
  input_tokens: number;
  output_tokens: number;
  cost_kobo: number;
  avg_latency_ms: number | null;
};
export type ConnectionTest = { ok: boolean; model?: string; latencyMs?: number; code?: string };

function client() {
  const c = adminBrowserClient();
  if (!c) throw new Error('Supabase is not configured for admin.');
  return c;
}

export function claudeErrorText(error: { message?: string } | null | undefined): string {
  const m = error?.message ?? '';
  if (/permission_denied/.test(m)) return 'Only a super admin can change this.';
  if (/invalid_caps/.test(m)) return 'Those caps or that exchange rate are not valid.';
  if (/violates check|model/i.test(m)) return 'That model name is not valid. Model names start with "claude-".';
  return 'That did not save. Try again.';
}

export async function fetchClaudeConfig(): Promise<AgentConfig> {
  const { data, error } = await adminRpc<AgentConfig>(client(), 'admin_get_agent_config', {});
  if (error) throw new Error(claudeErrorText(error));
  return data as AgentConfig;
}

export async function fetchAiCost(days = 7): Promise<AiCostRow[]> {
  const { data, error } = await adminRpc<AiCostRow[]>(client(), 'admin_ai_cost_summary', { p_days: days });
  if (error) throw new Error(claudeErrorText(error));
  return Array.isArray(data) ? data : [];
}

export async function saveAgentModel(row: AgentModelRow): Promise<void> {
  const { error } = await adminRpc(client(), 'admin_set_agent_model', {
    p_role: row.role,
    p_model: row.model.trim(),
    p_fallback: row.fallback_model?.trim() ?? '',
    p_max_input: row.max_input_tokens,
    p_max_output: row.max_output_tokens,
    p_temperature: row.temperature,
    p_enabled: row.enabled,
  });
  if (error) throw new Error(claudeErrorText(error));
}

export async function saveAgentPrice(row: AgentPriceRow): Promise<void> {
  const { error } = await adminRpc(client(), 'admin_set_agent_price', {
    p_model: row.model.trim(),
    p_input: row.input_usd_per_mtok,
    p_output: row.output_usd_per_mtok,
    p_cached: row.cached_input_usd_per_mtok,
    p_confirmed: row.confirmed,
  });
  if (error) throw new Error(claudeErrorText(error));
}

export async function saveAgentCaps(caps: AgentCaps, fx: AgentFx): Promise<void> {
  const { error } = await adminRpc(client(), 'admin_set_agent_caps', { p_caps: caps, p_fx: fx });
  if (error) throw new Error(claudeErrorText(error));
}

/** The test never returns the key; only whether it worked, the model and the time taken. */
export async function testClaudeConnection(role = 'moderator'): Promise<ConnectionTest> {
  const { data, error } = await client().functions.invoke('claude-test-connection', { body: { role } });
  if (error) return { ok: false, code: 'unreachable' };
  return (data ?? { ok: false, code: 'error' }) as ConnectionTest;
}

export function connectionText(t: ConnectionTest): string {
  if (t.ok) return `Connected. ${t.model} answered in ${t.latencyMs} ms.`;
  switch (t.code) {
    case 'no_key': return 'No key is set. Add ANTHROPIC_API_KEY as a Supabase secret.';
    case 'auth': return 'The key was refused. Check the secret.';
    case 'bad_request': return 'The model name was refused. Check the model table.';
    case 'rate_limited': return 'Rate limited. Try again shortly.';
    case 'timeout': return 'No answer in time.';
    case 'no_model': return 'No model is set for that role.';
    default: return 'The test did not work.';
  }
}
