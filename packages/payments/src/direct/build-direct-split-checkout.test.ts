import { describe, expect, it } from 'vitest';
import { buildDirectSplitCheckout } from './build-direct-split-checkout';

const base = {
  totalMinor: 100_000,
  currency: 'NGN' as const,
  commissionPct: 10,
  vendorSubaccountId: 'RS_TEST_VENDOR',
  txRef: 'aa_split_1',
  redirectUrl: 'https://www.askalert.com/app/',
  customer: { email: 'buyer@askalert.test', name: 'Buyer' },
};

describe('buildDirectSplitCheckout', () => {
  it('splits commission to platform and flat vendor share via flat_subaccount', () => {
    const result = buildDirectSplitCheckout(base);

    expect(result.commissionMinor).toBe(10_000);
    expect(result.vendorShareMinor).toBe(90_000);
    expect(result.checkout.amount.amountMinor).toBe(100_000);
    expect(result.checkout.subaccounts).toEqual([
      {
        subaccountId: 'RS_TEST_VENDOR',
        transactionChargeType: 'flat_subaccount',
        transactionChargeMinor: 90_000,
      },
    ]);
    expect(result.checkout.meta?.mode).toBe('DIRECT_SPLIT');
  });

  it('reduces vendor share when the vendor bears the processing fee', () => {
    const result = buildDirectSplitCheckout({
      ...base,
      processingFeeMinor: 1_500,
      feeBearer: 'vendor',
    });

    expect(result.commissionMinor).toBe(10_000);
    expect(result.vendorShareMinor).toBe(88_500);
    expect(result.checkout.subaccounts?.[0]?.transactionChargeMinor).toBe(88_500);
  });

  it('keeps vendor share when the platform bears the processing fee', () => {
    const result = buildDirectSplitCheckout({
      ...base,
      processingFeeMinor: 1_500,
      feeBearer: 'platform',
    });

    expect(result.vendorShareMinor).toBe(90_000);
    expect(result.commissionMinor + result.vendorShareMinor).toBe(result.totalMinor);
  });

  it('rejects buyer fee bearer for now', () => {
    expect(() =>
      buildDirectSplitCheckout({
        ...base,
        feeBearer: 'buyer',
      }),
    ).toThrow(/buyer/i);
  });

  it('rejects when commission leaves nothing for the vendor', () => {
    expect(() =>
      buildDirectSplitCheckout({
        ...base,
        commissionPct: 100,
        processingFeeMinor: 1,
        feeBearer: 'vendor',
      }),
    ).toThrow(/nothing for the vendor/i);
  });

  it('rejects a non-Flutterwave subaccount id', () => {
    expect(() =>
      buildDirectSplitCheckout({
        ...base,
        vendorSubaccountId: 'ACCT_1',
      }),
    ).toThrow(/RS_/i);
  });
});
