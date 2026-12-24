import type { InvolvementMode } from './types';

/** Which of the optional agent modes are switched on. Match and Relay are always available. */
export type AgentModes = { assist: boolean; autopilot: boolean };

export const AGENT_MODES_OFF: AgentModes = { assist: false, autopilot: false };

export function modeAvailable(mode: InvolvementMode, modes: AgentModes): boolean {
  if (mode === 'assist') return modes.assist;
  if (mode === 'autopilot') return modes.autopilot;
  return true;
}

/** The mode to use: a mode that is off becomes Match, the default. */
export function effectiveInvolvement(mode: InvolvementMode, modes: AgentModes): InvolvementMode {
  return modeAvailable(mode, modes) ? mode : 'match';
}

/** Drops the parts of a plan summary that talk about a mode that is off. */
export function withoutOffModes(text: string, modes: AgentModes): string {
  const off = [modes.assist ? null : 'assist', modes.autopilot ? null : 'autopilot'].filter(Boolean);
  if (off.length === 0) return text;
  const hidden = new RegExp(`\\b(${off.join('|')})\\b`, 'i');
  return text
    .split(/(?<=\.)\s+/)
    .map((sentence) => {
      const parts = sentence.replace(/\.$/, '').split(', ');
      const kept = parts.filter((part) => !hidden.test(part));
      if (kept.length === parts.length) return sentence;
      return kept.length ? `${kept.join(', ')}.` : '';
    })
    .filter(Boolean)
    .join(' ');
}
