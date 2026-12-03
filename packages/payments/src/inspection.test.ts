import { describe, expect, it } from 'vitest';
import {
  computeInspectionSplit,
  createInspectionBooking,
  creditStillValid,
  nextWarrantyRemedy,
  settleBuyerNoShow,
  settleVendorNoShow,
  transitionInspection,
} from './inspection';

const FEE = 500_000;
const JOB = 4_500_000;
const SMALL_JOB = 800_000;

describe('computeInspectionSplit', () => {
  it('matches the worked example for a ₦45,000 job', () => {
    const split = computeInspectionSplit({
      feeMinor: FEE,
      platformSharePct: 20,
      platformShareMinMinor: 0,
      jobMinor: JOB,
      commissionPct: 10,
      creditPolicy: 'full_fee',
      creditApplies: true,
    });

    expect(split.platformFeeMinor).toBe(100_000);
    expect(split.vendorFeeMinor).toBe(400_000);
    expect(split.creditMinor).toBe(500_000);
    expect(split.buyerJobMinor).toBe(4_000_000);
    expect(split.platformJobMinor).toBe(350_000);
    expect(split.vendorJobMinor).toBe(3_650_000);
    expect(split.vendorTotalMinor).toBe(4_050_000);
    expect(split.platformTotalMinor).toBe(450_000);
    expect(split.buyerTotalMinor).toBe(4_500_000);
  });

  it('handles a job where commission is below the inspection share', () => {
    const split = computeInspectionSplit({
      feeMinor: FEE,
      platformSharePct: 20,
      platformShareMinMinor: 0,
      jobMinor: SMALL_JOB,
      commissionPct: 10,
      creditPolicy: 'full_fee',
      creditApplies: true,
    });

    expect(split.buyerJobMinor).toBe(300_000);
    expect(split.platformJobMinor).toBe(0);
    expect(split.vendorJobMinor).toBe(300_000);
    expect(split.vendorTotalMinor).toBe(700_000);
    expect(split.platformTotalMinor).toBe(100_000);
    expect(split.buyerTotalMinor).toBe(800_000);
  });

  it('does not ask the buyer to pay again when the job is priced below the fee', () => {
    const split = computeInspectionSplit({
      feeMinor: FEE,
      platformSharePct: 20,
      platformShareMinMinor: 0,
      jobMinor: 400_000,
      commissionPct: 10,
      creditPolicy: 'full_fee',
      creditApplies: true,
    });
    expect(split.buyerJobMinor).toBe(0);
    expect(split.creditMinor).toBe(400_000);
    expect(split.vendorTotalMinor).toBe(400_000);
  });

  it('keeps the visit split when there is no job', () => {
    const split = computeInspectionSplit({
      feeMinor: FEE,
      platformSharePct: 20,
      platformShareMinMinor: 0,
      jobMinor: null,
      commissionPct: 10,
      creditPolicy: 'full_fee',
      creditApplies: false,
    });
    expect(split.platformFeeMinor).toBe(100_000);
    expect(split.vendorFeeMinor).toBe(400_000);
    expect(split.buyerJobMinor).toBe(0);
  });
});

