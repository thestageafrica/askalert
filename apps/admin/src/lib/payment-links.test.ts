import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as l from './payment-links';

const full = { paymentId: 'p1', bookingId: 'b1', buyerId: 'u1', vendorId: 'v1', conversationId: 'c1', hasPayout: true, isVisit: true };

describe('payment links', () => {
  it('builds each address as a query-string page', () => {
    expect(l.paymentHref('p1')).toBe('/payments/detail/?id=p1');
    expect(l.requestHref('r1')).toBe('/requests/detail/?id=r1');
    expect(l.bookingHref('b1')).toBe('/bookings/detail/?id=b1');
    expect(l.userHref('u1')).toBe('/users/detail/?id=u1');
    expect(l.vendorHref('v1')).toBe('/vendors/detail/?id=v1');
    expect(l.chatHref('c1')).toBe('/chat-viewer/?conversation=c1');
    expect(l.feesHref('p1')).toBe('/reports/fees/?payment=p1');
    expect(l.auditHref('p1')).toBe('/audit/?record=p1');
    expect(l.payoutHref('o1')).toBe('/payouts/#payout-o1');
    expect(l.reconciliationHref('p1')).toBe('/payouts/?payment=p1#reconciliation');
    expect(l.REFUNDS_HREF).toBe('/payments/#refunds');
    expect(l.paymentHref('a&b')).toBe('/payments/detail/?id=a%26b');
  });

  it('gives no link for a record that does not exist', () => {
    for (const build of [l.requestHref, l.bookingHref, l.userHref, l.vendorHref, l.chatHref]) {
      expect(build(null)).toBeNull();
      expect(build(undefined)).toBeNull();
    }
  });

  it('lists every place to check a full payment', () => {
    expect(l.verifyLinks(full).map((x) => x.label)).toHaveLength(9);
  });

  it('is linked from the Requests list and the request page', () => {
    const read = (name: string) => readFileSync(new URL(`../components/${name}`, import.meta.url), 'utf8');
    expect(read('requests/request-queue.tsx')).toContain('<PaymentLink key={p.id} row={p} />');
    expect(read('requests/request-detail-page.tsx')).toContain('<PaymentsList kind="request"');
    expect(read('payments/payment-links.tsx')).toContain('href={paymentHref(row.id)}');
  });

  it('leaves out request, vendor and payout places for a plan purchase', () => {
    const plan = { ...full, bookingId: null, vendorId: null, conversationId: null, hasPayout: false, isVisit: false };
    expect(l.verifyLinks(plan).map((x) => x.label)).toEqual(['Fees report row', 'Buyer in Users', 'Audit log for this payment']);
  });
});
