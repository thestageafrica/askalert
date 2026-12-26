/** Every address the payment page uses or is reached by. Null when there is nothing to link to. */
const q = (value: string) => encodeURIComponent(value);
const withId = (base: string) => (id: string | null | undefined) => (id ? `${base}${q(id)}` : null);

export const paymentHref = (id: string) => `/payments/detail/?id=${q(id)}`;
export const requestHref = withId('/requests/detail/?id=');
export const bookingHref = withId('/bookings/detail/?id=');
export const userHref = withId('/users/detail/?id=');
export const vendorHref = withId('/vendors/detail/?id=');
export const chatHref = withId('/chat-viewer/?conversation=');
export const feesHref = (paymentId: string) => `/reports/fees/?payment=${q(paymentId)}`;
export const auditHref = (paymentId: string) => `/audit/?record=${q(paymentId)}`;
export const payoutHref = (payoutId: string) => `/payouts/#payout-${q(payoutId)}`;
export const reconciliationHref = (paymentId: string) => `/payouts/?payment=${q(paymentId)}#reconciliation`;
export const REFUNDS_HREF = '/payments/#refunds';

export type VerifyInput = {
  paymentId: string;
  bookingId: string | null;
  buyerId: string | null;
  vendorId: string | null;
  conversationId: string | null;
  hasPayout: boolean;
  isVisit: boolean;
};

/** The screens where staff can check this payment. Ones with nothing to show are left out. */
export function verifyLinks(input: VerifyInput): Array<{ label: string; href: string }> {
  const links: Array<[string, string | null]> = [
    ['Fees report row', feesHref(input.paymentId)],
    ['Payouts', input.hasPayout ? '/payouts/#release-queue' : null],
    ['Reconciliation', input.hasPayout ? reconciliationHref(input.paymentId) : null],
    ['Inspections', input.isVisit ? '/inspections/' : null],
    ['Booking', bookingHref(input.bookingId)],
    ['Buyer in Users', userHref(input.buyerId)],
    ['Vendor', vendorHref(input.vendorId)],
    ['Chat viewer', chatHref(input.conversationId)],
    ['Audit log for this payment', auditHref(input.paymentId)],
  ];
  return links.flatMap(([label, href]) => (href ? [{ label, href }] : []));
}
