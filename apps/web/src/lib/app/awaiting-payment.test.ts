import { describe, expect, it } from 'vitest';
import { awaitingPayment, chosenQuoteId } from './awaiting-payment';

const quote = (id: string, priceMinor: number) => ({ id, priceMinor }) as never;

describe('awaitingPayment', () => {
  it('reads Awaiting payment for a chosen job quote that is unpaid', () => {
    expect(awaitingPayment({ status: 'booked', booking: { status: 'awaiting_payment' } as never, inspectionBooking: null })).toBe(true);
  });
  it('is not awaiting once the booking is paid', () => {
    expect(awaitingPayment({ status: 'booked', booking: { status: 'paid' } as never, inspectionBooking: null })).toBe(false);
  });
  it('is awaiting for an inspection until the fee is paid, even though the booking row says awaiting_payment later too', () => {
    const unpaid = { id: 'i', state: 'ACCEPTED', feeMinor: 1, feePaidAt: null } as never;
    const paid = { id: 'i', state: 'FEE_PAID', feeMinor: 1, feePaidAt: '2026-12-18T10:00:00Z' } as never;
    expect(awaitingPayment({ status: 'booked', booking: { status: 'awaiting_payment' } as never, inspectionBooking: unpaid })).toBe(true);
    expect(awaitingPayment({ status: 'booked', booking: { status: 'awaiting_payment' } as never, inspectionBooking: paid })).toBe(false);
  });
  it('is never awaiting for a request that is not booked', () => {
    expect(awaitingPayment({ status: 'quotes_ready', booking: null, inspectionBooking: null })).toBe(false);
  });
});

describe('chosenQuoteId', () => {
  it('finds the inspection booking quote, else the quote at the booking price, else the only quote', () => {
    const quotes = [quote('a', 100), quote('b', 200)];
    expect(chosenQuoteId({ quotes, booking: null, inspectionBooking: { quoteId: 'b' } as never })).toBe('b');
    expect(chosenQuoteId({ quotes, booking: { totalMinor: 100 } as never, inspectionBooking: null })).toBe('a');
    expect(chosenQuoteId({ quotes: [quote('only', 5)], booking: null, inspectionBooking: null })).toBe('only');
    expect(chosenQuoteId({ quotes, booking: null, inspectionBooking: null })).toBeNull();
  });
});
