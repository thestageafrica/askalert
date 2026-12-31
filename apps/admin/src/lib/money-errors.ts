/**
 * Plain words for why a money action was refused. The server answers with a code; the code is never
 * shown, and neither is any id or amount. An unknown answer gets a short reference that is the same
 * every time the same thing goes wrong.
 */
export type MoneyProblem = { text: string; link?: { href: string; label: string } };

const feesLink = (paymentId?: string | null) => ({
  href: paymentId ? `/reports/fees/?payment=${encodeURIComponent(paymentId)}` : '/reports/fees/',
  label: 'Open the Fees report',
});

const RULES: ReadonlyArray<[RegExp, string, { href: string; label: string }?]> = [
  [/second_approval_required/, 'This payout needs a second approver. A super admin or finance requests the release, and a different one approves it.'],
  [/own_request/, 'You asked for this release, so someone else has to approve it.'],
  [/fresh_code_required/, 'Enter a current authenticator code and approve again.'],
  [/super_admin_required/, 'Only a super admin can do this.'],
  [/permission_denied/, 'Your admin role cannot do this. Ask an operations or super admin.'],
  [/payout_not_eligible|not_eligible/, 'The booking is not finished, so this payout cannot be released yet.'],
  [/refund_not_finished/, 'A refund on this payment has not reached the buyer yet. Send the refund first, then release what is left.'],
  [/booking_paid_twice/, 'This booking was paid twice, so its payouts wait until that is cleared.', { href: '/payments/#late-payments', label: 'Open late payments' }],
  [/reference_required/, 'Enter the Flutterwave refund number (3 to 80 characters). Never an account number.'],
  [/vendor_suspended/, 'This vendor is suspended, so the part waits. Decide the suspension first.'],
  [/part_not_open/, 'This part is already released, paid or cancelled. Refresh the page.'],
  [/staff_release_off/, 'Staff cannot make a part due early. A super admin can allow it under Usage costs and limits.'],
  [/payout_frozen/, 'A dispute or reported problem is open on this booking.'],
  [/payouts_paused/, 'Payouts to this vendor are paused because their bank account changed recently.'],
  [/bank_missing/, 'The vendor has no payout bank account. Ask them to add one.'],
  [/bank_unverified/, 'The vendor’s bank account is not verified yet. Ask them to confirm it again.'],
  [/bank_name_mismatch/, 'The name on the vendor’s bank account does not match. Review it first.', { href: '/payments/', label: 'Open bank reviews' }],
  [/transfer_off/, 'Automatic transfer is off, so AskAlert cannot send this. Pay the vendor by bank transfer, then use Mark paid manually.', { href: '/provider-settings/', label: 'Open payment settings' }],
  [/transfer_already_sent/, 'A transfer was already sent, or may have been. Use Check status instead.'],
  [/payout_already_paid/, 'This payout is already paid.'],
  [/payout_sent_with_another/, 'This amount is being paid inside a later payout.'],
  [/payout_not_releasable|payout_not_processing|payout_not_retryable/, 'This payout is already being paid or paid. Refresh the list.'],
  [/transfer_unconfirmed/, 'A transfer for this payout may already have gone. Send it again by bank transfer (the same reference cannot pay twice) or wait for Flutterwave’s answer before paying by hand.'],
  [/automatic_unavailable/, 'Automatic payment cannot be chosen yet: a condition under Payments, Provider settings is missing.'],
  [/not_split/, 'This payout is paid by AskAlert. Record the statement amount as money in, and pay the vendor from the release queue.'],
  [/split_payout/, 'Flutterwave pays this one by split, so it is not paid by hand.'],
  [/fee_reason_required/, 'Write why the fee is being changed (at least 5 characters).'],
  [/dollar_refund_by_hand/, 'This payment was charged in dollars. Refund it in the Flutterwave dashboard in dollars, then mark the refund as sent.'],
  [/nothing_to_check/, 'There is no sent transfer to check.'],
  [/bad_bank_reference/, 'Enter the bank’s transfer reference (3 to 60 characters). Never an account number.'],
  [/reason_required/, 'Write the reason first (at least 5 characters).'],
  [/invalid_amount|out_of_bounds/, 'Enter an amount inside the allowed range.'],
  [/invalid input syntax for type uuid/, 'That is not a valid payment ID.'],
  [/payout_not_found|payment_not_found|payment_fee_events_payment_id_fkey|refunds_payment_id_fkey/, 'That record was not found. Refresh and check it.'],
];

export function referenceCode(message: string): string {
  let h = 2166136261;
  for (let i = 0; i < message.length; i += 1) h = Math.imul(h ^ message.charCodeAt(i), 16777619);
  return `E-${(h >>> 0).toString(36).toUpperCase().padStart(7, '0')}`;
}

export function moneyProblem(message: string, context: { paymentId?: string | null } = {}): MoneyProblem {
  if (/awaiting_settlement/.test(message)) {
    return { text: 'The money for this payment is not marked settled yet.', link: feesLink(context.paymentId) };
  }
  for (const [pattern, text, link] of RULES) {
    if (pattern.test(message)) return link ? { text, link } : { text };
  }
  return { text: `That did not work. Reference: ${referenceCode(message)}` };
}
