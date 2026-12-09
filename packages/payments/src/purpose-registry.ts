/**
 * Purpose registry — single source of truth for payment purpose display config.
 * Adding a new purpose requires one entry here and no new checkout code.
 */

export type PaymentAudience = 'buyer' | 'vendor' | 'both';

export interface PurposeConfig {
  /** Short display label, e.g. "Buyer Starter pass" */
  label: string;
  /** Longer line, e.g. "Buyer Starter — 30 days of expanded access" */
  forLabel: string;
  /** What the user gets, one sentence */
  receipt: string;
  /** Invoice expiry in hours */
  expiryHours: number;
  /** Who pays */
  audience: PaymentAudience;
}

export const PURPOSE_REGISTRY: Record<string, PurposeConfig> = {
  buyer_starter: {
    label: 'Buyer Starter pass',
    forLabel: 'Buyer Starter — 30 days of expanded access',
    receipt: 'Your Starter pass is now active. You can send more asks and chat on WhatsApp.',
    expiryHours: 24,
    audience: 'buyer',
  },
  vendor_pro: {
    label: 'Vendor Pro subscription',
    forLabel: 'Vendor Pro — full access and lead priority',
    receipt: 'Your Vendor Pro subscription is now active. You have full access and priority leads.',
    expiryHours: 24,
    audience: 'vendor',
  },
  credit_topup: {
    label: 'Credit top-up',
    forLabel: 'Credit top-up — added to your AskAlert wallet',
    receipt: 'Credits have been added to your wallet.',
    expiryHours: 24,
    audience: 'buyer',
  },
  inspection_fee: {
    label: 'Inspection fee',
    forLabel: 'Inspection fee — visit and diagnosis',
    receipt: 'Your inspection is confirmed. The vendor will contact you to schedule.',
    expiryHours: 48,
    audience: 'buyer',
  },
  inspection_balance: {
    label: 'Job completion balance',
    forLabel: 'Job completion — balance payment',
    receipt: 'Job balance received. The vendor can now complete the job.',
    expiryHours: 168,
    audience: 'buyer',
  },
  service_payment: {
    label: 'Service payment',
    forLabel: 'Service payment — pay your vendor',
    receipt: 'Payment received. The vendor will be notified.',
    expiryHours: 168,
    audience: 'buyer',
  },
  booking_fee: {
    label: 'Booking fee',
    forLabel: 'Booking fee — secure your slot',
    receipt: 'Your slot is confirmed. The vendor will be in touch.',
    expiryHours: 24,
    audience: 'buyer',
  },
  change_order: {
    label: 'Change order',
    forLabel: 'Change order — additional scope',
    receipt: 'Change order payment received. Work can proceed.',
    expiryHours: 72,
    audience: 'buyer',
  },
  staged_fee: {
    label: 'Staged payment fee',
    forLabel: 'Staged payment fee',
    receipt: 'Staged payment fee charged.',
    expiryHours: 24,
    audience: 'buyer',
  },
};

export function getPurposeConfig(purpose: string): PurposeConfig {
  return PURPOSE_REGISTRY[purpose] ?? {
    label: 'Payment',
    forLabel: 'AskAlert payment',
    receipt: 'Payment received.',
    expiryHours: 24,
    audience: 'buyer',
  };
}
