import { z } from 'zod';

export const quoteKindSchema = z.enum(['instant', 'rate_card', 'custom', 'inspection_offer']);
export type QuoteKind = z.infer<typeof quoteKindSchema>;

export const quoteChannelSchema = z.enum(['app', 'whatsapp', 'system']);
export type QuoteChannel = z.infer<typeof quoteChannelSchema>;

export const vendorSendQuoteInputSchema = z.object({
  leadId: z.string().uuid(),
  kind: quoteKindSchema,
  amountMinor: z.number().int().nonnegative(),
  breakdown: z.record(z.string(), z.unknown()).default({}),
  message: z.string().max(2000).default(''),
  requestItemId: z.string().uuid().nullable().optional(),
  validHours: z.number().int().min(1).max(168).default(48),
  channel: quoteChannelSchema.default('app'),
});

export const vendorSendQuoteResultSchema = z.object({
  quote_id: z.string().uuid(),
  offer_id: z.string().uuid(),
  status: z.string(),
  valid_until: z.string().optional(),
});

export const buyerAcceptQuoteResultSchema = z.object({
  quote_id: z.string().uuid(),
  offer_id: z.string().uuid(),
  booking_id: z.string().uuid().nullable().optional(),
  inspection_booking_id: z.string().uuid().nullable().optional(),
  total_minor: z.number().int(),
  currency: z.string(),
});

export type VendorSendQuoteInput = z.infer<typeof vendorSendQuoteInputSchema>;
export type BuyerAcceptQuoteResult = z.infer<typeof buyerAcceptQuoteResultSchema>;