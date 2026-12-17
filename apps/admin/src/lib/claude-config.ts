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
export type ConnectionTest = {
  ok: boolean;
  model?: string;
  latencyMs?: number;
  code?: string;
  /** HTTP status from Anthropic, or 0 when the call never reached it. */
  status?: number;
  apiType?: string | null;
  /** Anthropic's own message, at most 300 characters, phone-style numbers masked. */
  apiMessage?: string | null;
  /** Names of the request fields that were sent. No values. */
  requestFields?: string[];
};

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

/** One message per outcome, from the HTTP status first, so a 404 is never reported as a bad key or a bad name. */
export function connectionText(t: ConnectionTest): string {
  if (t.ok) return `Connected. ${t.model} answered in ${t.latencyMs} ms.`;
  if (t.code === 'unreachable') return 'Could not reach the test function. Check that claude-test-connection is deployed.';
  if (t.code === 'no_key') return 'No key is set. Add ANTHROPIC_API_KEY as a Supabase secret.';
  if (t.code === 'no_model') return 'No model is set for that role.';
  if (t.code === 'timeout') return 'No answer from Anthropic in time.';
  if (t.code === 'network') return 'The function could not reach Anthropic (network).';
  const s = t.status ?? 0;
  let text: string;
  if (s === 400) text = 'Anthropic rejected the request (400). The details below say which part.';
  else if (s === 401) text = 'Anthropic does not accept this key (401). Check the ANTHROPIC_API_KEY secret.';
  else if (s === 403) text = 'This key is not allowed to do this (403). Check the key and its workspace permissions.';
  else if (s === 404) text = 'Anthropic cannot find that model for this key (404). The model name may be wrong, or this key\'s workspace may not have it.';
  else if (s === 413) text = 'The request was too large (413).';
  else if (s === 422) text = 'Anthropic could not process the request (422). The details below say why.';
  else if (s === 429) text = 'Rate limited (429). Try again shortly.';
  else if (s === 529) text = 'Anthropic is overloaded (529). Try again shortly.';
  else if (s >= 500) text = `Anthropic had a server error (${s}). Try again shortly.`;
  else if (t.code === 'bad_request') text = 'The function refused to build the request, so nothing was sent.';
  else text = 'The test did not work.';
  return `${text}${connectionDetails(t)}`;
}

/** Status, API error type and message, and the names of the fields sent. Values are never shown. */
export function connectionDetails(t: ConnectionTest): string {
  const parts: string[] = [];
  if (t.status) parts.push(`HTTP ${t.status}`);
  if (t.apiType) parts.push(`type: ${t.apiType}`);
  if (t.apiMessage) parts.push(`message: ${t.apiMessage}`);
  if (t.requestFields?.length) parts.push(`fields sent: ${t.requestFields.join(', ')}`);
  return parts.length ? ` [${parts.join(' | ')}]` : '';
}
