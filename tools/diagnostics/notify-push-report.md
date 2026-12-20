# What notify() would push if it were switched on (it is not)

Written 2026-12-20. Nothing here is enabled. `public.notify()` inserts the in-app notice and then tries to post to `send-push`
through `app.supabase_url` and `pg_net.http_post`. Both are broken in production (the setting is NULL and the schema is named
`net`), so it has never pushed. Migration 125 deliberately leaves it as it is.

## What the two push paths check today

| Check | send-push (what notify() would call) | Buyer delivery drain (process-jobs) |
|---|---|---|
| The person's own push switch for the mode and kind | yes | yes |
| Quiet hours, per channel, with exemptions (payment due, booking confirmed, check-in code, visit reminders) | **no** | yes |
| Global quiet-hours switch | **no** | yes |
| Plan budget and usage record | no | yes |
| One send per milestone per request | no (dedupe only on the notice's own dedupe key) | yes |

So switching notify() on would push at night and skip the usage gate for every template below.

## By notification type (from `notification_templates`; 112 templates, 108 list `push`)

How I sorted them: by template name and the call sites I could read. Call sites that build the event key dynamically I could
not follow, so treat the "already pushed elsewhere" column as a reading to confirm, not a measurement.

**Would push, and the buyer drain already pushes the same moment** (duplicate risk; keep off):
`payment.confirmed`, `payment.receipt`, `payment.received_with_invoice`, `booking_job_price_ready`, `booking_skip_price_ready`,
`booking_job_auto_confirmed`, `booking_vendor_marked_done`, `visit_rem_buyer_*` (m1440, m120, m60, p0, p30, p120, p720, ready),
`visit_reminder_fallback`, `inspection_fee_reminder`, `booking_change_requested` (buyer side).
Drain milestones that cover these: payment_due, booking_confirmed, check_in_code, quote_ready_approve, job_started, job_completed,
inspection_scheduled, review_request.

**Would push, and nothing else pushes it today** (the real gap; candidates for an allowlist):
- Money the buyer or vendor should hear about: `payment.failed`, `payment.refund`, `buyer.staged_fee_refunded`, `payout.scheduled`,
  `payout.processing`, `payout.paid`, `payout.failed`, `payout.held`, `payout.held.buyer`, `vendor.payout_sent`, `booking_change_paid`,
  `booking.paid`.
- Visit and booking changes: `visit_time_set`, `visit_rescheduled`, `visit_change_requested`, `visit_change_declined`, `visit_conflict`,
  `visit_buyer_no_show`, `visit_vendor_no_show`, `vendor_arrived`, `booking_disputed`, `booking_dispute_resolved`,
  `booking_appeal_decided`, `booking_skip_requested`, `booking_skip_agreed`, `booking_skip_completed`, `booking_change_approved`.
- Visit photo and visit case: `visit_photo_*` (requested, sent, missing, refused, retake), `visit_under_review`, `visit_no_evidence`,
  `visit_resolved_*` (paid, part, refund, open; buyer and vendor), `viewing_*`.
- Job price cases: `job_price_*` (case, more_time, overdue, reminder; buyer and vendor), `booking_job_counter_*`.
- Account and safety: `vendor.approved`, `vendor.rejected`, `vendor.needs_info`, `vendor_bank_*`, `avatar.approved`, `avatar.rejected`,
  `admin.suspend_user`, `admin.unsuspend_user`, `chat_report_update`, `support_case_reply`, `review_received`, `lead_reopened`,
  `quote_reopened`, `wa_allowance_soft`, `wa_allowance_hard`.
- Admin-set: `admin.grant_credits`, `admin.grant_plan`, `admin.revoke_plan`.

**No push at all** (in-app only, by design): `booking_cancelled`, `booking_initialized`, `booking_skip_declined`,
`booking_change_declined`, `booking_change_in_review`, `booking_job_price_sent`, `visit_case_waiting`, `vendor_bank_confirmed`,
`vendor_bank_review`, `admin.reset_usage`, `admin.revoke_credits`, `admin.setting_changed`; and the admin bell only:
`admin.ops_alert`, `admin.rate_settings_changed`.

## Proposed design (not built, not enabled)

1. **An allowlist on the template, off by default.** Add `notification_templates.push_via_notify boolean not null default false`.
   notify() posts only when the template has `channels ? 'push'` **and** `push_via_notify` is true. Start with the "nothing else
   pushes it" money and booking-change group, one group at a time.
2. **Same gate as the drain.** send-push calls the shared quiet-hours gate (`packages/core/src/quiet-hours-gate.ts` and the
   `_shared/notification-prefs.ts` exemptions) before it sends. A held notice is not dropped: it is retried by the sweep when the quiet
   window ends, the way the drain re-queues (`finish(..., 'queued', 'quiet_hours', minutes)`).
3. **No duplicates.** Templates the drain already covers stay `push_via_notify = false`. A test lists every template with a drain
   equivalent and fails if one of them is turned on.
4. **Usage record.** Each notify push writes the same `usage_event` the drain writes.
5. **One source.** notify() uses `public.call_edge_function('send-push', ...)` from migration 125, so it needs no `app.*` setting.
6. **Rollout.** Ship with the allowlist empty; turn on one group, watch `send-push` counts for a day, then the next.
