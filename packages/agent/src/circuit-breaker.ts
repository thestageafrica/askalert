import { z } from 'zod';

export const agentCircuitBreakerSchema = z.object({
  open: z.boolean().default(false),
  consecutiveFailures: z.number().int().nonnegative().default(0),
  failureThreshold: z.number().int().positive().default(3),
  openedAt: z.string().nullable().default(null),
  cooldownMinutes: z.number().int().positive().default(15),
});
export type AgentCircuitBreaker = z.infer<typeof agentCircuitBreakerSchema>;

export const DEFAULT_CIRCUIT_BREAKER: AgentCircuitBreaker = {
  open: false,
  consecutiveFailures: 0,
  failureThreshold: 3,
  openedAt: null,
  cooldownMinutes: 15,
};

/** True when Claude calls should fall back to rules / humans. */
export function isCircuitOpen(
  state: AgentCircuitBreaker,
  nowMs: number = Date.now(),
): boolean {
  if (!state.open) return false;
  if (!state.openedAt) return true;
  const opened = Date.parse(state.openedAt);
  if (Number.isNaN(opened)) return true;
  const cooldownMs = state.cooldownMinutes * 60_000;
  return nowMs < opened + cooldownMs;
}

export function recordCircuitSuccess(state: AgentCircuitBreaker): AgentCircuitBreaker {
  return {
    ...state,
    open: false,
    consecutiveFailures: 0,
    openedAt: null,
  };
}

export function recordCircuitFailure(
  state: AgentCircuitBreaker,
  nowIso: string = new Date().toISOString(),
): AgentCircuitBreaker {
  const consecutiveFailures = state.consecutiveFailures + 1;
  const open = consecutiveFailures >= state.failureThreshold;
  return {
    ...state,
    consecutiveFailures,
    open,
    openedAt: open ? nowIso : state.openedAt,
  };
}
