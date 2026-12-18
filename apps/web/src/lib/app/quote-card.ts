import type { SupabaseClient } from '@supabase/supabase-js';
import type { AskAlertSupabase } from '@askalert/db';
import { z } from 'zod';
import { createMoney, formatNaira } from '@askalert/payments/browser';
import type { Quote } from './types';

const cardSchema = z.object({
  quote_id: z.string(),
  quote_type: z.enum(['fixed', 'inspection_first']),
  type_tag: z.string(),
  price_minor: z.number().int().nullable().optional(),
  price_text: z.string().nullable().optional(),
  inspection_fee_minor: z.number().int().nullable().optional(),
  inspection_text: z.string().nullable().optional(),
  job_price_text: z.string().nullable().optional(),
  button_text: z.string(),
  includes_materials: z.boolean().nullable().optional(),
  includes_transport: z.boolean().nullable().optional(),
  earliest_availability: z.string().nullable().optional(),
  conditions: z.string().nullable().optional(),
});

export type QuoteCardData = z.infer<typeof cardSchema>;

/** The server's own card for a quote: type tag, price block and button text come from here. */
export async function fetchQuoteCard(client: AskAlertSupabase, quoteId: string): Promise<QuoteCardData | null> {
  const { data, error } = await (client as unknown as SupabaseClient).rpc('get_quote_card', { p_quote_id: quoteId });
  if (error) return null;
  const parsed = cardSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const bool = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null);

/** The terms a vendor typed travel in the quote's breakdown; the card shows them even before the server card loads. */
function termsFrom(quote: Quote): Pick<QuoteCardData, 'includes_materials' | 'includes_transport' | 'earliest_availability' | 'conditions'> {
  const b = quote.breakdown ?? {};
  return {
    includes_materials: bool(b.includesMaterials),
    includes_transport: bool(b.includesTransport),
    earliest_availability: str(b.earliestAvailability),
    conditions: str(b.conditions),
  };
}

/** Used while the server card loads, or if it cannot: the same words, built from the quote on screen. */
export function localQuoteCard(quote: Quote): QuoteCardData {
  const naira = (m: number) => formatNaira(createMoney(m));
  if (quote.kind === 'inspection') {
    const fee = quote.inspectionFeeMinor ?? quote.priceMinor;
    return {
      quote_id: quote.id,
      quote_type: 'inspection_first',
      type_tag: 'Inspection first',
      price_minor: null,
      price_text: null,
      inspection_fee_minor: fee,
      inspection_text: `Inspection ${naira(fee)}, credited to the job`,
      job_price_text: 'Job price after the visit',
      button_text: `Book inspection ${naira(fee)}`,
      ...termsFrom(quote),
    };
  }
  return {
    quote_id: quote.id,
    quote_type: 'fixed',
    type_tag: 'Fixed price',
    price_minor: quote.priceMinor,
    price_text: `Fixed price ${naira(quote.priceMinor)}`,
    button_text: `Book for ${naira(quote.priceMinor)}`,
    ...termsFrom(quote),
  };
}
