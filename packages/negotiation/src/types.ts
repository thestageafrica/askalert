import { z } from 'zod';

export const negotiationStateSchema = z.enum([
  'OPENING',
  'COUNTERED',
  'VENDOR_REVISED',
  'STALLED',
  'AGREED',
  'WITHDRAWN',
  'EXPIRED',
]);
export type NegotiationState = z.infer<typeof negotiationStateSchema>;

export const negotiationPrioritySchema = z.enum(['price', 'speed', 'rating', 'distance']);
export type NegotiationPriority = z.infer<typeof negotiationPrioritySchema>;

export const negotiationSettingsSchema = z.object({
  ceilingMinor: z.number().int().positive().nullable(),
  targetMinor: z.number().int().positive().nullable(),
  priorities: z.array(negotiationPrioritySchema).max(4).default(['price', 'speed']),
  maxRounds: z.number().int().min(1).max(8).default(3),
  allowDateFlexibility: z.boolean().default(false),
  vendorsMayLearnTarget: z.boolean().default(false),
  concurrentVendorCap: z.number().int().min(1).max(6).default(3),
  roundHours: z.number().int().min(1).max(72).default(24),
});
export type NegotiationSettings = z.infer<typeof negotiationSettingsSchema>;

export const DEFAULT_NEGOTIATION_SETTINGS: NegotiationSettings = {
  ceilingMinor: null,
  targetMinor: null,
  priorities: ['price', 'speed'],
  maxRounds: 3,
  allowDateFlexibility: false,
  vendorsMayLearnTarget: false,
  concurrentVendorCap: 3,
  roundHours: 24,
};

export type CounterProposal = {
  amountMinor: number;
  currency: 'NGN';
  message: string;
  round: number;
  inspectionFeeMinor?: number | null;
};

export type PolicyVerdict = {
  ok: boolean;
  reason?: string;
  code?:
    | 'above_ceiling'
    | 'below_floor'
    | 'inspection_not_negotiable'
    | 'regulated'
    | 'leak'
    | 'round_limit'
    | 'stalled'
    | 'closed'
    | 'bad_amount';
  scrubbedMessage?: string;
};
