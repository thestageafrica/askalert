import { z } from 'zod';

export const agentKillSwitchSchema = z.object({
  enabled: z.boolean().default(false),
  conversationIds: z.array(z.string().uuid()).default([]),
});
export type AgentKillSwitch = z.infer<typeof agentKillSwitchSchema>;

export function isAgentKilled(
  settings: AgentKillSwitch,
  conversationId?: string | null,
): { killed: boolean; scope: 'global' | 'conversation' | null } {
  if (settings.enabled) {
    return { killed: true, scope: 'global' };
  }
  if (conversationId && settings.conversationIds.includes(conversationId)) {
    return { killed: true, scope: 'conversation' };
  }
  return { killed: false, scope: null };
}
