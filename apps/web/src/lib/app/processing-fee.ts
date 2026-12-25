'use client';

import { useEffect, useState } from 'react';
import { z } from 'zod';
import { authClient } from '../auth/supabase-auth';

export type MethodGroup = 'local' | 'international';

const option = z.object({
  group: z.enum(['local', 'international']),
  fee_minor: z.number().int(),
  total_minor: z.number().int(),
  methods: z.array(z.string()),
  transfer_unavailable: z.boolean(),
});

const schema = z.object({
  ok: z.literal(true),
  status: z.string(),
  price_minor: z.number().int(),
  fee_minor: z.number().int().nullable(),
  total_minor: z.number().int().nullable(),
  options: z.array(option),
});

export type Processing = z.infer<typeof schema>;
export type ProcessingOption = z.infer<typeof option>;

const holdSchema = z.object({ ok: z.literal(true), difference_payment_id: z.string().nullable() });

type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> };

export async function fetchProcessing(client: unknown, paymentId: string): Promise<Processing | null> {
  const { data, error } = await (client as Rpc).rpc('get_payment_processing', { p_payment_id: paymentId });
  const parsed = error ? null : schema.safeParse(data);
  return parsed?.success ? parsed.data : null;
}

export function useProcessing(paymentId: string | null, status?: string): Processing | null {
  const [state, setState] = useState<Processing | null>(null);
  useEffect(() => {
    const client = authClient();
    setState(null);
    if (!paymentId || !client) return;
    let live = true;
    void fetchProcessing(client, paymentId).then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, [paymentId, status]);
  return state;
}

/** The invoice for the difference of a held payment, when there is one to pay. */
export async function fetchDifferencePayment(client: unknown, paymentId: string): Promise<string | null> {
  const { data, error } = await (client as Rpc).rpc('get_payment_fee_hold', { p_payment_id: paymentId });
  const parsed = error ? null : holdSchema.safeParse(data);
  return parsed?.success ? parsed.data.difference_payment_id : null;
}

export async function cancelHeldPayment(client: unknown, paymentId: string): Promise<boolean> {
  const { error } = await (client as Rpc).rpc('cancel_fee_shortfall', { p_payment_id: paymentId });
  return !error;
}
