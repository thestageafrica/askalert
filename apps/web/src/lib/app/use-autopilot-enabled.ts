'use client';

import { useEffect, useState } from 'react';
import { fetchAutopilotEnabled } from './conversation-remote';
import { webSupabaseEnabled } from '../supabase-browser';

let cached: boolean | null = null;

/** null while loading, then true or false. Autopilot UI shows only on true. */
export function useAutopilotEnabled(): boolean | null {
  const [enabled, setEnabled] = useState<boolean | null>(cached);
  useEffect(() => {
    if (cached !== null) return;
    if (!webSupabaseEnabled()) {
      setEnabled(false);
      return;
    }
    let live = true;
    void fetchAutopilotEnabled().then((value) => {
      cached = value;
      if (live) setEnabled(value);
    });
    return () => {
      live = false;
    };
  }, []);
  return enabled;
}
