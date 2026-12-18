import type { NotificationChannel, NotificationEventType } from './notification-types';

/**
 * Buyer feedback milestones (Prompt 87).
 * Maps request_events to plain-language updates, channel plans, nudge limits and WA quote cards.
 */

export const BUYER_MILESTONES = [
  'request_received',
  'vendors_contacted',
  'first_quote',
  'quotes_ready',
  'nothing_yet',
  'negotiation_update',
  'shortlist_ready',
  'deal_agreed',
  'booking_confirmed',
  'inspection_scheduled',
  'check_in_code',
  'quote_ready_approve',
  'job_started',
  'job_completed',
  'payment_due',
  'review_request',
  'claim_update',
  'shortlist_reminder',
  'parked',
  'reopened',
] as const;

export type BuyerMilestone = (typeof BUYER_MILESTONES)[number];

/** request_events.kind → milestone (when the fan-out should fire). */
export const EVENT_KIND_TO_MILESTONE: Readonly<Partial<Record<string, BuyerMilestone>>> = {
  created: 'request_received',
  matched: 'vendors_contacted',
  lead_sent: 'vendors_contacted',
  quote_received: 'first_quote',
  shortlist_ready: 'shortlist_ready',
  shortlist_reminder: 'shortlist_reminder',
  parked: 'parked',
  reopened: 'reopened',
  accepted: 'deal_agreed',
  booked: 'booking_confirmed',
  negotiation_update: 'negotiation_update',
  nothing_yet: 'nothing_yet',
  inspection_scheduled: 'inspection_scheduled',
  check_in_code: 'check_in_code',
  quote_ready_approve: 'quote_ready_approve',
  job_started: 'job_started',
  job_completed: 'job_completed',
  payment_due: 'payment_due',
  review_request: 'review_request',
  claim_update: 'claim_update',
  state_changed: undefined,
};

export type MilestoneCopy = {
  title: string;
  body: string;
  timelineLabel: string;
  notificationType: NotificationEventType;
  /** Preferred channels before quiet-hours / entitlement trimming. */
  preferredChannels: NotificationChannel[];
};

