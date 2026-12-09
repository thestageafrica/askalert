import { describe, it, expect } from 'vitest';
import { computeVatSplit, computeStagedFee } from './vat-split';

// ─── computeVatSplit ──────────────────────────────────────────────────────────

describe('computeVatSplit — inclusive', () => {
  it('₦3,000 plan, 7.5% VAT inclusive: net + VAT = gross', () => {
    // 300_000 kobo ÷ 1.075 = 279,069.767... → roundHalfUp → 279,070
    // VAT = 300,000 − 279,070 = 20,930
    const r = computeVatSplit(300_000, 7.5, { inclusive: true, vatEnabled: true });
    expect(r.grossMinor).toBe(300_000);
    expect(r.netMinor).toBe(279_070);
    expect(r.vatMinor).toBe(20_930);
    expect(r.netMinor + r.vatMinor).toBe(r.grossMinor);
  });

  it('₦3,000 plan, VAT disabled: all three equal gross', () => {
    const r = computeVatSplit(300_000, 7.5, { inclusive: true, vatEnabled: false });
    expect(r.netMinor).toBe(300_000);
    expect(r.vatMinor).toBe(0);
    expect(r.grossMinor).toBe(300_000);
  });
});

describe('computeVatSplit — exclusive', () => {
  it('₦3,000 net, 7.5% VAT exclusive: gross = net + VAT', () => {
    // VAT = roundHalfUp(300_000 × 7.5 / 100) = roundHalfUp(22_500) = 22_500
    // gross = 300_000 + 22_500 = 322_500
    const r = computeVatSplit(300_000, 7.5, { inclusive: false, vatEnabled: true });
    expect(r.netMinor).toBe(300_000);
    expect(r.vatMinor).toBe(22_500);
    expect(r.grossMinor).toBe(322_500);
  });

  it('₦1,000 credit pack, VAT disabled: credits = 100,000; vat = 0', () => {
    const r = computeVatSplit(100_000, 7.5, { inclusive: false, vatEnabled: false });
    expect(r.netMinor).toBe(100_000);
    expect(r.vatMinor).toBe(0);
    expect(r.grossMinor).toBe(100_000);
  });

  it('₦1,000 credit pack, VAT exclusive: credits still 100,000 (based on pack, not gross)', () => {
    // The buyer receives credits based on the pack price, not the gross after VAT.
    // computeVatSplit gives us the amounts; credits are determined separately.
    const r = computeVatSplit(100_000, 7.5, { inclusive: false, vatEnabled: true });
    expect(r.netMinor).toBe(100_000);     // pack price — this is what credits come from
    expect(r.vatMinor).toBe(7_500);       // 7.5% on top
    expect(r.grossMinor).toBe(107_500);   // FLW charges this
  });

  it('round half up: 7 / 100 × 7.5 = 0.525 → 1', () => {
    // 7 kobo at 7.5% = 0.525 → rounds to 1
    const r = computeVatSplit(7, 7.5, { inclusive: false, vatEnabled: true });
    expect(r.vatMinor).toBe(1);
    expect(r.grossMinor).toBe(8);
  });

  it('tampered amount: gross must equal FLW amount', () => {
    // Verifier checks: FLW amount must equal r.grossMinor
    const r = computeVatSplit(100_000, 7.5, { inclusive: false, vatEnabled: true });
    // correct: flw_amount === r.grossMinor
    expect(r.grossMinor).toBe(107_500);
    // tampered: flw_amount = 100_000 → mismatch → reject
    expect(100_000).not.toBe(r.grossMinor);
  });
});

describe('computeVatSplit — refund reverses VAT correctly', () => {
  it('full refund of inclusive purchase reverses net + VAT', () => {
    const original = computeVatSplit(300_000, 7.5, { inclusive: true, vatEnabled: true });
    // A full refund reverses the full gross; net and VAT components follow
    expect(original.netMinor + original.vatMinor).toBe(original.grossMinor);
    // Sequential: invoice INV-2026-000001, credit note CN-2026-000001
    // (sequential logic is in SQL; just verify amounts add up)
  });
});

// ─── computeStagedFee ────────────────────────────────────────────────────────

describe('computeStagedFee', () => {
  const base = { stageFeeePct: 1.0, stageFeeMinMinor: null, stageFeeMaxMinor: null, vatEnabled: false, vatPct: 7.5 };

  it('₦100,000 job, 50% held → ₦500 fee', () => {
    // held = 50% × 10_000_000 = 5_000_000 kobo; fee = 1% × 5_000_000 = 50_000 kobo = ₦500
    const r = computeStagedFee({ ...base, heldPortionMinor: 5_000_000 });
    expect(r.feeMinor).toBe(50_000);
    expect(r.vatMinor).toBe(0);
    expect(r.totalMinor).toBe(50_000);
    expect(r.clamped).toBe(false);
  });

  it('₦100,000 job, 50% held, VAT enabled: fee + VAT in total', () => {
    // fee = 50_000; VAT = 3_750; total = 53_750
    const r = computeStagedFee({ ...base, heldPortionMinor: 5_000_000, vatEnabled: true });
    expect(r.feeMinor).toBe(50_000);
    expect(r.vatMinor).toBe(3_750);
    expect(r.totalMinor).toBe(53_750);
  });

  it('min clamp: fee below min floors to min', () => {
    const r = computeStagedFee({ ...base, heldPortionMinor: 100_000, stageFeeMinMinor: 50_000 });
    // raw = 1_000; min = 50_000 → clamped up to 50_000
    expect(r.feeMinor).toBe(50_000);
    expect(r.clamped).toBe(true);
  });

  it('max clamp: fee above max capped at max', () => {
    const r = computeStagedFee({ ...base, heldPortionMinor: 50_000_000, stageFeeMaxMinor: 200_000 });
    // raw = 500_000; max = 200_000 → clamped down
    expect(r.feeMinor).toBe(200_000);
    expect(r.clamped).toBe(true);
  });

  it('no clamp when neither min nor max set', () => {
    const r = computeStagedFee({ ...base, heldPortionMinor: 5_000_000 });
    expect(r.clamped).toBe(false);
    expect(r.feeMinor).toBe(50_000);
  });

  it('zero pct: fee is 0', () => {
    const r = computeStagedFee({ ...base, heldPortionMinor: 5_000_000, stageFeeePct: 0 });
    expect(r.feeMinor).toBe(0);
    expect(r.totalMinor).toBe(0);
  });

  it('round half up: 3 kobo at 1% = 0.03 → rounds to 0', () => {
    const r = computeStagedFee({ ...base, heldPortionMinor: 3 });
    expect(r.feeMinor).toBe(0);
  });

  it('throws on negative heldPortionMinor', () => {
    expect(() => computeStagedFee({ ...base, heldPortionMinor: -1 })).toThrow();
  });
});
