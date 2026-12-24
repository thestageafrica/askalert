'use client';

import { useEffect, useState } from 'react';
import { z } from 'zod';
import { authClient } from '../auth/supabase-auth';

/** What the buyer is about to pay for: an invoice that exists, or a quote whose Book button makes one. */
export type RefundRulesTarget = { paymentId: string } | { quoteId: string };

const schema = z.object({ ok: z.literal(true), rules: z.array(z.string()), vat_note: z.string().nullable() });

export type RefundRulesState =
  | { status: 'none' | 'loading' | 'failed' }
  | { status: 'ready'; rules: string[]; vatNote: string | null };

type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> };

export async function fetchRefundRules(client: unknown, target: RefundRulesTarget): Promise<RefundRulesState> {
  const args = 'paymentId' in target ? { p_payment_id: target.paymentId } : { p_quote_id: target.quoteId };
  const { data, error } = await (client as Rpc).rpc('get_refund_rules', args);
  const parsed = error ? null : schema.safeParse(data);
  if (!parsed?.success) return { status: 'failed' };
  if (parsed.data.rules.length === 0) return { status: 'none' };
  return { status: 'ready', rules: parsed.data.rules, vatNote: parsed.data.vat_note };
}

export function useRefundRules(target: RefundRulesTarget | null): RefundRulesState {
  const key = target ? ('paymentId' in target ? `p:${target.paymentId}` : `q:${target.quoteId}`) : '';
  const [state, setState] = useState<RefundRulesState>({ status: 'none' });
  useEffect(() => {
    const client = authClient();
    if (!key || !client) {
      setState({ status: 'none' });
      return;
    }
    let live = true;
    setState({ status: 'loading' });
    const id = key.slice(2);
    void fetchRefundRules(client, key.startsWith('p:') ? { paymentId: id } : { quoteId: id }).then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, [key]);
  return state;
}
