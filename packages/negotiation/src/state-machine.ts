import type { NegotiationState } from './types';

const TERMINAL: NegotiationState[] = ['AGREED', 'WITHDRAWN', 'EXPIRED'];

export type NegotiationEvent =
  | 'buyer_counter'
  | 'vendor_revise'
  | 'vendor_refuse'
  | 'no_movement'
  | 'within_target'
  | 'buyer_agree'
  | 'buyer_withdraw'
  | 'expire'
  | 'reopen';

const TRANSITIONS: Record<NegotiationState, Partial<Record<NegotiationEvent, NegotiationState>>> = {
  OPENING: {
    buyer_counter: 'COUNTERED',
    vendor_revise: 'VENDOR_REVISED',
    vendor_refuse: 'WITHDRAWN',
    within_target: 'AGREED',
    buyer_agree: 'AGREED',
    buyer_withdraw: 'WITHDRAWN',
    expire: 'EXPIRED',
  },
  COUNTERED: {
    vendor_revise: 'VENDOR_REVISED',
    vendor_refuse: 'WITHDRAWN',
    no_movement: 'STALLED',
    within_target: 'AGREED',
    buyer_agree: 'AGREED',
    buyer_withdraw: 'WITHDRAWN',
    expire: 'EXPIRED',
    buyer_counter: 'COUNTERED',
  },
  VENDOR_REVISED: {
    buyer_counter: 'COUNTERED',
    vendor_revise: 'VENDOR_REVISED',
    vendor_refuse: 'WITHDRAWN',
    no_movement: 'STALLED',
    within_target: 'AGREED',
    buyer_agree: 'AGREED',
    buyer_withdraw: 'WITHDRAWN',
    expire: 'EXPIRED',
  },
  STALLED: {
    reopen: 'OPENING',
    buyer_withdraw: 'WITHDRAWN',
    expire: 'EXPIRED',
  },
  AGREED: {},
  WITHDRAWN: {},
  EXPIRED: {
    reopen: 'OPENING',
  },
};

export function canTransition(from: NegotiationState, event: NegotiationEvent): boolean {
  return Boolean(TRANSITIONS[from]?.[event]);
}

export function nextNegotiationState(
  from: NegotiationState,
  event: NegotiationEvent,
): NegotiationState {
  const next = TRANSITIONS[from]?.[event];
  if (!next) {
    throw new Error(`illegal_transition:${from}:${event}`);
  }
  return next;
}

export function isTerminalState(state: NegotiationState): boolean {
  return TERMINAL.includes(state);
}

/** Three rounds with no price movement → stall. */
export function shouldStall(input: {
  roundsWithoutMovement: number;
  vendorRefused: boolean;
}): boolean {
  if (input.vendorRefused) return false;
  return input.roundsWithoutMovement >= 3;
}

export function isWithinTarget(amountMinor: number, targetMinor: number | null): boolean {
  if (targetMinor == null) return false;
  return amountMinor <= targetMinor;
}
