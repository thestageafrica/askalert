import { z } from 'zod';

const kobo0 = z.number().int().default(0);
const moment = z.string().nullable().optional();

export const DISPUTE_OUTCOMES = ['refund_full', 'refund_partial', 'split', 'release_to_vendor', 'redo', 'close'] as const;
export type DisputeDecision = (typeof DISPUTE_OUTCOMES)[number];

export const disputeRowSchema = z.object({
  id: z.string(),
  booking_id: z.string(),
  status: z.string(),
  opened_by_role: z.string().nullable().optional(),
  stage_before: z.string().nullable().optional(),
  stage: z.string().nullable().optional(),
  summary: z.string(),
  created_at: z.string(),
  decision: z.string().nullable().optional(),
  decision_amount_minor: z.number().int().nullable().optional(),
  decision_note: z.string().nullable().optional(),
  decided_at: moment,
  redo_at: moment,
  paid_minor: z.number().int(),
  refunded_minor: z.number().int(),
  refund_waiting_minor: kobo0,
  left_minor: kobo0,
  payout_waiting_minor: kobo0,
  payout_sent_minor: kobo0,
  processing_fee_minor: z.number().int().optional(),
  processing_fee_back_minor: z.number().int().optional(),
  frozen_payout_minor: z.number().int(),
  respond_by: moment,
  responded_at: moment,
  first_reply_by: moment,
  first_reply_at: moment,
  evidence_until: moment,
  escalate_by: moment,
  escalated_at: moment,
  reopened_count: z.number().int().default(0),
  /** This person made the decision that was appealed, so someone else decides now. */
  not_mine: z.boolean().default(false),
  proposal: z
    .object({
      id: z.string(),
      outcome: z.enum(DISPUTE_OUTCOMES),
      amount_minor: z.number().int().nullable(),
      moved_minor: z.number().int(),
      reason: z.string(),
      proposed_at: z.string(),
      mine: z.boolean(),
    })
    .nullable()
    .optional(),
  history: z.array(z.object({ action: z.string(), at: z.string(), decision: z.string().nullable() })).nullable().optional(),
});
export type DisputeRow = z.infer<typeof disputeRowSchema>;

export const disputeListSchema = z.array(disputeRowSchema);
export const stuckListSchema = z.array(z.object({ booking_id: z.string(), code: z.string().nullable(), since: z.string() }));

export const DECISION_LABELS: Record<DisputeDecision, string> = {
  refund_full: 'Refund in full',
  refund_partial: 'Refund part',
  split: 'Split and end the job',
  release_to_vendor: 'Pay the vendor',
  redo: 'Redo the work',
  close: 'Close, no change',
};

export const needsAmount = (d: DisputeDecision): boolean => d === 'refund_partial' || d === 'split';

/** What the decision will do, in plain words, shown before the admin confirms. */
export function decisionExplainer(decision: DisputeDecision, row: Pick<DisputeRow, 'left_minor' | 'payout_waiting_minor' | 'processing_fee_minor' | 'processing_fee_back_minor'>): string {
  const fee = row.processing_fee_minor ?? 0;
  const back = row.processing_fee_back_minor ?? 0;
  // By the rule saved on each payment: a part refund returns the same share of the fee.
  const feeLine = fee === 0 ? '' : back === 0 ? ` The ${kobo(fee)} processing fee is not included.` : ` The processing fee goes back in the same share (${kobo(back)} on a full refund).`;
  switch (decision) {
    case 'refund_full':
      return `The buyer gets back everything still unrefunded (${kobo(row.left_minor)}). The vendor is not paid. The booking and the request are cancelled.${feeLine}`;
    case 'refund_partial':
      return `The buyer gets the amount you enter.${feeLine} The vendor is paid the rest after the refund has reached the buyer. The job carries on, or is completed if the work was done.`;
    case 'split':
      return `The job ends here. The buyer gets the amount you enter.${feeLine} The vendor is paid the rest after the refund has reached the buyer.`;
    case 'release_to_vendor':
      return `Nothing is refunded. The booking and the request are completed, and the vendor payout (${kobo(row.payout_waiting_minor)}) can be released.`;
    case 'redo':
      return 'The booking goes back to In progress with the new date. The vendor is paid after the work is done again and confirmed.';
    case 'close':
      return 'The booking goes back to how it was before the case. No money moves.';
  }
}

function kobo(minor: number): string {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(minor / 100);
}

/** The values the form sends. Returns an error text when something is missing. */
export function buildDecisionArgs(
  claimId: string,
  decision: DisputeDecision,
  amountNaira: string,
  reason: string,
  row: Pick<DisputeRow, 'left_minor'>,
  redoLocal = '',
): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
  if (reason.trim().length < 10) return { ok: false, error: 'Write the reason for the decision (at least 10 characters).' };
  let amount: number | null = null;
  if (needsAmount(decision)) {
    amount = nairaToKobo(amountNaira);
    if (amount === null) return { ok: false, error: 'Enter the amount to refund in naira.' };
    if (amount > row.left_minor) return { ok: false, error: 'That is more than is left to refund.' };
    if (decision === 'split' && amount === row.left_minor) return { ok: false, error: 'A split leaves something for the vendor. To give it all back, choose "Refund in full".' };
  }
  let redo: string | null = null;
  if (decision === 'redo') {
    // Nigeria is one hour ahead of UTC all year.
    const at = redoLocal ? new Date(`${redoLocal}:00+01:00`) : null;
    if (!at || Number.isNaN(at.getTime())) return { ok: false, error: 'Choose the new date and time.' };
    redo = at.toISOString();
  }
  return { ok: true, args: { p_claim_id: claimId, p_outcome: decision, p_amount_minor: amount, p_redo_at: redo, p_reason: reason.trim() } };
}

