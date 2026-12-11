/**
 * split-payment.ts — pure, unit-tested payment split calculation.
 *
 * All amounts are in integer minor units (kobo for NGN).
 * Rounding: round half up (Math.floor(x + 0.5)). Remainder goes to vendor.
 * No side-effects; call write_payment_ledger_group() on the server to persist.
 */

export interface RateSettingsSnapshot {
  commissionPct: number;
  vatEnabled: boolean;
  vatPct: number;
  vatAppliesTo: 'commission';
  pricesIncludeVat: boolean;
  processorFeeBearer: 'platform' | 'vendor' | 'buyer';
  processorFeeMinor: number;
  inspFeePlatformSharePct: number;
  inspFeeCreditPct: number;
}

export type PaymentPurpose =
  | 'inspection_fee'
  | 'inspection_balance'
  | 'service_payment'
  | 'change_order'
  | 'booking_fee'
  | 'buyer_starter'
  | 'vendor_pro'
  | 'credit_topup'
  | 'plan';

export interface SplitInput {
  /** Gross payment amount in kobo. */
  amountMinor: number;
  purpose: PaymentPurpose;
  settings: RateSettingsSnapshot;
  /**
   * For inspection_balance: the platform commission already collected from the
   * inspection fee (= inspFeePlatformSharePct % of the inspection fee amount).
   */
  creditedCommissionMinor?: number;
  /**
   * For inspection_balance: the full job price in kobo, used to compute the
   * total commission on the job (commission_pct × full_job_price).
   */
  fullJobPriceMinor?: number;
}

export interface SplitResult {
  /** Gross payment amount (equals input amountMinor). */
  amountMinor: number;
  /** Processor fee charged by payment gateway. */
  processorFeeMinor: number;
  /**
   * Platform commission collected with this payment.
   * For inspection_balance this is the remaining commission (total minus credited).
   * For plan/credit purchases this equals amountMinor (all goes to platform).
   */
  commissionMinor: number;
  /** VAT on the commission, if vatEnabled. */
  vatMinor: number;
  /**
   * Amount the vendor receives from this payment.
   * Zero for plan/credit purchases (no vendor involved).
   */
  vendorAmountMinor: number;
  /**
   * Platform net: commission minus the processor fee when the platform bears it.
   * This is what platform actually retains after paying the processor.
   */
  platformNetMinor: number;
}

/** Round half up — 0.5 rounds to 1. Accurate for positive integer kobo values. */
function roundHalfUp(x: number): number {
  return Math.floor(x + 0.5);
}

/**
 * Compute the split for a single payment.
 *
 * The function is immutable and throws on invalid input so callers can catch
 * before writing anything to the database.
 */
export function splitPayment(input: SplitInput): SplitResult {
  const {
    amountMinor,
    purpose,
    settings,
    creditedCommissionMinor = 0,
    fullJobPriceMinor,
  } = input;

  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new Error('splitPayment: amountMinor must be a positive integer (kobo)');
  }

  const {
    commissionPct,
    vatEnabled,
    vatPct,
    pricesIncludeVat,
    processorFeeBearer,
    processorFeeMinor,
    inspFeePlatformSharePct,
  } = settings;

  const processorBornByVendor = processorFeeBearer === 'vendor' ? processorFeeMinor : 0;
  const processorBornByPlatform = processorFeeBearer === 'platform' ? processorFeeMinor : 0;

  let commissionMinor: number;
  let vatMinor: number;
  let vendorAmountMinor: number;

  if (purpose === 'inspection_fee') {
    // Platform takes inspFeePlatformSharePct of the fee. VAT is charged on that commission only.
    commissionMinor = roundHalfUp((amountMinor * inspFeePlatformSharePct) / 100);
    vatMinor = vatEnabled ? roundHalfUp((commissionMinor * vatPct) / 100) : 0;
    vendorAmountMinor = amountMinor - commissionMinor - vatMinor - processorBornByVendor;
  } else if (purpose === 'inspection_balance') {
    // Commission is on the full job price, minus what was already collected from the fee.
    if (fullJobPriceMinor == null) {
      throw new Error(
        'splitPayment: fullJobPriceMinor is required for purpose inspection_balance',
      );
    }
    const totalJobCommission = roundHalfUp((fullJobPriceMinor * commissionPct) / 100);
    commissionMinor = Math.max(0, totalJobCommission - creditedCommissionMinor);
    vatMinor = vatEnabled ? roundHalfUp((commissionMinor * vatPct) / 100) : 0;
    vendorAmountMinor = amountMinor - commissionMinor - vatMinor - processorBornByVendor;
  } else if (
    purpose === 'buyer_starter' ||
    purpose === 'vendor_pro' ||
    purpose === 'credit_topup' ||
    purpose === 'plan'
  ) {
    // Platform revenue: entire amount goes to platform; no vendor share.
    if (vatEnabled && pricesIncludeVat) {
      // VAT is already embedded in the price — extract it.
      vatMinor = roundHalfUp((amountMinor * vatPct) / (100 + vatPct));
      commissionMinor = amountMinor - vatMinor;
    } else if (vatEnabled) {
      commissionMinor = amountMinor;
      vatMinor = roundHalfUp((amountMinor * vatPct) / 100);
    } else {
      commissionMinor = amountMinor;
      vatMinor = 0;
    }
    vendorAmountMinor = 0;
  } else {
    // service_payment, change_order, booking_fee, and future purposes.
    commissionMinor = roundHalfUp((amountMinor * commissionPct) / 100);
    vatMinor = vatEnabled ? roundHalfUp((commissionMinor * vatPct) / 100) : 0;
    vendorAmountMinor = amountMinor - commissionMinor - vatMinor - processorBornByVendor;
  }

  if (vendorAmountMinor < 0) {
    throw new Error(
      'splitPayment: vendorAmountMinor is negative — commission/VAT/fees exceed the payment amount',
    );
  }

  const platformNetMinor = commissionMinor - processorBornByPlatform;

  return {
    amountMinor,
    processorFeeMinor,
    commissionMinor,
    vatMinor,
    vendorAmountMinor,
    platformNetMinor,
  };
}