const COPY: Readonly<Record<BuyerMilestone, MilestoneCopy>> = {
  request_received: {
    title: 'We got your ask',
    body: 'AskAlert is matching verified vendors near you.',
    timelineLabel: 'Request received',
    notificationType: 'reminder',
    preferredChannels: ['in_app', 'whatsapp'],
  },
  vendors_contacted: {
    title: 'Vendors contacted',
    body: 'We asked vendors for quotes. Contact details stay private until you book.',
    timelineLabel: 'Vendors contacted',
    notificationType: 'vendor_replied',
    preferredChannels: ['in_app', 'push', 'whatsapp'],
  },
  first_quote: {
    title: 'First quote in',
    body: 'A vendor replied. More quotes may still arrive.',
    timelineLabel: 'First quote in',
    notificationType: 'quotes_ready',
    preferredChannels: ['in_app', 'push', 'whatsapp'],
  },
  quotes_ready: {
    title: 'Quotes ready',
    body: 'Your shortlist is ready. Compare and pick one.',
    timelineLabel: 'Quotes ready',
    notificationType: 'quotes_ready',
    preferredChannels: ['in_app', 'push', 'email', 'whatsapp'],
  },
  nothing_yet: {
    title: 'Still waiting on vendors',
    body: 'No quotes yet. You can widen the search, wait a bit longer, or edit your ask.',
    timelineLabel: 'Nothing yet',
    notificationType: 'reminder',
    preferredChannels: ['in_app', 'whatsapp'],
  },
  negotiation_update: {
    title: 'Negotiation update',
    body: 'There is a new offer on your ask.',
    timelineLabel: 'Negotiation update',
    notificationType: 'vendor_replied',
    preferredChannels: ['in_app', 'push', 'whatsapp'],
  },
  shortlist_ready: {
    title: 'Your shortlist is ready',
    body: 'Pick a vendor to book. Tap a option or open the app to compare.',
    timelineLabel: 'Shortlist ready',
    notificationType: 'quotes_ready',
    preferredChannels: ['in_app', 'push', 'email', 'whatsapp'],
  },
  deal_agreed: {
    title: 'Deal agreed',
    body: 'You accepted a quote. Next step is payment.',
    timelineLabel: 'Deal agreed',
    notificationType: 'booking_confirmed',
    preferredChannels: ['in_app', 'push', 'email', 'whatsapp'],
  },
  booking_confirmed: {
    title: 'Booking confirmed',
    body: 'Your booking is confirmed. We will keep you updated.',
    timelineLabel: 'Booking confirmed',
    notificationType: 'booking_confirmed',
    preferredChannels: ['in_app', 'push', 'email', 'whatsapp'],
  },
  inspection_scheduled: {
    title: 'Inspection scheduled',
    body: 'A visit is booked. Bring the check-in code when the vendor arrives.',
    timelineLabel: 'Inspection scheduled',
    notificationType: 'booking_confirmed',
    preferredChannels: ['in_app', 'push', 'whatsapp'],
  },
  check_in_code: {
    title: 'Your check-in code',
    body: 'Share this code only with the AskAlert vendor at the door.',
    timelineLabel: 'Check-in code',
    notificationType: 'booking_confirmed',
    preferredChannels: ['in_app', 'whatsapp'],
  },
  quote_ready_approve: {
    title: 'Quote ready to approve',
    body: 'The on-site quote is ready. Review and approve in the app.',
    timelineLabel: 'Quote ready to approve',
    notificationType: 'quotes_ready',
    preferredChannels: ['in_app', 'push', 'whatsapp'],
  },
  job_started: {
    title: 'Job started',
    body: 'The vendor marked the job as started.',
    timelineLabel: 'Job started',
    notificationType: 'reminder',
    preferredChannels: ['in_app', 'push'],
  },
  job_completed: {
    title: 'Job completed',
    body: 'Confirm the job is done, then leave a quick review.',
    timelineLabel: 'Job completed',
    notificationType: 'reminder',
    preferredChannels: ['in_app', 'push', 'whatsapp'],
  },
  payment_due: {
    title: 'Payment due',
    body: 'Finish payment to confirm your booking.',
    timelineLabel: 'Payment due',
    notificationType: 'payment_issue',
    preferredChannels: ['in_app', 'push', 'email', 'sms'],
  },
  review_request: {
    title: 'How did it go?',
    body: 'Tap to leave a rating. It helps the next buyer.',
    timelineLabel: 'Review requested',
    notificationType: 'tip',
    preferredChannels: ['in_app', 'whatsapp'],
  },
  claim_update: {
    title: 'Claim update',
    body: 'There is an update on your claim.',
    timelineLabel: 'Claim update',
    notificationType: 'payment_issue',
    preferredChannels: ['in_app', 'push', 'email'],
  },
  shortlist_reminder: {
    title: 'Still deciding?',
    body: 'Your shortlist is waiting. Pick a vendor or reopen later.',
    timelineLabel: 'Shortlist reminder',
    notificationType: 'reminder',
    preferredChannels: ['in_app', 'whatsapp'],
  },
  parked: {
    title: 'Request parked',
    body: 'We parked this ask after two reminders. Tap Reopen when you are ready.',
    timelineLabel: 'Parked',
    notificationType: 'reminder',
    preferredChannels: ['in_app', 'whatsapp'],
  },
  reopened: {
    title: 'Request reopened',
    body: 'Your ask is active again. Your shortlist is ready when you are.',
    timelineLabel: 'Reopened',
    notificationType: 'reminder',
    preferredChannels: ['in_app', 'whatsapp'],
  },
};

export function milestoneCopy(milestone: BuyerMilestone): MilestoneCopy {
  return COPY[milestone];
}

export function milestoneFromEventKind(kind: string): BuyerMilestone | null {
  const mapped = EVENT_KIND_TO_MILESTONE[kind];
  return mapped ?? null;
}

export function timelineLabelForMilestone(milestone: BuyerMilestone): string {
  return COPY[milestone].timelineLabel;
}

/** Minimum ms between nudges of the same milestone on one request. */
export const MILESTONE_NUDGE_INTERVAL_MS: Readonly<Partial<Record<BuyerMilestone, number>>> = {
  shortlist_reminder: 24 * 60 * 60 * 1000,
  nothing_yet: 2 * 60 * 60 * 1000,
  vendors_contacted: 60 * 60 * 1000,
  first_quote: 30 * 60 * 1000,
  quotes_ready: 60 * 60 * 1000,
  shortlist_ready: 60 * 60 * 1000,
};

export const SHORTLIST_MAX_REMINDERS = 2;

export function canSendMilestoneNudge(input: {
  milestone: BuyerMilestone;
  lastSentAt: Date | null;
  now: Date;
}): boolean {
  const interval = MILESTONE_NUDGE_INTERVAL_MS[input.milestone];
  if (interval == null) {
    return true;
  }
  if (!input.lastSentAt) {
    return true;
  }
  return input.now.getTime() - input.lastSentAt.getTime() >= interval;
}

