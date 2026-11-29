import { z } from 'zod';
import { feeBearerSchema } from '../compute-escrow-split';
import type { InitiateCheckoutInput, PaymentCurrency, SplitSubaccount } from './types';
import { paymentCurrencySchema } from './types';

export const buildDirectSplitCheckoutInputSchema = z
  .object({
    totalMinor: z
      .number()
      .int('totalMinor must be an integer in minor units.')
      .positive('totalMinor must be greater than zero.'),
    currency: paymentCurrencySchema,
    commissionPct: z.number().min(0).max(100),
    processingFeeMinor: z
      .number()
      .int('processingFeeMinor must be an integer in minor units.')
      .nonnegative('processingFeeMinor cannot be negative.')
      .default(0),
    feeBearer: feeBearerSchema.default('platform'),
    vendorSubaccountId: z
      .string()
      .min(1, 'vendorSubaccountId is required.')
      .regex(/^RS_/i, 'vendorSubaccountId must be a Flutterwave subaccount id (RS_…).'),
    txRef: z.string().min(1),
    redirectUrl: z.string().url(),
    customer: z
      .object({
        email: z.string().email(),
        name: z.string().optional(),
        phoneNumber: z.string().optional(),
      })
      .strict(),
    meta: z.record(z.string()).optional(),
    paymentOptions: z.string().optional(),
    idempotencyKey: z.string().optional(),
  })
  .strict();

export type BuildDirectSplitCheckoutInput = z.input<typeof buildDirectSplitCheckoutInputSchema>;

export type DirectSplitCheckoutResult = {
  totalMinor: number;
  commissionMinor: number;
  vendorShareMinor: number;
  processingFeeMinor: number;
  feeBearer: z.infer<typeof feeBearerSchema>;
  currency: PaymentCurrency;
  vendorSubaccountId: string;
  /** Ready for FlutterwaveDirectProvider.initiateCheckout. */
  checkout: InitiateCheckoutInput;
};

function formatZodErrors(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
      return `${path}${issue.message}`;
    })
    .join(' ');
}

/**
 * Build a DIRECT_SPLIT checkout payload in minor units.
 *
 * Uses Flutterwave `flat_subaccount` so the vendor subaccount receives an exact
 * flat share and AskAlert keeps the remainder (commission). Processing fees
 * reduce the vendor share when feeBearer is `vendor`, otherwise they are
 * absorbed by the platform remainder.
 */
export function buildDirectSplitCheckout(input: unknown): DirectSplitCheckoutResult {
  const parsed = buildDirectSplitCheckoutInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(`Invalid direct split input. ${formatZodErrors(parsed.error)}`);
  }

  const {
    totalMinor,
    currency,
    commissionPct,
    processingFeeMinor,
    feeBearer,
    vendorSubaccountId,
    txRef,
    redirectUrl,
    customer,
    meta,
    paymentOptions,
    idempotencyKey,
  } = parsed.data;

  if (feeBearer === 'buyer') {
    throw new Error(
      'Invalid direct split input. feeBearer "buyer" is not supported for DIRECT_SPLIT yet — raise the checkout total in the caller instead.',
    );
  }

  const commissionMinor = Math.floor((totalMinor * commissionPct) / 100);
  const vendorBorneFee = feeBearer === 'vendor' ? processingFeeMinor : 0;
  const vendorShareMinor = totalMinor - commissionMinor - vendorBorneFee;

  if (vendorShareMinor <= 0) {
    throw new Error(
      'Invalid direct split input. Commission and processing fee leave nothing for the vendor.',
    );
  }

  if (commissionMinor + vendorShareMinor + vendorBorneFee !== totalMinor) {
    throw new Error('Invalid direct split input. Split parts do not sum to totalMinor.');
  }

  const subaccount: SplitSubaccount = {
    subaccountId: vendorSubaccountId,
    transactionChargeType: 'flat_subaccount',
    transactionChargeMinor: vendorShareMinor,
  };

  const checkout: InitiateCheckoutInput = {
    amount: { amountMinor: totalMinor, currency },
    txRef,
    redirectUrl,
    customer,
    subaccounts: [subaccount],
    meta: {
      mode: 'DIRECT_SPLIT',
      commission_pct: String(commissionPct),
      commission_minor: String(commissionMinor),
      vendor_share_minor: String(vendorShareMinor),
      ...meta,
    },
    paymentOptions,
    idempotencyKey,
  };

  return {
    totalMinor,
    commissionMinor,
    vendorShareMinor,
    processingFeeMinor,
    feeBearer,
    currency,
    vendorSubaccountId,
    checkout,
  };
}
