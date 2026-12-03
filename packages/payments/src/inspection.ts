/**
 * Inspection fee and job payment splits, in kobo.
 * The inspection fee is a direct payment. The platform keeps its share of that fee.
 * If the buyer hires the same vendor inside the credit window, that fee counts toward the job.
 */

export const INSPECTION_CREDIT_COPY =
  'Your inspection fee is credited toward the job if you hire this vendor on AskAlert within 14 days.';

export const INSPECTION_STATES = [
  'INSPECTION_REQUESTED',
  'ACCEPTED',
  'SCHEDULED',
  'FEE_PAID',
  'ARRIVED',
  'QUOTE_SUBMITTED',
  'QUOTE_APPROVED',
  'JOB_PAID',
  'IN_PROGRESS',
  'COMPLETED',
  'WARRANTY',
  'CLOSED',
  'DECLINED',
  'EXPIRED',
  'VENDOR_NO_SHOW',
  'BUYER_NO_SHOW',
  'CANCELLED',
] as const;

export type InspectionState = (typeof INSPECTION_STATES)[number];

export type CreditPolicy = 'full_fee' | 'none';

export type WarrantyRemedy = 'vendor_return' | 'another_vendor' | 'goodwill_credit';

export type InspectionSplitInput = {
  feeMinor: number;
  platformSharePct: number;
  platformShareMinMinor: number;
  /** Null when the visit does not become a job. */
  jobMinor: number | null;
  commissionPct: number;
  creditPolicy: CreditPolicy;
  /** False when the credit window has passed or the buyer hires a different vendor. */
  creditApplies: boolean;
};

export type InspectionSplit = {
  currency: 'NGN';
  feeMinor: number;
  platformFeeMinor: number;
  vendorFeeMinor: number;
  creditMinor: number;
  buyerJobMinor: number;
  platformJobMinor: number;
  vendorJobMinor: number;
  buyerTotalMinor: number;
  platformTotalMinor: number;
  vendorTotalMinor: number;
};

function kobo(value: number, label: string): number {
  if (!Number.isInteger(value)) {
    throw new Error(`${label} must be whole kobo.`);
  }
  return value;
}

export function computeInspectionSplit(input: InspectionSplitInput): InspectionSplit {
  const feeMinor = kobo(input.feeMinor, 'feeMinor');
  const platformShareMinMinor = kobo(input.platformShareMinMinor, 'platformShareMinMinor');
  if (feeMinor < 0 || platformShareMinMinor < 0) {
    throw new Error('Amounts cannot be negative.');
  }
  if (input.platformSharePct < 0 || input.platformSharePct > 100) {
    throw new Error('platformSharePct must be between 0 and 100.');
  }
  if (input.commissionPct < 0 || input.commissionPct > 100) {
    throw new Error('commissionPct must be between 0 and 100.');
  }

  const rawShare = Math.round((feeMinor * input.platformSharePct) / 100);
  const platformFeeMinor = Math.min(feeMinor, Math.max(platformShareMinMinor, rawShare));
  const vendorFeeMinor = feeMinor - platformFeeMinor;

  if (input.jobMinor == null) {
    return {
      currency: 'NGN',
      feeMinor,
      platformFeeMinor,
      vendorFeeMinor,
      creditMinor: 0,
      buyerJobMinor: 0,
      platformJobMinor: 0,
      vendorJobMinor: 0,
      buyerTotalMinor: feeMinor,
      platformTotalMinor: platformFeeMinor,
      vendorTotalMinor: vendorFeeMinor,
    };
  }

  const jobMinor = kobo(input.jobMinor, 'jobMinor');
  if (jobMinor < 0) {
    throw new Error('jobMinor cannot be negative.');
  }

  const creditMinor =
    input.creditApplies && input.creditPolicy === 'full_fee' ? Math.min(feeMinor, jobMinor) : 0;
  const buyerJobMinor = jobMinor - creditMinor;
  const commissionMinor = Math.round((jobMinor * input.commissionPct) / 100);
  const platformJobRaw = input.creditApplies
    ? Math.max(0, commissionMinor - platformFeeMinor)
    : commissionMinor;
  const platformJobMinor = Math.min(buyerJobMinor, platformJobRaw);
  const vendorJobMinor = buyerJobMinor - platformJobMinor;

  return {
    currency: 'NGN',
    feeMinor,
    platformFeeMinor,
    vendorFeeMinor,
    creditMinor,
    buyerJobMinor,
    platformJobMinor,
    vendorJobMinor,
    buyerTotalMinor: feeMinor + buyerJobMinor,
    platformTotalMinor: platformFeeMinor + platformJobMinor,
    vendorTotalMinor: vendorFeeMinor + vendorJobMinor,
  };
}

export function creditStillValid(feePaidAtIso: string, decidedAtIso: string, validDays: number): boolean {
  const paid = Date.parse(feePaidAtIso);
  const decided = Date.parse(decidedAtIso);
  if (!Number.isFinite(paid) || !Number.isFinite(decided) || validDays < 0) {
    return false;
  }
  const windowMs = validDays * 24 * 60 * 60 * 1000;
  return decided >= paid && decided <= paid + windowMs;
}

