'use client';

import { useAgentModes } from './use-agent-modes';

/** null while loading, then true or false. Autopilot UI shows only on true. */
export function useAutopilotEnabled(): boolean | null {
  const modes = useAgentModes();
  return modes ? modes.autopilot : null;
}
