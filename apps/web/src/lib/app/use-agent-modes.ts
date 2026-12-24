'use client';

import { useEffect, useState } from 'react';
import { AGENT_MODES_OFF, type AgentModes } from './agent-modes';
import { webBrowserClient, webSupabaseEnabled } from '../supabase-browser';

let cached: AgentModes | null = null;

/** Any failure counts as off, so a mode stays hidden. Works signed out. */
async function fetchAgentModes(): Promise<AgentModes> {
  const client = webBrowserClient();
  if (!client) return AGENT_MODES_OFF;
  const { data, error } = await (
    client as unknown as { rpc: (name: string) => Promise<{ data: unknown; error: unknown }> }
  ).rpc('public_agent_modes');
  if (error || !data || typeof data !== 'object') return AGENT_MODES_OFF;
  const flags = data as { assist?: unknown; autopilot?: unknown };
  return { assist: flags.assist === true, autopilot: flags.autopilot === true };
}

/** null while loading. Treat null as off when deciding what to show. */
export function useAgentModes(): AgentModes | null {
  const [modes, setModes] = useState<AgentModes | null>(cached);
  useEffect(() => {
    if (cached !== null) return;
    if (!webSupabaseEnabled()) {
      setModes(AGENT_MODES_OFF);
      return;
    }
    let live = true;
    void fetchAgentModes().then((value) => {
      cached = value;
      if (live) setModes(value);
    });
    return () => {
      live = false;
    };
  }, []);
  return modes;
}
