'use client';

/** Prices and allowances from the admin Pricing settings. The app's own catalogue is only the shape. */
import { useEffect, useState } from 'react';
import { z } from 'zod';
import type { PlanDefinition } from '@askalert/core';
import { authClient } from '../auth/supabase-auth';

export const publicPricesSchema = z.object({
  buyer_extra_request_minor: z.number().int(),
  buyer_free_requests: z.number().int(),
  buyer_starter_requests: z.number().int(),
  buyer_starter_price_minor: z.number().int(),
});
export type PublicPrices = z.infer<typeof publicPricesSchema>;

export function withPrices(plan: PlanDefinition, prices: PublicPrices | null): PlanDefinition {
  if (!prices || plan.audience !== 'buyer') return plan;
  const starter = plan.slug === 'buyer_starter';
  return {
    ...plan,
    priceMinor: starter ? prices.buyer_starter_price_minor : plan.priceMinor,
    limits: { ...plan.limits, requestsPerMonth: starter ? prices.buyer_starter_requests : prices.buyer_free_requests },
  };
}

export function usePublicPrices(): PublicPrices | null {
  const [prices, setPrices] = useState<PublicPrices | null>(null);
  useEffect(() => {
    const client = authClient();
    if (!client) return;
    void (client as unknown as { rpc: (n: string) => PromiseLike<{ data: unknown }> }).rpc('public_prices').then((res) => {
      const parsed = publicPricesSchema.safeParse(res.data);
      if (parsed.success) setPrices(parsed.data);
    });
  }, []);
  return prices;
}
