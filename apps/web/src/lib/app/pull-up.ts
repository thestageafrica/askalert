/** Where the pull-up leads: the invoice page for that payment. The only way a payment reaches /checkout/ from a button. */
export function checkoutHref(paymentId: string): string {
  return `/checkout/?id=${encodeURIComponent(paymentId)}`;
}