describe('plumber inspection journey', () => {
  it('checks in, approves ₦45,000, and the buyer pays ₦40,000', () => {
    let booking = createInspectionBooking({
      id: 'insp_plumber',
      feeMinor: FEE,
      checkInCode: '4821',
    });

    const steps = [
      transitionInspection(booking, { type: 'accept', eventId: 'e1' }),
      null as null,
    ];
    booking = steps[0]!.booking;
    booking = transitionInspection(booking, { type: 'schedule', eventId: 'e2' }).booking;
    booking = transitionInspection(booking, {
      type: 'pay_fee',
      eventId: 'e3',
      at: '2026-12-02T08:00:00.000Z',
    }).booking;
    expect(booking.state).toBe('FEE_PAID');

    const wrong = transitionInspection(booking, { type: 'arrive', eventId: 'e4', code: '0000' });
    expect(wrong.ok).toBe(false);

    booking = transitionInspection(booking, { type: 'arrive', eventId: 'e5', code: '4821' }).booking;
    booking = transitionInspection(booking, {
      type: 'submit_quote',
      eventId: 'e6',
      partsMinor: 2_000_000,
      labourMinor: 2_500_000,
      otherMinor: 0,
      warrantyDays: 7,
      at: '2026-12-02T10:00:00.000Z',
    }).booking;
    expect(booking.quote?.totalMinor).toBe(JOB);

    booking = transitionInspection(booking, {
      type: 'approve_quote',
      eventId: 'e7',
      at: '2026-12-02T11:00:00.000Z',
    }).booking;
    booking = transitionInspection(booking, {
      type: 'pay_job',
      eventId: 'e8',
      at: '2026-12-02T12:00:00.000Z',
    }).booking;

    expect(booking.state).toBe('JOB_PAID');
    expect(booking.split?.buyerJobMinor).toBe(4_000_000);
    expect(booking.split?.platformJobMinor).toBe(350_000);
    expect(booking.split?.vendorJobMinor).toBe(3_650_000);
    expect(booking.split?.vendorTotalMinor).toBe(4_050_000);

    const again = transitionInspection(booking, {
      type: 'pay_job',
      eventId: 'e8',
      at: '2026-12-02T12:00:00.000Z',
    });
    expect(again.ok).toBe(true);
    expect(again.idempotent).toBe(true);
    expect(again.booking).toBe(booking);
  });

  it('keeps each side their visit share when the buyer declines the job', () => {
    const split = computeInspectionSplit({
      feeMinor: FEE,
      platformSharePct: 20,
      platformShareMinMinor: 0,
      jobMinor: null,
      commissionPct: 10,
      creditPolicy: 'full_fee',
      creditApplies: false,
    });
    expect(split.platformFeeMinor).toBe(100_000);
    expect(split.vendorFeeMinor).toBe(400_000);
  });

  it('refunds the buyer from goodwill when the vendor does not show', () => {
    const split = computeInspectionSplit({
      feeMinor: FEE,
      platformSharePct: 20,
      platformShareMinMinor: 0,
      jobMinor: null,
      commissionPct: 10,
      creditPolicy: 'full_fee',
      creditApplies: false,
    });
    const settlement = settleVendorNoShow(split);
    expect(settlement.buyerRefundMinor).toBe(FEE);
    expect(settlement.goodwillMinor).toBe(FEE);
    expect(settlement.vendorKeepsMinor).toBe(0);
    expect(settlement.vendorPenaltyMinor).toBe(400_000);
  });

  it('lets the vendor keep the visit share when the buyer does not show', () => {
    const split = computeInspectionSplit({
      feeMinor: FEE,
      platformSharePct: 20,
      platformShareMinMinor: 0,
      jobMinor: null,
      commissionPct: 10,
      creditPolicy: 'full_fee',
      creditApplies: false,
    });
    const settlement = settleBuyerNoShow(split);
    expect(settlement.buyerRefundMinor).toBe(0);
    expect(settlement.vendorKeepsMinor).toBe(400_000);
    expect(settlement.platformKeepsMinor).toBe(100_000);
  });

  it('expires the credit after 14 days and walks the warranty remedies', () => {
    expect(creditStillValid('2026-12-01T00:00:00.000Z', '2026-12-14T00:00:00.000Z', 14)).toBe(true);
    expect(creditStillValid('2026-12-01T00:00:00.000Z', '2026-12-16T00:00:00.000Z', 14)).toBe(false);
    expect(nextWarrantyRemedy(null)).toBe('vendor_return');
    expect(nextWarrantyRemedy('vendor_return')).toBe('another_vendor');
    expect(nextWarrantyRemedy('another_vendor')).toBe('goodwill_credit');
    expect(nextWarrantyRemedy('goodwill_credit')).toBeNull();
  });
});
