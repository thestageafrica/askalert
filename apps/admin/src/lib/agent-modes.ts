import { z } from 'zod';

/** The two agent modes a super admin can switch. The database owns the keys, the role check and the audit row. */
export const AGENT_MODES = {
  ASSIST_ENABLED: { label: 'Assist', setter: 'admin_set_assist_enabled', description: 'Drafts replies for the buyer to check and send.' },
  AGENT_AUTOPILOT_ENABLED: { label: 'Autopilot', setter: 'admin_set_autopilot_enabled', description: 'Negotiates with vendors for the buyer.' },
} as const;
export type AgentModeKey = keyof typeof AGENT_MODES;

/** Typed to turn a mode on. Turning it off is one click. */
export const TURN_ON_WORD = 'TURN ON';
export const PILOT_NOTE = 'Off for the pilot (recommended)';

export const agentModesSchema = z.array(
  z.object({
    key: z.enum(['ASSIST_ENABLED', 'AGENT_AUTOPILOT_ENABLED']),
    enabled: z.boolean(),
    changed_by: z.string().nullable(),
    changed_at: z.string().nullable(),
    reason: z.string().nullable(),
  }),
);
export type AgentMode = z.infer<typeof agentModesSchema>[number];

export function canTurnOn(typed: string, reason: string): boolean {
  const length = reason.trim().length;
  return typed.trim() === TURN_ON_WORD && length >= 5 && length <= 200;
}

export function changedText(mode: Pick<AgentMode, 'changed_by' | 'changed_at'>): string {
  if (!mode.changed_at) return 'Never changed.';
  const when = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(mode.changed_at));
  return `Last changed by ${mode.changed_by ?? 'an admin'} on ${when}.`;
}

/** Plain words for what the database refused. Nothing from the message itself is shown. */
export function modeErrorText(message: string): string {
  if (message.includes('permission_denied')) return 'Only a super admin can change this.';
  if (message.includes('reason_has_contact')) return 'Leave phone numbers, emails, links and handles out of the reason.';
  if (message.includes('reason_')) return 'Give a short reason, 5 to 200 characters.';
  return 'Could not save. Try again.';
}
