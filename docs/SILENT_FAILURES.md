# Silent failures: audit and fixes

Places where an error was caught and dropped, a webhook answered 200 on failure, a job could wait forever, or a retry
limit ended quietly. Line numbers are as of migration 293. "Alert" means one admin notification per queue and code per
hour (`ops_raise_job_alert` or `ops_alert`). Alerts hold codes only.

## Money

| Where | What was quiet | Now |
|---|---|---|
| apps/edge-webhooks/src/flutterwave.ts:102 | Answered 200 when the payment message did not reach us | 502, so the provider can send it again |
| apps/edge-webhooks/src/paystack.ts:70 | Same | 502 |
| supabase/functions/ingest-webhook/index.ts:132 | Queueing failed; the provider's retry then looked like a duplicate, so the event was lost | Dedupe rows removed, alert, 500 |
| supabase/functions/process-jobs/index.ts:67 | A retry that could not be queued was still acknowledged: job lost | Kept in the queue, alert |
| supabase/functions/process-jobs/index.ts:78 | Retry limit ended in a dead letter nobody was told about | Alert |
| supabase/functions/process-jobs/index.ts:543 | A successful charge that was refused (wrong amount, unknown payment) was only logged | Listed as a mismatch, Payments row red, alert |
| supabase/functions/process-jobs/index.ts:480 | Payment webhook with no reference was dropped | Alert |
| supabase/functions/process-jobs/index.ts:1176 | Events from other providers were acknowledged unprocessed | Alert |
| supabase/functions/_shared/flw-sweep.ts:38, 70, 80 | The payment sweeper only logged failures and refusals | Alert; refusals listed as mismatches |
| supabase/functions/process-jobs/payout-transfers.ts:58, 100 | Claim, report and fee-record failures only logged or ignored | Alert |
| supabase/functions/process-jobs/bank-whatsapp.ts:134, 189 | A payout account could fail to save and still read as saved | Error to the vendor or alert |
| supabase/migrations/20260338000001_whatsapp_inbound.sql (`process_askalert_job_batch`) | Fallback worker deleted payment webhooks unprocessed; attempts never rose, so jobs waited forever | Replaced in migration 293 |

## Notifications and chat

| Where | What was quiet | Now |
|---|---|---|
| apps/edge-webhooks/src/whatsapp.ts:240 | Answered 200 and remembered the message id when it was not forwarded | 502, id released |
| supabase/functions/process-jobs/index.ts:1330 onwards | Outbox, booking, vendor alert, bank decision and desk steps only logged | Alert |
| supabase/functions/process-jobs/booking-deliveries.ts:84, vendor-alert-deliveries.ts:39, bank-whatsapp.ts:232 | Claim failures only logged | Alert |
| supabase/functions/process-jobs/outbox-store.ts:94 | Message records that did not save were ignored | Alert |
| supabase/functions/send-vendor-status-email/index.ts:162 | Claim, facts and copy-rule failures only logged or ignored | Alert |
| supabase/functions/send-auth-email/index.ts:152 | Sign-in email failures existed only in logs | Counted for the Health page |
| supabase/functions/moderate-message/index.ts:80 onwards | Checker and record failures only logged or ignored | Alert |
| Triggers in migration 293 | Vendor email, buyer update, push, WhatsApp, vendor alert and booking queues ended in `failed` after five tries, unannounced | Alert |
| `health_tick()` in migration 293 | Booking and vendor alert rows with five tries stayed `queued` forever | Marked failed, alert |
| Desk emails (trigger in migration 293) | A desk email that was not sent was marked `skipped` | Alert |

## Database functions that swallowed every error

Each of these had `exception when others then null` (or `return null`). Migration 293 rewrites them to call
`ops_alert(function, sqlstate)` first. The main action still goes through.

