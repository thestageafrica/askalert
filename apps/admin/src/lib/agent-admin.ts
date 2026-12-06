import { adminRpc } from './admin-rpc';
import { adminBrowserClient } from './supabase-browser';

export type AgentDecisionRow = {
  id: string;
  created_at: string;
  request_id: string | null;
  conversation_id: string | null;
  role: string;
  mode: string | null;
  outcome: string;
  model: string | null;
  input_tokens: number;
  output_tokens: number;
  flags: string[];
  summary: string;
};

export type AgentSuggestionStats = {
  pending?: number;
  approved?: number;
  edited?: number;
  skipped?: number;
  cancelled?: number;
};

export type AgentConversationCost = {
  conversation_id: string;
  decisions: number;
  tokens: number;
  suggestions: number;
  last_at: string;
};

export type AgentAdminSnapshot = {
  kill_switch: {
    enabled: boolean;
    conversationIds?: string[];
  };
  circuit_breaker?: {
    open?: boolean;
    consecutiveFailures?: number;
    failureThreshold?: number;
  };
  decisions: AgentDecisionRow[];
  suggestion_stats?: AgentSuggestionStats;
  cost_by_conversation?: AgentConversationCost[];
};

export async function fetchAgentAdminSnapshot(limit = 50): Promise<AgentAdminSnapshot> {
  const client = adminBrowserClient();
  if (!client) {
    throw new Error('Supabase is not configured for admin.');
  }
  const { data, error } = await adminRpc<AgentAdminSnapshot>(client, 'admin_list_agent_decisions', {
    p_limit: limit,
  });
  if (error) {
    throw new Error(error.message);
  }
  const payload = (data ?? {}) as Partial<AgentAdminSnapshot>;
  return {
    kill_switch: {
      enabled: Boolean(payload.kill_switch?.enabled),
      conversationIds: payload.kill_switch?.conversationIds ?? [],
    },
    circuit_breaker: payload.circuit_breaker ?? { open: false },
    decisions: Array.isArray(payload.decisions) ? payload.decisions : [],
    suggestion_stats: payload.suggestion_stats ?? {},
    cost_by_conversation: Array.isArray(payload.cost_by_conversation)
      ? payload.cost_by_conversation
      : [],
  };
}

export async function setAgentKillSwitch(
  enabled: boolean,
  conversationIds: string[] = [],
): Promise<void> {
  const client = adminBrowserClient();
  if (!client) {
    throw new Error('Supabase is not configured for admin.');
  }
  const { error } = await adminRpc(client, 'admin_set_agent_kill_switch', {
    p_enabled: enabled,
    p_conversation_ids: conversationIds,
  });
  if (error) {
    throw new Error(error.message);
  }
}