export type QuoteCardOption = {
  quoteId: string;
  vendorFirstName: string;
  amountMinor: number;
  currency: string;
  rating: number | null;
  slotLabel: string | null;
  reason: string | null;
};

export type WhatsAppQuoteCard = {
  body: string;
  buttons: Array<{ id: string; title: string }>;
  compareUrl: string;
  quoteIds: string[];
};

/** Top 3 quote cards. WA allows 3 reply buttons — See all goes in the body link. */
export function buildWhatsAppQuoteCard(input: {
  /** When the message is built (Unix ms). Each button then names its quote and this moment, so a tap on an older message can be told from one on the newest. */
  sentAtMs?: number;
  requestId: string;
  options: QuoteCardOption[];
  compareUrl: string;
  formatMoney: (amountMinor: number, currency: string) => string;
}): WhatsAppQuoteCard {
  const top = input.options.slice(0, 3);
  const lines = top.map((opt, index) => {
    const rating = opt.rating != null ? ` · ${opt.rating.toFixed(1)}★` : '';
    const slot = opt.slotLabel ? ` · ${opt.slotLabel}` : '';
    return `${index + 1}. ${opt.vendorFirstName} — ${input.formatMoney(opt.amountMinor, opt.currency)}${rating}${slot}`;
  });
  const body = [
    'Your top options:',
    ...lines,
    '',
    `See all: ${input.compareUrl}`,
  ].join('\n');

  const stamp = input.sentAtMs != null ? Math.floor(input.sentAtMs / 1000) : null;
  const buttons = top.map((opt, index) => ({
    id:
      stamp != null && opt.quoteId
        ? `bf:choose:${input.requestId}:${index + 1}:${opt.quoteId}:${stamp}`
        : `bf:choose:${input.requestId}:${index + 1}`,
    title: `Choose ${index + 1}`,
  }));

  return {
    body,
    buttons,
    compareUrl: input.compareUrl,
    quoteIds: top.map((opt) => opt.quoteId),
  };
}

/**
 * Parse `bf:choose:{requestId}:{n}` or `bf:choose:{requestId}:{n}:{quoteId}:{unixSeconds}` from a WhatsApp button reply.
 * The long form names the quote the button showed and when the message was built; the short form is from messages sent earlier.
 */
export function parseChooseButtonReply(
  replyId: string,
): { requestId: string; choice: number; quoteId: string | null; listAtSeconds: number | null } | null {
  const match = /^bf:choose:([0-9a-f-]{36}):([123])(?::([0-9a-f-]{36}):(\d{1,12}))?$/i.exec(replyId.trim());
  if (!match) {
    return null;
  }
  return {
    requestId: match[1]!,
    choice: Number(match[2]),
    quoteId: match[3] ?? null,
    listAtSeconds: match[4] ? Number(match[4]) : null,
  };
}

/** Parse `bf:ask:{requestId}:{quoteId}` — hub relay lands in Prompt 101. */
export function parseAskQuestionButtonReply(
  replyId: string,
): { requestId: string; quoteId: string } | null {
  const match =
    /^bf:ask:([0-9a-f-]{36}):([0-9a-f-]{36})$/i.exec(replyId.trim());
  if (!match) {
    return null;
  }
  return { requestId: match[1]!, quoteId: match[2]! };
}

/** Parse `assist:send|edit|skip:{suggestionId}` — Prompt 102 Assist approval on WhatsApp. */
export function parseAssistSuggestionButtonReply(
  replyId: string,
): { action: 'send' | 'edit' | 'skip'; suggestionId: string } | null {
  const match = /^assist:(send|edit|skip):([0-9a-f-]{36})$/i.exec(replyId.trim());
  if (!match) {
    return null;
  }
  return {
    action: match[1]!.toLowerCase() as 'send' | 'edit' | 'skip',
    suggestionId: match[2]!,
  };
}

/** Parse `autopilot:pause|resume|stop|take_over|take_over_all|hand_back:{requestId}` — Prompt 103. */
export function parseAutopilotControlButtonReply(
  replyId: string,
): {
  action: 'pause' | 'resume' | 'stop' | 'take_over' | 'take_over_all' | 'hand_back';
  requestId: string;
} | null {
  const match =
    /^autopilot:(pause|resume|stop|take_over|take_over_all|hand_back):([0-9a-f-]{36})$/i.exec(
      replyId.trim(),
    );
  if (!match) {
    return null;
  }
  return {
    action: match[1]!.toLowerCase() as
      | 'pause'
      | 'resume'
      | 'stop'
      | 'take_over'
      | 'take_over_all'
      | 'hand_back',
    requestId: match[2]!,
  };
}