export function quoteHasExpired(submittedAtIso: string, nowIso: string, validityHours: number): boolean {
  const submitted = Date.parse(submittedAtIso);
  const now = Date.parse(nowIso);
  if (!Number.isFinite(submitted) || !Number.isFinite(now)) {
    return true;
  }
  return now > submitted + validityHours * 60 * 60 * 1000;
}

export type NoShowSettlement = {
  buyerRefundMinor: number;
  goodwillMinor: number;
  vendorKeepsMinor: number;
  platformKeepsMinor: number;
  vendorPenaltyMinor: number;
};

export function settleVendorNoShow(split: Pick<InspectionSplit, 'feeMinor' | 'platformFeeMinor' | 'vendorFeeMinor'>): NoShowSettlement {
  return {
    buyerRefundMinor: split.feeMinor,
    goodwillMinor: split.feeMinor,
    vendorKeepsMinor: 0,
    platformKeepsMinor: 0,
    vendorPenaltyMinor: split.vendorFeeMinor,
  };
}

export function settleBuyerNoShow(split: Pick<InspectionSplit, 'feeMinor' | 'platformFeeMinor' | 'vendorFeeMinor'>): NoShowSettlement {
  return {
    buyerRefundMinor: 0,
    goodwillMinor: 0,
    vendorKeepsMinor: split.vendorFeeMinor,
    platformKeepsMinor: split.platformFeeMinor,
    vendorPenaltyMinor: 0,
  };
}

export function nextWarrantyRemedy(current: WarrantyRemedy | null): WarrantyRemedy | null {
  if (current == null) {
    return 'vendor_return';
  }
  if (current === 'vendor_return') {
    return 'another_vendor';
  }
  if (current === 'another_vendor') {
    return 'goodwill_credit';
  }
  return null;
}

export type InspectionQuote = {
  partsMinor: number;
  labourMinor: number;
  otherMinor: number;
  totalMinor: number;
  warrantyDays: number;
  submittedAt: string;
};

export type InspectionBooking = {
  id: string;
  state: InspectionState;
  feeMinor: number;
  platformSharePct: number;
  platformShareMinMinor: number;
  commissionPct: number;
  creditPolicy: CreditPolicy;
  creditValidDays: number;
  quoteValidityHours: number;
  feePaidAt: string | null;
  checkInCode: string;
  quote: InspectionQuote | null;
  split: InspectionSplit | null;
  warrantyRemedy: WarrantyRemedy | null;
  appliedEventIds: string[];
};

export type InspectionEvent =
  | { type: 'accept'; eventId: string }
  | { type: 'schedule'; eventId: string }
  | { type: 'pay_fee'; eventId: string; at: string }
  | { type: 'arrive'; eventId: string; code: string }
  | { type: 'submit_quote'; eventId: string; partsMinor: number; labourMinor: number; otherMinor: number; warrantyDays: number; at: string }
  | { type: 'approve_quote'; eventId: string; at: string }
  | { type: 'pay_job'; eventId: string; at: string }
  | { type: 'start'; eventId: string }
  | { type: 'complete'; eventId: string }
  | { type: 'close'; eventId: string }
  | { type: 'decline'; eventId: string }
  | { type: 'expire'; eventId: string }
  | { type: 'vendor_no_show'; eventId: string }
  | { type: 'buyer_no_show'; eventId: string }
  | { type: 'cancel'; eventId: string }
  | { type: 'fault_returned'; eventId: string };

export type TransitionResult =
  | { ok: true; booking: InspectionBooking; idempotent: boolean }
  | { ok: false; error: string; booking: InspectionBooking };

const FORWARD: Partial<Record<InspectionEvent['type'], { from: InspectionState[]; to: InspectionState }>> = {
  accept: { from: ['INSPECTION_REQUESTED'], to: 'ACCEPTED' },
  schedule: { from: ['ACCEPTED'], to: 'SCHEDULED' },
  pay_fee: { from: ['SCHEDULED'], to: 'FEE_PAID' },
  arrive: { from: ['FEE_PAID'], to: 'ARRIVED' },
  submit_quote: { from: ['ARRIVED'], to: 'QUOTE_SUBMITTED' },
  approve_quote: { from: ['QUOTE_SUBMITTED'], to: 'QUOTE_APPROVED' },
  pay_job: { from: ['QUOTE_APPROVED'], to: 'JOB_PAID' },
  start: { from: ['JOB_PAID'], to: 'IN_PROGRESS' },
  complete: { from: ['IN_PROGRESS'], to: 'COMPLETED' },
  close: { from: ['QUOTE_SUBMITTED', 'WARRANTY', 'COMPLETED'], to: 'CLOSED' },
  decline: { from: ['INSPECTION_REQUESTED', 'ACCEPTED'], to: 'DECLINED' },
  expire: { from: ['INSPECTION_REQUESTED', 'QUOTE_SUBMITTED'], to: 'EXPIRED' },
  vendor_no_show: { from: ['FEE_PAID', 'SCHEDULED'], to: 'VENDOR_NO_SHOW' },
  buyer_no_show: { from: ['FEE_PAID', 'SCHEDULED'], to: 'BUYER_NO_SHOW' },
  cancel: { from: ['INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED'], to: 'CANCELLED' },
  fault_returned: { from: ['COMPLETED', 'WARRANTY'], to: 'WARRANTY' },
};

