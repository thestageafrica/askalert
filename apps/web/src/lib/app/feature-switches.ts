'use client';

/** Which new features are on. Everything reads as off until the server says otherwise. */
import { useEffect, useState } from 'react';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';

const switchesSchema = z.record(z.string(), z.boolean());
export type FeatureSwitches = z.infer<typeof switchesSchema>;

export function parseSwitches(value: unknown): FeatureSwitches {
  const parsed = switchesSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

export function useFeatureSwitches(): FeatureSwitches | null {
  const [switches, setSwitches] = useState<FeatureSwitches | null>(null);
  useEffect(() => {
    const client = authClient() as unknown as SupabaseClient | null;
    if (!client) {
      setSwitches({});
      return;
    }
    void client.rpc('my_feature_switches').then(({ data }) => setSwitches(parseSwitches(data)));
  }, []);
  return switches;
}
