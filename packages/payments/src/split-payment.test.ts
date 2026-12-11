import { describe, expect, it } from 'vitest';
import { splitPayment } from './split-payment';
import type { RateSettingsSnapshot } from './split-payment';

// Base settings matching Phase 12 defaults.
// Amounts are in kobo: 1 naira = 100 kobo.
const baseSettings: RateSettingsSnapshot = {
  commissionPct: 10,
  vatEnabled: false,
  vatPct: 7.5,
  vatAppliesTo: 'commission',
  pricesIncludeVat: false,
  processorFeeBearer: 'platform',
  processorFeeMinor: 0,
  inspFeePlatformSharePct: 50,
  inspFeeCreditPct: 100,
};

// Phase 12 doc example: inspection fee ₦5,000 + job ₦45,000, 10% commission.
// Kobo: F = 500_000, P = 4_500_000, balance = 4_000_000.
const F = 500_000;   // ₦5,000 inspection fee
const P = 4_500_000; // ₦45,000 job price
const B = 4_000_000; // ₦40,000 balance (P - F)

describe('splitPayment — inspection first (₦5,000 fee + ₦45,000 job, 10%)', () => {
  it('inspection_fee: platform takes 50%, vendor gets 50%', () => {
    const r = splitPayment({ amountMinor: F, purpose: 'inspection_fee', settings: baseSettings });
    expect(r.commissionMinor).toBe(250_000);    // 50% of 500_000
    expect(r.vendorAmountMinor).toBe(250_000);  // 50% of 500_000
    expect(r.vatMinor).toBe(0);
    expect(r.processorFeeMinor).toBe(0);
    expect(r.amountMinor).toBe(F);
  });

  it('inspection_balance: remaining commission = total − credited, VAT disabled', () => {
    const r = splitPayment({
      amountMinor: B,
      purpose: 'inspection_balance',
      settings: baseSettings,
      creditedCommissionMinor: 250_000, // platform share already collected from fee
      fullJobPriceMinor: P,
    });
    // total job commission = 10% × 4_500_000 = 450_000
    // credited = 250_000
    // remaining = 200_000
    expect(r.commissionMinor).toBe(200_000);
    expect(r.vatMinor).toBe(0);
    // vendor amount = 4_000_000 − 200_000 = 3_800_000
    expect(r.vendorAmountMinor).toBe(3_800_000);
    expect(r.amountMinor).toBe(B);
  });

  it('inspection_balance: VAT enabled 7.5% applies to remaining commission', () => {
    const r = splitPayment({
      amountMinor: B,
      purpose: 'inspection_balance',
      settings: { ...baseSettings, vatEnabled: true },
      creditedCommissionMinor: 250_000,
      fullJobPriceMinor: P,
    });
    // remaining commission = 200_000
    // vat = 7.5% × 200_000 = 15_000
    expect(r.commissionMinor).toBe(200_000);
    expect(r.vatMinor).toBe(15_000);
    expect(r.vendorAmountMinor).toBe(3_785_000); // 4_000_000 − 200_000 − 15_000
  });
});

describe('splitPayment — VAT on the inspection fee commission', () => {
  it('inspection_fee: VAT is 7.5% of the platform share only, taken from the vendor share', () => {
    const r = splitPayment({ amountMinor: F, purpose: 'inspection_fee', settings: { ...baseSettings, vatEnabled: true, vatPct: 7.5 } });
    expect(r.commissionMinor).toBe(250_000);
    expect(r.vatMinor).toBe(18_750); // 7.5% of 250_000
    expect(r.vendorAmountMinor).toBe(231_250);
    expect(r.vendorAmountMinor + r.commissionMinor + r.vatMinor).toBe(F);
  });
});

describe('splitPayment — fixed price ₦18,000 service_payment at 10%', () => {
  const AMT = 1_800_000; // ₦18,000 in kobo

  it('VAT disabled: commission 10%, vendor 90%', () => {
    const r = splitPayment({ amountMinor: AMT, purpose: 'service_payment', settings: baseSettings });
    expect(r.commissionMinor).toBe(180_000);
    expect(r.vatMinor).toBe(0);
    expect(r.vendorAmountMinor).toBe(1_620_000);
    expect(r.platformNetMinor).toBe(180_000);
  });

  it('VAT enabled 7.5%: commission 10%, VAT on commission, vendor gets remainder', () => {
    const r = splitPayment({
      amountMinor: AMT,
      purpose: 'service_payment',
      settings: { ...baseSettings, vatEnabled: true },
    });
    expect(r.commissionMinor).toBe(180_000);
    expect(r.vatMinor).toBe(13_500); // 7.5% × 180_000
    expect(r.vendorAmountMinor).toBe(1_606_500); // 1_800_000 − 180_000 − 13_500
  });
});

describe('splitPayment — change_order', () => {
  it('change_order ₦10,000 at 10% commission', () => {
    const r = splitPayment({
      amountMinor: 1_000_000,
      purpose: 'change_order',
      settings: baseSettings,
    });
    expect(r.commissionMinor).toBe(100_000);
    expect(r.vendorAmountMinor).toBe(900_000);
  });
});

