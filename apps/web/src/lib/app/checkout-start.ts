/**
 * Why the checkout pull-up could not start a payment, in words the buyer can act on.
 * The server answers with a short code (a database error name). Each known code has its own sentence and,
 * where it helps, a way forward. Only a code nobody has seen shows the "try again" sentence, and then it
 * still offers Continue payment, which is safe: choosing the quote and creating the payment are both
 * idempotent on the server, so a second tap reuses the open payment and never makes a second one.
 */
import { linkProblem } from './link-check';

export type CheckoutFailure = {
  code: string;
  text: string;
  /** What the pull-up offers besides closing. */
  action: 'continue' | 'sign_in' | 'open_request' | 'none';
};

const KNOWN: Array<[RegExp, Omit<CheckoutFailure, 'code'>]> = [
  [/not_signed_in|jwt|401|no_session/i, { text: 'Your session ended. Sign in again to continue.', action: 'sign_in' }],
  [/already_booked/i, { text: 'This request already has a booking. Open it to see where it stands.', action: 'open_request' }],
  [/quote_not_acceptable|offer_not_pending|offer_missing|vendor_excluded/i, { text: 'This quote is no longer available. You can ask for a new one.', action: 'open_request' }],
  [/quote_not_found|not_authorised/i, { text: 'We could not find this quote on your account.', action: 'open_request' }],
  [/payment_not_allowed_now|booking_not_awaiting_payment/i, { text: 'This payment is not due yet. Open your booking to see the next step.', action: 'open_request' }],
  [/plan_not_confirmed|plan_changed|split_invalid|split_off/i, { text: 'The amounts changed. Check them again, then tap Continue payment.', action: 'continue' }],
  [/use_staged_payment/i, { text: 'This booking has its own first payment. Open your booking to pay it.', action: 'open_request' }],
  [/nothing_to_pay|amount_invalid/i, { text: 'There is nothing to pay on this booking.', action: 'open_request' }],
  [/provider_settings_missing|vendor_subaccount_missing|payments_not_configured/i, { text: 'Payments are not available for this vendor yet. Please try again later.', action: 'none' }],
  [/failed to fetch|networkerror|network request failed|load failed|timeout|offline/i, { text: 'No connection. Check your signal, then tap Continue payment.', action: 'continue' }],
];

export function describeCheckoutFailure(message: string | null | undefined): CheckoutFailure {
  const raw = (message ?? '').trim();
  const link = linkProblem(raw);
  if (link) return { ...link, action: link.code === 'link_already_paid' ? 'none' : 'continue' };
  for (const [re, rest] of KNOWN) {
    if (re.test(raw)) return { code: raw.match(/[a-z]+(?:_[a-z]+)+/)?.[0] ?? 'known', ...rest };
  }
  // A code we do not know: name it so support can find it, and offer the safe retry.
  const code = raw.match(/^[a-z]+(?:_[a-z]+)+$/)?.[0] ?? 'unknown';
  return {
    code,
    text: code === 'unknown' ? 'We could not start checkout. Tap Continue payment to try again.' : `We could not start checkout (${code}). Tap Continue payment to try again.`,
    action: 'continue',
  };
}

/** The payment came back without an id: nothing was started, so say so and offer the retry. */
export const NO_PAYMENT_FAILURE: CheckoutFailure = {
  code: 'no_payment',
  text: 'Your choice is saved but the payment did not open. Tap Continue payment.',
  action: 'continue',
};
