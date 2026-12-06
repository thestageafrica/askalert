import type { AppRequest, Quote } from './types';

/** Demo total matching the landing phone + protect slider (₦128,500). */
export const DEMO_TOTAL_MINOR = 12_850_000;
export const DEMO_COMMISSION_PCT = 12;
export const DEMO_PROCESSING_FEE_MINOR = 160_000;
export const DEMO_HOLD_PCT = 40;
export const DEMO_FEE_BEARER = 'vendor' as const;
export const DEMO_ESCROW_BOUNDS = {
  minHoldPct: 0,
  maxHoldPct: 100,
  vendorMinReleasePct: 0,
} as const;

export const mockQuotes: Quote[] = [
  {
    id: 'q_nest',
    vendorAlias: 'Lagos Nest',
    verified: true,
    priceMinor: DEMO_TOTAL_MINOR,
    availability: 'Fri–Sun · ready now',
    rating: 4.9,
    reason: 'Best match for your dates, area and budget.',
    recommended: true,
  },
  {
    id: 'q_palm',
    vendorAlias: 'Palm Court',
    verified: true,
    priceMinor: 13_200_000,
    availability: 'Fri–Sun · pool access',
    rating: 4.7,
    reason: 'Strong reviews, a little above budget.',
  },
  {
    id: 'q_ocean',
    vendorAlias: 'Oceanview Stay',
    verified: true,
    priceMinor: 14_500_000,
    availability: 'Fri–Mon · sea view',
    rating: 4.8,
    reason: 'Premium option if you want the view.',
  },
];

export const seedRequest: AppRequest = {
  id: 'req_shortlet_01',
  categorySlug: 'shortlets',
  categoryName: 'Shortlets',
  title: '2-bedroom shortlet · Lagos',
  status: 'quotes_ready',
  involvement: 'assist',
  answers: {
    check_in: '2026-11-21',
    check_out: '2026-11-23',
    guests: 2,
    bedrooms: 2,
    budget_per_night: 5_000_000,
    area: 'Lagos Island',
  },
  createdAt: new Date().toISOString(),
  quotes: mockQuotes,
  chatId: 'chat_shortlet_01',
};

/** @deprecated Prefer buyer-chat-demo for offline seeds; kept for marketing/tests. */
export { DEMO_CHAT_SEED as seedChat } from './buyer-chat-demo';

