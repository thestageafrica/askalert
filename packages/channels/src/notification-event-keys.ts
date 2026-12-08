/**
 * Canonical event_key registry — mirrors notification_templates seeded in
 * migration 20260406000004_notify_foundation_p120n.sql.
 *
 * Rules (Block B):
 *  - Every state change that affects money, plan, credits, allowance, payout
 *    or account calls notify() on the server with one of these keys.
 *  - Never insert into notifications directly from feature code.
 *  - Params are display-safe only: plan names, amounts, dates, meter names.
 */

export const NotificationEventKey = {
  // 1 — Admin reset usage
  ADMIN_RESET_USAGE: 'admin.reset_usage',

  // 2 — Plan granted by admin
  ADMIN_GRANT_PLAN: 'admin.grant_plan',

  // 3 — Plan revoked / downgraded by admin
  ADMIN_REVOKE_PLAN: 'admin.revoke_plan',

  // 4 — Credits granted by admin
  ADMIN_GRANT_CREDITS: 'admin.grant_credits',

  // 5 — Credits revoked by admin
  ADMIN_REVOKE_CREDITS: 'admin.revoke_credits',

  // 6 — Account suspended / restored
  ADMIN_SUSPEND_USER: 'admin.suspend_user',
  ADMIN_UNSUSPEND_USER: 'admin.unsuspend_user',

  // 7 — Vendor review decisions
  VENDOR_APPROVED: 'vendor.approved',
  VENDOR_NEEDS_INFO: 'vendor.needs_info',
  VENDOR_REJECTED: 'vendor.rejected',

  // 8 — Payment received (receipt) — Prompt 121+
  PAYMENT_RECEIVED: 'payment.received',

  // 9 — Payment failed or abandoned — Prompt 121+
  PAYMENT_FAILED: 'payment.failed',

  // 10 — Plan or credit purchase confirmed — Prompt 122+
  PURCHASE_CONFIRMED: 'purchase.confirmed',

  // 11 — Plan expiry reminders — Prompt 122+
  PLAN_EXPIRING: 'plan.expiring',

  // 12 — Credits low / empty — Prompt 122+
  CREDITS_LOW: 'credits.low',
  CREDITS_EMPTY: 'credits.empty',

  // 13 — Refund issued — Prompt 123+
  REFUND_ISSUED: 'refund.issued',

  // 14 — New paid booking (vendor) — Prompt 123+
  BOOKING_PAID_VENDOR: 'booking.paid.vendor',

  // 15 — Job complete, payout scheduled (vendor) — Prompt 124+
  JOB_COMPLETE_VENDOR: 'job.complete.vendor',

  // 16 — Payout processing / paid (vendor) — Prompt 124+
  PAYOUT_PROCESSING: 'payout.processing',
  PAYOUT_PAID: 'payout.paid',

  // 17 — Payout failed or bank problem (vendor) — Prompt 124+
  PAYOUT_FAILED: 'payout.failed',

  // 18 — Payout held for dispute or warranty — Prompt 124+
  PAYOUT_HELD: 'payout.held',

  // 19 — Bank account verified or name mismatch (vendor) — Prompt 124+
  BANK_VERIFIED: 'bank.verified',
  BANK_NAME_MISMATCH: 'bank.name_mismatch',
} as const;

export type NotificationEventKeyType =
  (typeof NotificationEventKey)[keyof typeof NotificationEventKey];