export type Clock = { label: string; at: string; late: boolean };

/** The time limits still running on an open case, soonest first. */
export function disputeClocks(row: DisputeRow, now: number = Date.now()): Clock[] {
  const clocks: Clock[] = [];
  const add = (label: string, at: string | null | undefined) => at && clocks.push({ label, at, late: Date.parse(at) <= now });
  if (!row.first_reply_at) add('First staff reply', row.first_reply_by);
  if (!row.responded_at) add(`Answer from the ${row.opened_by_role === 'vendor' ? 'buyer' : 'vendor'}`, row.respond_by);
  add('Notes and photos until', row.evidence_until);
  add('Goes to a super admin', row.escalate_by);
  return clocks.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

const HISTORY: Record<string, string> = {
  booking_dispute_decided: 'Decided',
  booking_dispute_proposed: 'Sent to a second person',
  booking_dispute_approved: 'Approved by a second person',
  booking_dispute_refused: 'Refused by a second person',
  booking_dispute_reopened: 'Opened again',
  booking_dispute_opened_by_staff: 'Opened by staff',
};
export function historyLine(h: { action: string; decision: string | null }): string {
  const label = h.decision ? DECISION_LABELS[h.decision as DisputeDecision] : undefined;
  return `${HISTORY[h.action] ?? 'Changed'}${label ? `: ${h.action === 'booking_dispute_reopened' ? 'was ' : ''}${label}` : ''}`;
}

/** A plain sentence for each reason the database can refuse a decision. */
export function disputeErrorText(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('different_reviewer')) return 'You made the first decision, so another person has to look at this now.';
  if (m.includes('own_request')) return 'You sent this decision, so another person has to approve it.';
  if (m.includes('fresh_code_required')) return 'Enter a current authenticator code and approve again.';
  if (m.includes('permission_denied') || m.includes('not_authorised')) return 'Your role cannot do this.';
  if (m.includes('already_decided')) return 'Someone has already decided this case. Reload to see the decision.';
  if (m.includes('waiting_for_second_person')) return 'A decision is already waiting for a second person.';
  if (m.includes('booking_not_disputed')) return 'The booking is no longer paused on this issue. Reload the case.';
  if (m.includes('other_case_open')) return 'Another case is open on this booking. Decide that one first.';
  if (m.includes('not_a_booking_dispute') || m.includes('no_payment')) return 'This case has no booking, so no money can move. Close it with a note.';
  if (m.includes('use_booking_issues')) return 'This case is tied to a live booking. Use the booking decision instead.';
  if (m.includes('nothing_to_refund')) return 'There is nothing left to refund on this booking. Choose another outcome.';
  if (m.includes('nothing_to_release')) return 'There is nothing left to pay the vendor. Choose another outcome.';
  if (m.includes('nothing_paid')) return 'Everything was refunded, so there is no work to redo.';
  if (m.includes('split_needs_both')) return 'A split leaves something for the vendor. To give it all back, choose "Refund in full".';
  if (m.includes('refund_exceeds_payment')) return 'That is more than is left to refund.';
  if (m.includes('date_required')) return 'Choose the new date and time.';
  if (m.includes('date_out_of_range')) return 'Choose a later date, inside the longest time allowed for a redo.';
  if (m.includes('amount_required')) return 'Enter the amount to refund.';
  if (m.includes('reason_required')) return 'Write a reason of at least 10 characters.';
  if (m.includes('claim_not_found')) return 'This case could not be found. Reload the page.';
  if (m.includes('refund')) return 'The refund could not be started, so nothing was changed. Try again; if it keeps failing, check the payment in Payments.';
  const code = /^[a-z_]{3,40}$/.exec(message.trim());
  return code ? `Could not save the decision (${code[0]}).` : 'Could not save the decision. Try again.';
}

/** Ways to close a case that has no booking, so no money. */
export const CLAIM_OUTCOMES = [
  { value: 'no_action', label: 'No action needed', help: 'Closes the case. Nothing changes for either side.' },
  { value: 'reputation_action', label: 'Action on the vendor', help: 'Closes the case and records action against the vendor profile.' },
  { value: 'closed_other', label: 'Close: other', help: 'Closes the case for a reason written in the note.' },
] as const;

/** Naira text to kobo, or null if it is not a positive amount. */
export function nairaToKobo(text: string): number | null {
  const n = Math.round(Number(text) * 100);
  return Number.isFinite(n) && n > 0 ? n : null;
}
