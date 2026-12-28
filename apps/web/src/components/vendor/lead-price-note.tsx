'use client';

import { useEffect, useState } from 'react';
import { formatNaira } from '@askalert/payments/browser';
import { authClient } from '../../lib/auth/supabase-auth';

/** What sending a quote on this lead will cost, from the Pricing settings. Nothing when nothing is charged. */
export function LeadPriceNote({ leadId }: { leadId: string }) {
  const [price, setPrice] = useState<number | null>(null);
  useEffect(() => {
    const client = authClient();
    if (!client) return;
    void (client as unknown as { rpc: (n: string, a: Record<string, unknown>) => PromiseLike<{ data: unknown }> })
      .rpc('my_lead_price', { p_lead_id: leadId })
      .then((res) => setPrice(typeof res.data === 'number' ? res.data : null));
  }, [leadId]);
  if (!price) return null;
  return (
    <p className="mt-3 rounded-xl border border-border bg-card px-3 py-2 text-sm font-semibold text-foreground">
      Sending a quote on this lead costs {formatNaira({ amountKobo: price, currency: 'NGN' })} from your credit. It is charged once.
    </p>
  );
}
