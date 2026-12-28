'use client';

/** Buyer prices from the admin Pricing settings, for the Plans and credits screen. */
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { authClient } from '../auth/supabase-auth';

const publicPricesSchema = z.object({
  buyer_extra_request_minor: z.number().int(),
  buyer_free_requests: z.number().int(),
  buyer_starter_requests: z.number().int(),
  buyer_starter_price_minor: z.number().int(),
});
type PublicPrices = z.infer<typeof publicPricesSchema>;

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