describe('splitPayment — plan and credit purchases', () => {
  it('buyer_starter: full amount goes to platform, no vendor share', () => {
    const r = splitPayment({
      amountMinor: 150_000,
      purpose: 'buyer_starter',
      settings: baseSettings,
    });
    expect(r.commissionMinor).toBe(150_000);
    expect(r.vendorAmountMinor).toBe(0);
    expect(r.vatMinor).toBe(0);
  });

  it('credit_topup with VAT excluded from price: VAT added on top', () => {
    const r = splitPayment({
      amountMinor: 100_000,
      purpose: 'credit_topup',
      settings: { ...baseSettings, vatEnabled: true, pricesIncludeVat: false },
    });
    expect(r.vatMinor).toBe(7_500); // 7.5% × 100_000
    expect(r.commissionMinor).toBe(100_000);
    expect(r.vendorAmountMinor).toBe(0);
  });

  it('buyer_starter with VAT included in price: VAT extracted from amount', () => {
    const r = splitPayment({
      amountMinor: 150_000,
      purpose: 'buyer_starter',
      settings: { ...baseSettings, vatEnabled: true, pricesIncludeVat: true },
    });
    // VAT = floor(150_000 × 7.5 / 107.5 + 0.5) = floor(10465.1... + 0.5) = 10465
    expect(r.vatMinor).toBe(10_465);
    expect(r.commissionMinor).toBe(139_535); // 150_000 − 10_465
    expect(r.vendorAmountMinor).toBe(0);
  });
});

describe('splitPayment — rounding (round half up)', () => {
  it('₦5,555 kobo at 10%: 555.5 → rounds to 556; vendor gets 4,999', () => {
    const r = splitPayment({
      amountMinor: 5_555,
      purpose: 'service_payment',
      settings: baseSettings,
    });
    expect(r.commissionMinor).toBe(556);
    expect(r.vendorAmountMinor).toBe(4_999); // remainder to vendor
  });

  it('exact amount: no rounding artefact', () => {
    const r = splitPayment({
      amountMinor: 1_000_000,
      purpose: 'service_payment',
      settings: baseSettings,
    });
    expect(r.commissionMinor).toBe(100_000);
    expect(r.vendorAmountMinor).toBe(900_000);
  });
});

describe('splitPayment — processor fee bearer', () => {
  it('vendor bears processor fee: deducted from vendor amount', () => {
    const r = splitPayment({
      amountMinor: 1_800_000,
      purpose: 'service_payment',
      settings: { ...baseSettings, processorFeeBearer: 'vendor', processorFeeMinor: 10_000 },
    });
    expect(r.commissionMinor).toBe(180_000);
    expect(r.processorFeeMinor).toBe(10_000);
    expect(r.vendorAmountMinor).toBe(1_610_000); // 1_800_000 − 180_000 − 10_000
    expect(r.platformNetMinor).toBe(180_000);     // platform unaffected
  });

  it('platform bears processor fee: deducted from platform net', () => {
    const r = splitPayment({
      amountMinor: 1_800_000,
      purpose: 'service_payment',
      settings: { ...baseSettings, processorFeeBearer: 'platform', processorFeeMinor: 10_000 },
    });
    expect(r.commissionMinor).toBe(180_000);
    expect(r.processorFeeMinor).toBe(10_000);
    expect(r.vendorAmountMinor).toBe(1_620_000); // vendor unaffected
    expect(r.platformNetMinor).toBe(170_000);    // 180_000 − 10_000
  });
});

describe('splitPayment — partial and full refunds (amounts)', () => {
  it('partial refund of 50%: commission proportional', () => {
    // Partial refund: same function, just called with half the amount.
    const full = splitPayment({ amountMinor: 1_000_000, purpose: 'service_payment', settings: baseSettings });
    const partial = splitPayment({ amountMinor: 500_000, purpose: 'service_payment', settings: baseSettings });
    expect(partial.commissionMinor).toBe(full.commissionMinor / 2);
    expect(partial.vendorAmountMinor).toBe(full.vendorAmountMinor / 2);
  });
});

describe('splitPayment — validation', () => {
  it('throws when amountMinor is zero', () => {
    expect(() =>
      splitPayment({ amountMinor: 0, purpose: 'service_payment', settings: baseSettings }),
    ).toThrow('amountMinor must be a positive integer');
  });

  it('throws when amountMinor is negative', () => {
    expect(() =>
      splitPayment({ amountMinor: -1, purpose: 'service_payment', settings: baseSettings }),
    ).toThrow('amountMinor must be a positive integer');
  });

  it('throws when amountMinor is a float', () => {
    expect(() =>
      splitPayment({ amountMinor: 100.5, purpose: 'service_payment', settings: baseSettings }),
    ).toThrow('amountMinor must be a positive integer');
  });

  it('throws for inspection_balance without fullJobPriceMinor', () => {
    expect(() =>
      splitPayment({
        amountMinor: 4_000_000,
        purpose: 'inspection_balance',
        settings: baseSettings,
      }),
    ).toThrow('fullJobPriceMinor is required');
  });

  it('throws when vendor amount would go negative', () => {
    // 100% commission would leave nothing for vendor
    expect(() =>
      splitPayment({
        amountMinor: 1_000,
        purpose: 'service_payment',
        settings: { ...baseSettings, commissionPct: 100, processorFeeBearer: 'vendor', processorFeeMinor: 1 },
      }),
    ).toThrow('vendorAmountMinor is negative');
  });
});