export function createInspectionBooking(input: {
  id: string;
  feeMinor: number;
  checkInCode: string;
  platformSharePct?: number;
  platformShareMinMinor?: number;
  commissionPct?: number;
  creditPolicy?: CreditPolicy;
  creditValidDays?: number;
  quoteValidityHours?: number;
}): InspectionBooking {
  if (!/^\d{4}$/.test(input.checkInCode)) {
    throw new Error('Check-in code must be 4 digits.');
  }
  return {
    id: input.id,
    state: 'INSPECTION_REQUESTED',
    feeMinor: input.feeMinor,
    platformSharePct: input.platformSharePct ?? 20,
    platformShareMinMinor: input.platformShareMinMinor ?? 0,
    commissionPct: input.commissionPct ?? 10,
    creditPolicy: input.creditPolicy ?? 'full_fee',
    creditValidDays: input.creditValidDays ?? 14,
    quoteValidityHours: input.quoteValidityHours ?? 48,
    feePaidAt: null,
    checkInCode: input.checkInCode,
    quote: null,
    split: null,
    warrantyRemedy: null,
    appliedEventIds: [],
  };
}

export function transitionInspection(booking: InspectionBooking, event: InspectionEvent): TransitionResult {
  if (booking.appliedEventIds.includes(event.eventId)) {
    return { ok: true, booking, idempotent: true };
  }

  const rule = FORWARD[event.type];
  if (!rule || !rule.from.includes(booking.state)) {
    return { ok: false, error: `Cannot ${event.type} from ${booking.state}.`, booking };
  }

  if (event.type === 'arrive' && event.code !== booking.checkInCode) {
    return { ok: false, error: 'That code does not match.', booking };
  }

  if (event.type === 'submit_quote') {
    const parts = [event.partsMinor, event.labourMinor, event.otherMinor];
    if (parts.some((amount) => !Number.isInteger(amount) || amount < 0)) {
      return { ok: false, error: 'Quote lines must be whole kobo and cannot be negative.', booking };
    }
  }

  if (event.type === 'expire' && booking.state === 'QUOTE_SUBMITTED') {
    if (!booking.quote || !quoteHasExpired(booking.quote.submittedAt, new Date().toISOString(), booking.quoteValidityHours)) {
      return { ok: false, error: 'This quote is still valid.', booking };
    }
  }

  const next: InspectionBooking = {
    ...booking,
    state: rule.to,
    appliedEventIds: [...booking.appliedEventIds, event.eventId],
  };

  if (event.type === 'pay_fee') {
    next.feePaidAt = event.at;
    next.split = computeInspectionSplit({
      feeMinor: booking.feeMinor,
      platformSharePct: booking.platformSharePct,
      platformShareMinMinor: booking.platformShareMinMinor,
      jobMinor: null,
      commissionPct: booking.commissionPct,
      creditPolicy: booking.creditPolicy,
      creditApplies: false,
    });
  }

  if (event.type === 'submit_quote') {
    next.quote = {
      partsMinor: event.partsMinor,
      labourMinor: event.labourMinor,
      otherMinor: event.otherMinor,
      totalMinor: event.partsMinor + event.labourMinor + event.otherMinor,
      warrantyDays: event.warrantyDays,
      submittedAt: event.at,
    };
  }

  if (event.type === 'pay_job' && booking.quote && booking.feePaidAt) {
    const creditApplies = creditStillValid(booking.feePaidAt, event.at, booking.creditValidDays);
    next.split = computeInspectionSplit({
      feeMinor: booking.feeMinor,
      platformSharePct: booking.platformSharePct,
      platformShareMinMinor: booking.platformShareMinMinor,
      jobMinor: booking.quote.totalMinor,
      commissionPct: booking.commissionPct,
      creditPolicy: booking.creditPolicy,
      creditApplies,
    });
  }

  if (event.type === 'fault_returned') {
    next.warrantyRemedy = nextWarrantyRemedy(booking.warrantyRemedy);
  }

  if (event.type === 'vendor_no_show' && booking.split) {
    const settlement = settleVendorNoShow(booking.split);
    next.split = {
      ...booking.split,
      vendorFeeMinor: settlement.vendorKeepsMinor,
      platformFeeMinor: settlement.platformKeepsMinor,
      vendorTotalMinor: settlement.vendorKeepsMinor,
      platformTotalMinor: settlement.platformKeepsMinor,
    };
  }

  return { ok: true, booking: next, idempotent: false };
}
