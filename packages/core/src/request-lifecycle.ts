import type { MissionStatus } from './mission-state';

/**
 * The request lifecycle, shared by the buyer app, WhatsApp and admin (Prompt 81).
 * The database holds the same moves in `request_lifecycle_transitions`. A test checks the two match.
 */
export const REQUEST_LIFECYCLE_STATES = [
  'DRAFT',
  'SUBMITTED',
  'MATCHING',
  'OUTREACH',
  'COLLECTING',
  'SHORTLISTED',
  'NEGOTIATING',
  'AWAITING_BUYER',
  'BOOKED',
  'IN_PROGRESS',
  'COMPLETED',
  'CLOSED',
  'EXPIRED',
  'CANCELLED',
  'NEEDS_ADMIN',
] as const;

export type RequestLifecycle = (typeof REQUEST_LIFECYCLE_STATES)[number];

export const REQUEST_LIFECYCLE_TRANSITIONS: Readonly<Record<RequestLifecycle, readonly RequestLifecycle[]>> = {
  // A draft expires when a WhatsApp number never makes an account.
  DRAFT: ['SUBMITTED', 'CANCELLED', 'EXPIRED'],
  SUBMITTED: ['MATCHING', 'CANCELLED', 'EXPIRED', 'NEEDS_ADMIN'],
  MATCHING: ['OUTREACH', 'COLLECTING', 'CANCELLED', 'EXPIRED', 'NEEDS_ADMIN'],
  OUTREACH: ['MATCHING', 'COLLECTING', 'SHORTLISTED', 'AWAITING_BUYER', 'CANCELLED', 'EXPIRED', 'NEEDS_ADMIN'],
  COLLECTING: ['SHORTLISTED', 'AWAITING_BUYER', 'CANCELLED', 'EXPIRED', 'NEEDS_ADMIN'],
  SHORTLISTED: ['NEGOTIATING', 'AWAITING_BUYER', 'BOOKED', 'CANCELLED', 'EXPIRED', 'NEEDS_ADMIN'],
  NEGOTIATING: ['SHORTLISTED', 'AWAITING_BUYER', 'BOOKED', 'CANCELLED', 'EXPIRED', 'NEEDS_ADMIN'],
  AWAITING_BUYER: ['SHORTLISTED', 'NEGOTIATING', 'BOOKED', 'CANCELLED', 'EXPIRED', 'NEEDS_ADMIN'],
  BOOKED: ['IN_PROGRESS', 'CANCELLED', 'NEEDS_ADMIN'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED', 'NEEDS_ADMIN'],
  COMPLETED: ['CLOSED', 'NEEDS_ADMIN'],
  CLOSED: [],
  EXPIRED: [],
  CANCELLED: [],
  NEEDS_ADMIN: [
    'MATCHING',
    'OUTREACH',
    'COLLECTING',
    'SHORTLISTED',
    'AWAITING_BUYER',
    'BOOKED',
    'IN_PROGRESS',
    'CANCELLED',
    'CLOSED',
    'EXPIRED',
  ],
};

export function canTransitionRequest(from: RequestLifecycle, to: RequestLifecycle): boolean {
  return REQUEST_LIFECYCLE_TRANSITIONS[from].includes(to);
}

const MISSION_TO_LIFECYCLE: Readonly<Record<MissionStatus, RequestLifecycle>> = {
  DRAFT: 'SUBMITTED',
  CLARIFYING: 'SUBMITTED',
  SEARCHING: 'MATCHING',
  OUTREACH: 'OUTREACH',
  COLLECTING: 'COLLECTING',
  RANKING: 'SHORTLISTED',
  AWAITING_USER: 'AWAITING_BUYER',
  BOOKED: 'BOOKED',
  EXPIRED: 'EXPIRED',
  CANCELLED: 'CANCELLED',
};

/** The lifecycle state a mission status stands for. Same mapping as `request_lifecycle_from_mission`. */
export function lifecycleFromMissionStatus(status: MissionStatus): RequestLifecycle {
  return MISSION_TO_LIFECYCLE[status];
}
