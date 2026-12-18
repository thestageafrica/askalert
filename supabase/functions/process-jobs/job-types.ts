/**
 * Every job type the dispatcher in index.ts handles. The parity test (packages/db/src/job-type-parity.test.ts)
 * fails when a migration or function enqueues a type that is not listed here, or when this list and the
 * dispatcher branches disagree. Add a type here AND a branch in index.ts in the same change.
 */
export const HANDLED_JOB_TYPES = [
  'webhook_event',
  'mission_tick',
  'mission_nudge',
  'mission_expire',
  'buyer_feedback_tick',
  'scan_vendor_document',
  'scan_visit_photo',
  'scan_case_photo',
  'delete_visit_photo',
  'process_avatar',
  'request_second_wave',
  'request_nudge',
  'payment_reminder',
  'request_escalate',
] as const;

export type HandledJobType = (typeof HANDLED_JOB_TYPES)[number];