export type NowSummary = {
  headline: string;
  expectation: string;
  nextAction: string;
  nextActionKind:
    | 'wait'
    | 'compare'
    | 'pay'
    | 'reopen'
    | 'widen'
    | 'review'
    | 'none';
};

export function buildNowSummary(input: {
  lifecycle: string;
  quoteCount: number;
  parked: boolean;
  muted: boolean;
  vendorContactedCount: number;
}): NowSummary {
  if (input.muted) {
    return {
      headline: 'Updates muted on this ask',
      expectation: 'You will not get pings until you unmute.',
      nextAction: 'Unmute to hear from AskAlert again',
      nextActionKind: 'none',
    };
  }
  if (input.parked) {
    return {
      headline: 'This ask is parked',
      expectation: 'Nothing happens until you reopen.',
      nextAction: 'Reopen this request',
      nextActionKind: 'reopen',
    };
  }
  if (
    input.quoteCount > 0 ||
    input.lifecycle === 'SHORTLISTED' ||
    input.lifecycle === 'AWAITING_BUYER' ||
    input.lifecycle === 'NEGOTIATING'
  ) {
    return {
      headline: input.quoteCount > 0 ? `${input.quoteCount} quotes ready` : 'Waiting for your pick',
      expectation: 'Vendors hold prices for a limited time.',
      nextAction: 'Compare and choose a vendor',
      nextActionKind: 'compare',
    };
  }
  switch (input.lifecycle) {
    case 'SUBMITTED':
    case 'MATCHING':
      return {
        headline: 'Finding vendors',
        expectation: 'Usually 1 to 2 hours in Lekki.',
        nextAction: 'Wait — we will ping you when quotes land',
        nextActionKind: 'wait',
      };
    case 'OUTREACH':
    case 'COLLECTING':
      return {
        headline:
          input.vendorContactedCount > 0
            ? `Asked ${input.vendorContactedCount} vendor${input.vendorContactedCount === 1 ? '' : 's'}`
            : 'Asking vendors',
        expectation: 'Usually 1 to 2 hours for first replies.',
        nextAction: 'Wait, or widen the search if it takes too long',
        nextActionKind: 'widen',
      };
    case 'BOOKED':
      return {
        headline: 'Booked — payment next',
        expectation: 'Pay to lock in the vendor.',
        nextAction: 'Complete payment',
        nextActionKind: 'pay',
      };
    case 'IN_PROGRESS':
      return {
        headline: 'Job in progress',
        expectation: 'We will ask you to confirm when it is done.',
        nextAction: 'Wait for the vendor to finish',
        nextActionKind: 'wait',
      };
    case 'COMPLETED':
      return {
        headline: 'Job completed',
        expectation: 'A quick review helps the next buyer.',
        nextAction: 'Leave a rating',
        nextActionKind: 'review',
      };
    default:
      return {
        headline: input.lifecycle.replaceAll('_', ' ').toLowerCase(),
        expectation: 'AskAlert will update you on the next step.',
        nextAction: 'Open this request for details',
        nextActionKind: 'none',
      };
  }
}

export type DecisionSupportLine = {
  quoteId: string;
  reason: string;
  totalMinor: number;
  currency: string;
  creditMinor: number;
  warrantyNote: string;
  badges: string[];
};

/** Build one-line reasons from structured facts only — never invent prices. */
export function buildDecisionSupport(options: QuoteCardOption[]): DecisionSupportLine[] {
  return options.map((opt) => {
    const badges: string[] = [];
    if (opt.rating != null && opt.rating >= 4.5) {
      badges.push('Top rated');
    }
    if (opt.slotLabel) {
      badges.push('Slot available');
    }
    const reason =
      opt.reason?.trim() ||
      (opt.rating != null
        ? `${opt.vendorFirstName} · ${opt.rating.toFixed(1)} rating`
        : `${opt.vendorFirstName} quoted`);
    return {
      quoteId: opt.quoteId,
      reason,
      totalMinor: opt.amountMinor,
      currency: opt.currency,
      creditMinor: 0,
      warrantyNote: 'Warranty follows the category rules after the job.',
      badges,
    };
  });
}

export function nextShortlistAction(reminderCount: number): 'remind' | 'park' | 'none' {
  if (reminderCount < SHORTLIST_MAX_REMINDERS) {
    return 'remind';
  }
  if (reminderCount === SHORTLIST_MAX_REMINDERS) {
    return 'park';
  }
  return 'none';
}
