'use client';

/** The plan catalogue a signed-out visitor sees. Always read live, so an old price is never shown for more than two minutes. */
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { authClient } from './auth/supabase-auth';
import { hubPlanSchema, planDiscountSchema } from './app/plan-hub';

export const publicPlansSchema = z.object({
  buyer: z.array(hubPlanSchema),
  vendor: z.array(hubPlanSchema),
  discounts: z.array(planDiscountSchema),
  extra_request_minor: z.number().int().nullable(),
  vat_added_pct: z.number().nullable(),
});
export type PublicPlans = z.infer<typeof publicPlansSchema>;

const REFRESH_MS = 120_000;

/** 'loading' at first, null when the plans could not be read. There is no built-in price to fall back to. */
export function usePublicPlans(): { plans: PublicPlans | null | 'loading'; reload: () => void } {
  const [plans, setPlans] = useState<PublicPlans | null | 'loading'>('loading');

  const read = useCallback(async () => {
    const client = authClient() as unknown as { rpc: (n: string) => PromiseLike<{ data: unknown }> } | null;
    const parsed = publicPlansSchema.safeParse(client ? (await client.rpc('public_plan_catalog')).data : null);
    setPlans(parsed.success ? parsed.data : null);
  }, []);

  useEffect(() => {
    void read();
    const refresh = () => {
      if (document.visibilityState === 'visible') void read();
    };
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [read]);

  return { plans, reload: () => { setPlans('loading'); void read(); } };
}