| Function | Latest definition |
|---|---|
| `admin_autopilot_takeover` | supabase/migrations/20260394000001_autopilot_takeover_p103.sql:635 |
| `admin_decide_inspection_review` | supabase/migrations/20261211000037_refund_approval_reviews_flags_fees.sql:324 |
| `admin_resolve_price_case` | supabase/migrations/20261211000036_price_deadline_and_payout_release.sql:209 |
| `admin_set_reminder_wa_policy` | supabase/migrations/20261211000025_reminder_whatsapp_gate.sql:247 |
| `agent_hub_assist_turn_pre74` | supabase/migrations/20261211000182_counters_never_from_ceiling.sql:261 |
| `autopilot_on_quote_received` | supabase/migrations/20261211000184_assist_switch.sql:202 |
| `booking_apply_payment` | supabase/migrations/20261211000140_job_started_only_on_start_job.sql:117 |
| `booking_buyer_viewing_result` | supabase/migrations/20261211000039_viewing_services.sql:352 |
| `booking_events_confirm_notice` | supabase/migrations/20261211000107_one_way_to_book.sql:571 |
| `booking_next_action_key` | supabase/migrations/20261211000011_booking_screens.sql:17 |
| `booking_open_price_case` | supabase/migrations/20261211000036_price_deadline_and_payout_release.sql:118 |
| `booking_open_visit_case` | supabase/migrations/20261211000020_visit_case_admin.sql:404 |
| `booking_price_cases_tick` | supabase/migrations/20261211000036_price_deadline_and_payout_release.sql:406 |
| `booking_wa_plan` | supabase/migrations/20261211000005_p134_whatsapp_booking_flow.sql:90 |
| `buyer_respond_visit_photo` | supabase/migrations/20261211000042_visit_safety_photo.sql:472 |
| `call_edge_function` | supabase/migrations/20261211000125_runtime_config_one_source.sql:73 |
| `case_notify_staff` | supabase/migrations/20261211000048_support_centre.sql:173 |
| `case_notify` | supabase/migrations/20261211000048_support_centre.sql:158 |
| `chat_report_notify` | supabase/migrations/20261211000069_chat_report_reporter_and_notices.sql:45 |
| `complete_avatar_upload` | supabase/migrations/20261210000007_fix_avatar_scan_job.sql:68 |
| `conversation_hub_for_whatsapp_thread` | supabase/migrations/20260385000001_hub_message_partition_fix.sql:28 |
| `create_booking_payment` | supabase/migrations/20261211000015_buyer_pays_vat_on_service_fee.sql:444 |
| `create_payment_invoice` | supabase/migrations/20261210000005_mode_aware_topup_and_avatar.sql:75, 80 |
| `dead_letter_askalert_job_pre89` | supabase/migrations/20261211000089_whatsapp_active_chat.sql:401 |
| `dead_letter_askalert_job` | supabase/migrations/20261211000089_whatsapp_active_chat.sql:401 |
| `decide_avatar` | supabase/migrations/20261210000013_mode_separate_profile_avatars.sql:191, 212 |
| `desk_check_sla` | supabase/migrations/20260350000001_admin_notifications_p57.sql:1388, 1423, 1488 |
| `desk_notify_human_action` | supabase/migrations/20260350000001_admin_notifications_p57.sql:754 |
| `desk_notify_inbound_message` | supabase/migrations/20260350000001_admin_notifications_p57.sql:824 |
| `desk_notify_thread_change` | supabase/migrations/20260350000001_admin_notifications_p57.sql:628, 649, 679, 698 |
| `escalate_money_reviews` | supabase/migrations/20261211000037_refund_approval_reviews_flags_fees.sql:408, 421 |
| `flag_payment_request` | supabase/migrations/20261211000040_chat_payment_request_flags.sql:52 |
| `inspection_booking_take_offer_time` | supabase/migrations/20261211000008_visit_schedule_noshow.sql:764 |
| `moderation_kick` | supabase/migrations/20261211000074_moderator_model_layer.sql:259 |
| `moderation_model_result` | supabase/migrations/20261211000247_paid_chat_number_not_flagged.sql:183, 200 |
| `moderation_release` | supabase/migrations/20261211000074_moderator_model_layer.sql:391, 405 |
| `moderation_report_cap` | supabase/migrations/20261211000081_moderator_spend_cap.sql:185 |
| `moderation_report_health` | supabase/migrations/20261211000074_moderator_model_layer.sql:599, 616 |
| `moderation_to_person` | supabase/migrations/20261211000074_moderator_model_layer.sql:453 |
| `notification_send_test` | supabase/migrations/20261211000110_notification_preferences.sql:256 |
| `process_visit_reminders_wa` | supabase/migrations/20261211000029_visit_reminders_whatsapp.sql:81 |
| `process_visit_reminders` | supabase/migrations/20261211000019_visit_review_cases.sql:205 |
| `push_event_enqueue` | supabase/migrations/20261211000200_chat_push_per_conversation.sql:43, 53 |
| `queue_fee_refund` | supabase/migrations/20261211000271_processing_fee_check_after_payment.sql:116 |
| `refund_booking_payment_now` | supabase/migrations/20261211000037_refund_approval_reviews_flags_fees.sql:165 |
| `refund_booking_payment` | supabase/migrations/20261211000037_refund_approval_reviews_flags_fees.sql:165 |
| `reminder_wa_decide` | supabase/migrations/20261211000025_reminder_whatsapp_gate.sql:163 |
| `report_chat_mistake` | supabase/migrations/20261211000219_report_problem_categories.sql:65 |
| `service_apply_flutterwave_charge_pre271` | supabase/migrations/20261211000271_processing_fee_check_after_payment.sql:215, 315 |
| `service_apply_flutterwave_charge` | supabase/migrations/20261211000271_processing_fee_check_after_payment.sql:215, 315 |
| `service_claude_record` | supabase/migrations/20261211000081_moderator_spend_cap.sql:138 |
| `service_confirm_payment_verified` | supabase/migrations/20261211000002_p132_payment_purposes_refunds_release.sql:865 |
| `service_vendor_bank_confirm` | supabase/migrations/20261211000030_bank_alert_and_booking_notices.sql:277 |
| `vendor_bank_report_not_me` | supabase/migrations/20261211000030_bank_alert_and_booking_notices.sql:333 |
| `viewing_notify` | supabase/migrations/20261211000039_viewing_services.sql:230 |
| `visit_photo_ask_staff` | supabase/migrations/20261211000043_scanner_switch_and_photo_review.sql:72 |
| `visit_photo_notify` | supabase/migrations/20261211000042_visit_safety_photo.sql:199 |
| `watchdog_run_detectors` | supabase/migrations/20260382000001_watchdogs_p89.sql:246, 335, 487 |

## Left as they are

| Where | Why |
|---|---|
| `booking_next_action_key`, `inspection_booking_take_offer_time`, `create_booking_payment`, `create_payment_invoice` | Only fall back to a default value or an empty answer |
| Handlers that return a refusal to their caller (for example `whatsapp_relay_inbound`) | The caller sees the failure |
| supabase/functions/refund-payment/index.ts:87 | Stays `processing` for the next run; the Payments row turns red after a day |
| supabase/functions/verify-payment/index.ts:182 | The buyer sees the answer, and the sweeper checks again |
| supabase/functions/process-jobs/job-alert.ts:9 | An alert that cannot be raised must not stop the drain |
| Payments still pending after 24 hours | The sweeper stops; the Health page keeps counting them |
