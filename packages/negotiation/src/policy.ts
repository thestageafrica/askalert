import type { CounterProposal, NegotiationSettings, NegotiationState, PolicyVerdict } from './types';

const CONTACT_OR_CEILING =
  /(\+?\d[\d\s-]{7,}\d)|(@[a-z0-9.-]+\.[a-z]{2,})|(budget|ceiling|walk[\s-]?away|max(?:imum)?\s*(?:price|budget))/i;

/** Sensible floor: never counter below 40% of the last vendor quote (or ₦5,000). */
export function sensibleFloorMinor(lastVendorAmountMinor: number | null): number {
  if (lastVendorAmountMinor == null || lastVendorAmountMinor <= 0) {
    return 5_000_00;
  }
  return Math.max(5_000_00, Math.round(lastVendorAmountMinor * 0.4));
}

/**
 * Step a counter from the vendor's quote toward the target. The ceiling never sets or moves a figure: a counter that
 * would come within the margin of it is not made, and the caller asks the buyer instead. Returns null then.
 */
export function stepCounterAmount(input: {
  lastVendorAmountMinor: number;
  targetMinor: number | null;
  ceilingMinor: number | null;
  round: number;
}): number | null {
  const { lastVendorAmountMinor, targetMinor, ceilingMinor, round } = input;
  const goal = targetMinor ?? Math.round(lastVendorAmountMinor * 0.9);
  const pull = Math.min(0.35 + round * 0.1, 0.7);
  const next = Math.max(
    Math.round(lastVendorAmountMinor - (lastVendorAmountMinor - goal) * pull),
    sensibleFloorMinor(lastVendorAmountMinor),
  );
  return counterClearOfCeiling(next, ceilingMinor) ? next : null;
}

/** Far enough under the ceiling not to reveal it. The twin of public.counter_clear_of_ceiling. */
export function counterClearOfCeiling(amountMinor: number, ceilingMinor: number | null): boolean {
  return ceilingMinor == null || ceilingMinor - amountMinor >= Math.max(100_000, Math.round(ceilingMinor * 0.02));
}

export function validateCounterProposal(input: {
  proposal: CounterProposal;
  settings: NegotiationSettings;
  state: NegotiationState;
  lastVendorAmountMinor: number | null;
  inspectionFeeNegotiable?: boolean;
  regulatedService?: boolean;
}): PolicyVerdict {
  const {
    proposal,
    settings,
    state,
    lastVendorAmountMinor,
    inspectionFeeNegotiable = false,
    regulatedService = false,
  } = input;

  if (['AGREED', 'WITHDRAWN', 'EXPIRED'].includes(state)) {
    return { ok: false, code: 'closed', reason: 'This negotiation is already closed.' };
  }
  if (state === 'STALLED') {
    return { ok: false, code: 'stalled', reason: 'Negotiation stalled. Buyer must reopen.' };
  }
  if (!Number.isInteger(proposal.amountMinor) || proposal.amountMinor <= 0) {
    return { ok: false, code: 'bad_amount', reason: 'Counter amount must be a positive integer in kobo.' };
  }
  if (settings.ceilingMinor != null && proposal.amountMinor > settings.ceilingMinor) {
    return {
      ok: false,
      code: 'above_ceiling',
      reason: 'Counter is above the buyer’s private walk-away limit.',
    };
  }
  const floor = sensibleFloorMinor(lastVendorAmountMinor);
  if (proposal.amountMinor < floor) {
    return { ok: false, code: 'below_floor', reason: 'Counter is unrealistically low for this quote.' };
  }
  if (proposal.round > settings.maxRounds) {
    return { ok: false, code: 'round_limit', reason: 'Round limit reached for this vendor.' };
  }
  if (
    proposal.inspectionFeeMinor != null &&
    proposal.inspectionFeeMinor > 0 &&
    !inspectionFeeNegotiable
  ) {
    return {
      ok: false,
      code: 'inspection_not_negotiable',
      reason: 'Inspection fees are not negotiable for this category.',
    };
  }
  if (regulatedService && proposal.round > 1) {
    return {
      ok: false,
      code: 'regulated',
      reason: 'Regulated services do not allow multi-round price negotiation.',
    };
  }
  if (CONTACT_OR_CEILING.test(proposal.message)) {
    return {
      ok: false,
      code: 'leak',
      reason: 'Message looks like it leaks contact details or a private budget.',
    };
  }

  // Never allow wording that teaches the vendor the target or ceiling.
  let scrubbed = proposal.message.trim();
  if (!settings.vendorsMayLearnTarget && settings.targetMinor != null) {
    const targetNaira = Math.round(settings.targetMinor / 100).toLocaleString('en-NG');
    scrubbed = scrubbed.replace(new RegExp(targetNaira.replace(/,/g, '[,]?'), 'g'), '[amount]');
  }
  if (settings.ceilingMinor != null) {
    const ceilingNaira = Math.round(settings.ceilingMinor / 100).toLocaleString('en-NG');
    scrubbed = scrubbed.replace(new RegExp(ceilingNaira.replace(/,/g, '[,]?'), 'g'), '[amount]');
  }

  return { ok: true, scrubbedMessage: scrubbed };
}

