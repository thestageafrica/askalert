# Security grants audit

Taken from the database catalogue of the embedded verify Postgres with migrations up to 188 applied ("before"), and again with 189 to 195 ("after"). Nothing here was read from or run against the live project.

## Counts

Functions in `public` that anon, authenticated or PUBLIC could execute before (587 signatures, extension functions excluded; `graphql_public` has none of ours):

| Verdict | Signatures |
| --- | --- |
| SAFE | 373 |
| REVOKE | 207 |
| NEEDS A CHECK | 7 |

SAFE: kept for a browser role; it checks the caller or returns intended public data. NEEDS A CHECK: kept, and a check was added in migration 193. REVOKE: no browser role needs it, so it is now server only.

Tables and views in `public` (197), by what a browser role could reach:

| Exposure | Before | After |
| --- | --- | --- |
| signed-in write | 30 | 27 |
| signed-in read | 83 | 90 |
| view, server only | 2 | 2 |
| server only | 57 | 60 |
| anonymous read | 17 | 17 |
| anonymous write | 7 | 0 |
| no RLS, reachable | 1 | 1 |

## Holes found, and what closed them

- Signed-in users could run `credit_ledger_apply` for any user id (189).
- Signed-out visitors could run `claim_whatsapp_identity_for_user` (189).
- `notify`, `notify_admins` and other senders were callable without checks (190).
- Signed-out visitors could write `site_pages`, the `site-assets` bucket, `saved_replies` and `message_budgets` (191).
- `set_app_setting`, `transition_mission`, ledger writers and queue functions were open (189, 192). `set_app_setting` checked for a super admin itself.
- A profile phone the user typed, never verified, gave access to the WhatsApp requests and chats of that number (193).
- `get_profile_avatar` trusted a viewer id from the caller; `get_app_setting` returned any setting to anyone; rates, vendor state, request state and first-contact settings had no check (193, 194).
- Signed-in users could update their own `inspection_bookings.fee_paid_at`, offer amounts and request budgets directly, post reviews without a completed booking, and set their own `phone_verified_at` and `staff_avatar_url` (194).
- `app_settings` and `db_size_snapshots` were readable by anyone (194).

## Signed-out allow-list

`tools/verify/security/anon-functions.allow`, enforced by `tools/verify/scenarios/245-p24-anon-allow-list.mjs` in `verify:db`.

- `catalog_get_published`: public catalogue, read before sign-in
- `catalog_get_version`: public catalogue, read before sign-in
- `catalog_published_version`: public catalogue version number, read before sign-in
- `geo_get_published`: public area list, read before sign-in
- `geo_get_version`: public area list, read before sign-in
- `geo_published_version`: public area list version, read before sign-in
- `public_staged_wording_enabled`: one public wording flag, needed to render signed-out pages
- `report_catalog_surface`: signed-out site reports which catalogue version it shows; writes one clamped row per fixed surface
- `inspect_whatsapp_claim_token`: claim page before sign-in; needs the secret token from the link
- `is_phone_taken`: sign-up form before an account exists; yes or no only, rate limited

## Kept for signed-in users with no caller in app code

These check the caller themselves and are buyer, vendor or admin operations (several are switches with no screen; the SQL editor cannot call them because they need a signed-in admin). Remove a name from `signedIn` in `tools/verify/security/lockdown-functions.json` and add a revoke to close one.

`admin_autopilot_takeover`, `admin_decide_change_request`, `admin_desk_attention_count`, `admin_get_moderator_cap`, `admin_ledger_integrity_check`, `admin_override_skip_inspection`, `admin_reset_buyer_request_usage`, `admin_revenue_report`, `admin_set_assist_enabled`, `admin_set_inspection_policy`, `admin_set_vendor_subaccount`, `admin_sync_whatsapp_template`, `admin_vat_summary`, `admin_write_audit`, `autopilot_present_shortlist`, `booking_cancel`, `booking_vendor_send_job_price`, `buyer_accept_offer`, `buyer_accept_quote_choice`, `buyer_approve_autopilot_option`, `buyer_get_inspection_booking`, `buyer_get_invoice`, `buyer_initiate_booking_payment`, `buyer_list_claims`, `buyer_list_notifications`, `buyer_mark_all_notifications_read`, `buyer_mark_notification_read`, `buyer_request_booking_change`, `buyer_upsert_negotiation_settings`, `desk_assert_can_mutate`, `desk_mark_escalation_sent`, `negotiation_agree_deal`, `negotiation_list_for_request`, `negotiation_propose_counter`, `ops_requeue_buyer_deliveries`, `ops_requeue_unknown_type_dead_letters`, `vendor_resolve_booking_change`, `vendor_review_required_checks`, `vendor_start_change_work`

## Call sites

Every literal function name in web, admin and the browser packages is checked for a grant by scenario 245. Edge Functions use the service key, except these calls made with the user's session: `prepare_payment_attempt`, `buyer_get_payment_attempt_tx_ref`, `refund_booking_payment`, `visit_photo_view`.

Calls whose function name is a variable, so a search cannot map the line to a function (in browser code the names passed in are literals and scenario 245 covers them; in Edge Functions they run with the service key):

- apps/admin/src/components/fee-limits-panel.tsx:56
- apps/admin/src/components/payments/money-reviews-desk.tsx:55
- apps/admin/src/components/payments/release-queue.tsx:48
- apps/admin/src/components/user-detail.tsx:447
- apps/admin/src/components/visit-photo-panels.tsx:79
- apps/admin/src/lib/admin-rpc.ts:9
- apps/admin/src/lib/admin-rpc.ts:22
- apps/admin/src/lib/claude-config.ts:72
- apps/admin/src/lib/claude-config.ts:78
- apps/admin/src/lib/claude-config.ts:84
- apps/admin/src/lib/claude-config.ts:97
- apps/admin/src/lib/claude-config.ts:108
- apps/web/src/lib/app/booking-plan.ts:296
- apps/web/src/lib/app/buyer-remote.ts:974
- apps/web/src/lib/app/closed-booking-remote.ts:119
- apps/web/src/lib/auth/phone.ts:129
- packages/catalog/src/admin-remote.ts:55
- packages/db/src/request-admin.ts:894
- supabase/functions/agent-turn/index.ts:213
- supabase/functions/agent-turn/index.ts:349
- supabase/functions/process-jobs/booking-deliveries.ts:86
- supabase/functions/process-jobs/buyer-deliveries.ts:808
- supabase/functions/process-jobs/case-photo-runtime.ts:17
- supabase/functions/process-jobs/index.ts:604
- supabase/functions/process-jobs/index.ts:1223
- supabase/functions/process-jobs/push-events.ts:79
- supabase/functions/process-jobs/vendor-alert-deliveries.ts:43
- supabase/functions/send-push/index.ts:124
- supabase/functions/send-vendor-status-email/index.ts:173
- supabase/functions/send-vendor-status-email/index.ts:221

## Not fixed here

- A vendor's chat message never produces an Assist draft: the usage charge runs under the vendor's login and is refused. Assist is off.
- `get_profile_avatar` errors, instead of returning nothing, when one user asks for another's buyer photo (the older body names a column that does not exist).
- `conversation_backfill_from_threads` and `conversation_attach_thread_message` have no check inside; they are now server only.
- `reviews` stays readable by every signed-in user (public reviews).
- Extension functions (31 names in the harness) were left alone.

## Functions

"Changes" and "Caller check" are read from the body by pattern, one inner function deep where a wrapper delegates. Treat them as a guide; the tests are the proof.

| Function | Runs as | Changes | Caller check | Callers | Verdict | Execute before → after |
| --- | --- | --- | --- | --- | --- | --- |
| `ack_askalert_job(bigint)` | definer | no direct writes | none found | edge | REVOKE | anon, signed-in → server only |
| `admin_accept_invitation()` | definer | user_roles, admin_invitations | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_accept_visit_recommendation(uuid,text,boolean)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_add_request_vendor(uuid,uuid,text)` | definer | mission_candidates, request_matches | staff role | package | SAFE | signed-in → signed-in |
| `admin_ai_cost_summary(integer)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_autopilot_takeover(uuid)` | definer | autopilot_runs, agent_suggestions, conversations, messages +1 | staff role, session user | none in code | SAFE | anon, signed-in → signed-in |
| `admin_can_see_notification(text,text,uuid)` | definer | no direct writes | staff role, session user | policy, SQL | SAFE | anon, signed-in → signed-in |
| `admin_cancel_request(uuid,text)` | definer | requests, inspection_bookings, inspection_events, notifications +1 | staff role | package | SAFE | signed-in → signed-in |
| `admin_catalog_get_state()` | definer | no direct writes | staff role | package | SAFE | signed-in → signed-in |
| `admin_catalog_health()` | definer | no direct writes | staff role | package | SAFE | signed-in → signed-in |
| `admin_catalog_import_drafts(jsonb)` | definer | catalog_drafts, audit_log | staff role, session user | package | SAFE | signed-in → signed-in |
| `admin_catalog_publish(text)` | definer | audit_log | staff role, session user | package | SAFE | signed-in → signed-in |
| `admin_catalog_resolve_gap(uuid)` | definer | catalog_gaps, audit_log | staff role, session user | package | SAFE | signed-in → signed-in |
| `admin_catalog_rollback(integer,text)` | definer | catalog_drafts, audit_log | staff role, session user | package | SAFE | signed-in → signed-in |
| `admin_catalog_save_draft(jsonb)` | definer | catalog_drafts, audit_log | staff role, session user | package | SAFE | signed-in → signed-in |
| `admin_check_payment_flag(uuid,text)` | definer | chat_payment_flags | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_close_booking_appeal(uuid,text,text)` | definer | booking_appeals, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_close_request_unmet(uuid,text)` | definer | requests, unmet_demand, notifications | staff role | package | SAFE | signed-in → signed-in |
| `admin_decide_bank_review(uuid,boolean,text)` | definer | vendor_bank_wa_notices | staff role, session user (inner function) | admin | SAFE | signed-in → signed-in |
| `admin_decide_change_request(uuid,boolean,text)` | definer | booking_extra_work, audit_log | staff role, session user | none in code | SAFE | signed-in → signed-in |
| `admin_decide_inspection_review(uuid,text,text)` | definer | payouts, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_decide_refund_request(uuid,text,text)` | definer | refund_requests, payouts, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_decide_visit_photo(uuid,boolean)` | definer | visit_safety_checks, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_desk_attention_count()` | definer | no direct writes | staff role, session user | SQL | SAFE | anon, signed-in → signed-in |
| `admin_fees_report(timestamp with time zone,timestamp with time zone)` | definer | no direct writes | staff role | admin | SAFE | PUBLIC, anon, signed-in → signed-in |
| `admin_geo_get_state()` | definer | no direct writes | staff role | package | SAFE | signed-in → signed-in |
| `admin_geo_publish(text)` | definer | audit_log | staff role, session user | package | SAFE | signed-in → signed-in |
| `admin_geo_rollback(integer,text)` | definer | geo_drafts, audit_log | staff role, session user | package | SAFE | signed-in → signed-in |
| `admin_geo_save_draft(jsonb)` | definer | geo_drafts, audit_log | staff role, session user | package | SAFE | signed-in → signed-in |
| `admin_get_agent_config()` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_get_booking(uuid)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_get_desk_settings()` | definer | no direct writes | staff role | admin, SQL | SAFE | anon, signed-in → signed-in |
| `admin_get_leads_live()` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_get_moderator_cap()` | definer | no direct writes | staff role | SQL | SAFE | signed-in → signed-in |
| `admin_get_payment_provider_settings()` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_get_rate_settings_history(integer)` | definer | no direct writes | none found | none in code | REVOKE | PUBLIC, anon, signed-in → server only |
| `admin_get_request_buyer(uuid)` | definer | audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_get_request(uuid)` | definer | no direct writes | staff role | package | SAFE | signed-in → signed-in |
| `admin_get_sound_settings()` | definer | no direct writes | staff role, session user | admin, SQL | SAFE | anon, signed-in → signed-in |
| `admin_get_unit_costs()` | definer | no direct writes | staff role | admin | SAFE | anon, signed-in → signed-in |
| `admin_get_user_phone(uuid)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_get_vendor_state(uuid)` | definer | no direct writes | none found | admin | NEEDS A CHECK | signed-in → signed-in |
| `admin_get_vendor(uuid)` | definer | no direct writes | staff role | package | SAFE | signed-in → signed-in |
| `admin_global_switch_status()` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_grant_credits(uuid,text,integer,text)` | definer | audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_grant_plan(uuid,text,text,integer,text)` | definer | subscriptions, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_inspection_funnel(date,date)` | definer | no direct writes | staff role | package | SAFE | signed-in → signed-in |
| `admin_invite_staff(text,text,text)` | definer | admin_invitations | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_ledger_integrity_check()` | definer | no direct writes | staff role | none in code | SAFE | PUBLIC, anon, signed-in → signed-in |
| `admin_list_agent_decisions(integer)` | definer | no direct writes | staff role | admin | SAFE | anon, signed-in → signed-in |
| `admin_list_audit(text,text,integer)` | definer | no direct writes | staff role | admin | SAFE | anon, signed-in → signed-in |
| `admin_list_bank_reviews(text)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_list_booking_appeals(text)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_list_booking_disputes(text)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_list_bookings(text,text,date,date,integer,integer)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_list_buyer_deliveries(uuid)` | definer | no direct writes | staff role | package | SAFE | signed-in → signed-in |
| `admin_list_chat_reports(text)` | definer | audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_list_claims(text,integer,integer)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_list_fee_limits()` | definer | no direct writes | staff role (inner function) | admin | SAFE | signed-in → signed-in |
| `admin_list_inspection_reviews()` | definer | no direct writes | staff role (inner function) | admin | SAFE | signed-in → signed-in |
| `admin_list_my_roles()` | definer | no direct writes | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_list_notifications(integer,integer,boolean,text,text)` | definer | no direct writes | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_list_payment_flags()` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_list_payments(text,integer,integer)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_list_payouts(text,integer,integer)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_list_price_cases()` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_list_release_queue(text)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_list_requests(text,text,text,text,date,date,boolean,boolean,integer,text,text,text,integer,integer)` | definer | no direct writes | staff role | package | SAFE | signed-in → signed-in |
| `admin_list_support_cases(text)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_list_usage_events(uuid,text,integer)` | definer | no direct writes | staff role | admin | SAFE | anon, signed-in → signed-in |
| `admin_list_usage_users(text)` | definer | no direct writes | staff role | admin | SAFE | anon, signed-in → signed-in |
| `admin_list_users(text)` | definer | no direct writes | staff role | admin | SAFE | anon, signed-in → signed-in |
| `admin_list_vendor_documents(uuid)` | definer | audit_log | staff role, session user | package | SAFE | signed-in → signed-in |
| `admin_list_vendors(text,text,text,text,integer)` | definer | no direct writes | staff role | package | SAFE | signed-in → signed-in |
| `admin_list_visit_cases(text)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_loop_funnel(timestamp with time zone,timestamp with time zone)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_loop_health()` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_mark_all_notifications_read()` | definer | admin_notification_reads | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_mark_notification_read(uuid)` | definer | admin_notification_reads | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_message_request_buyer(uuid,text)` | definer | messages, conversations, notifications | staff role | package | SAFE | signed-in → signed-in |
| `admin_moderation_decide(uuid,text)` | definer | audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_moderation_queue()` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_moderator_overview()` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_nudge_request_vendors(uuid,text)` | definer | mission_candidates, request_matches | staff role | package | SAFE | signed-in → signed-in |
| `admin_open_vendor_document(text)` | definer | audit_log | staff role, session user | package | SAFE | signed-in → signed-in |
| `admin_ops_summary(integer)` | definer | no direct writes | staff role | package | SAFE | signed-in → signed-in |
| `admin_override_skip_inspection(uuid,text)` | definer | bookings, audit_log | staff role, session user | none in code | SAFE | signed-in → signed-in |
| `admin_override_visit_photo(uuid,text)` | definer | visit_photo_exceptions, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_payout_reconciliation(text)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_reassign_inspection(uuid,uuid,text)` | definer | inspection_bookings, inspection_events, notifications | staff role | package | SAFE | signed-in → signed-in |
| `admin_recent_document_view(text)` | definer | no direct writes | staff role, session user | policy | SAFE | signed-in → signed-in |
| `admin_record_payout_settlement(uuid,integer)` | definer | audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_release_payout(uuid,text)` | definer | payouts, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_release_verified_phone(uuid,text)` | definer | verified_phones, profiles, whatsapp_identities, vendor_whatsapp_links +1 | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_request_chat(uuid)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_request_lifecycle(uuid)` | definer | no direct writes | none found | package | NEEDS A CHECK | signed-in → signed-in |
| `admin_request_outreach_timeline(uuid)` | definer | no direct writes | staff role | package | SAFE | signed-in → signed-in |
| `admin_request_quote_list_json(uuid,uuid)` | definer | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `admin_rescan_visit_photo(uuid)` | definer | visit_safety_checks, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_reset_buyer_request_usage(uuid,text)` | definer | no direct writes | none found | none in code | SAFE | signed-in → signed-in |
| `admin_reset_usage(uuid,text,text[],text)` | definer | usage_events, whatsapp_identities, audit_log | staff role, session user | admin, SQL | SAFE | signed-in → signed-in |
| `admin_resize_request_search(uuid,text,integer,text)` | definer | missions | staff role | package | SAFE | signed-in → signed-in |
| `admin_resolve_booking_dispute(uuid,text,integer,text)` | definer | claims, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_resolve_claim(uuid,text,text,integer)` | definer | notifications | staff role, session user (inner function) | admin | SAFE | signed-in → signed-in |
| `admin_resolve_identity_check(uuid,text,text)` | definer | vendor_profiles, audit_log | staff role, session user | package | SAFE | signed-in → signed-in |
| `admin_resolve_price_case(uuid,text,text)` | definer | job_price_cases, payouts, goodwill_entries, bookings +1 | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_resolve_visit_case(uuid,text,integer,text,boolean)` | definer | payouts | session user | admin, SQL | SAFE | signed-in → signed-in |
| `admin_retry_payout(uuid)` | definer | payouts, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_reveal_guarantor_phone(uuid,text)` | definer | audit_log | staff role, session user | package | SAFE | signed-in → signed-in |
| `admin_revenue_report(text,date,date)` | definer | no direct writes | staff role | none in code | SAFE | PUBLIC, anon, signed-in → signed-in |
| `admin_review_noshow(uuid,text,text)` | definer | bookings, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_review_vendor(uuid,text,text,text,text,text[])` | definer | vendor_profiles, user_roles, vendor_review_checks, audit_log | staff role, session user | package | SAFE | signed-in → signed-in |
| `admin_review_visit_photo(uuid,text,boolean)` | definer | visit_safety_checks, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_revoke_credits(uuid,text,integer,text)` | definer | audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_revoke_plan(uuid,text,text)` | definer | subscriptions, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_run_watchdogs()` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_save_desk_settings(text,jsonb,text,integer,integer,text,boolean)` | definer | desk_settings | none found | admin | SAFE | anon, signed-in → signed-in |
| `admin_save_payment_provider_settings(jsonb)` | definer | payment_provider_settings | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_save_sound_settings(boolean,numeric,boolean)` | definer | admin_sound_settings | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_set_agent_caps(jsonb,jsonb)` | definer | app_settings, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_set_agent_kill_switch(boolean,uuid[])` | definer | app_settings, audit_log | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_set_agent_model(text,text,text,integer,integer,numeric,boolean)` | definer | agent_models, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_set_agent_price(text,numeric,numeric,numeric,boolean)` | definer | agent_model_prices, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_set_assist_enabled(boolean)` | definer | app_settings, audit_log | staff role, session user | none in code | SAFE | signed-in → signed-in |
| `admin_set_chat_report_status(uuid,text,text)` | definer | conversation_abuse_reports, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_set_fee_limit(text,text,text,integer,integer)` | definer | catalog_service_rules, inspection_fee_tier_limits, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_set_fee_tier(text,text)` | definer | area_fee_tiers, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_set_inspection_policy(text,text,text,integer,integer,integer,jsonb)` | definer | catalog_service_rules, audit_log | staff role, session user | none in code | SAFE | signed-in → signed-in |
| `admin_set_leads_live(boolean)` | definer | app_settings | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_set_moderator_cap(integer,integer)` | definer | app_settings, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_set_moderator_mode(text)` | definer | app_settings, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_set_reminder_wa_policy(boolean,integer,text)` | definer | booking_policy_settings | staff role | admin | SAFE | signed-in → signed-in |
| `admin_set_ticket_status(uuid,text)` | definer | support_tickets, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_set_unit_costs(jsonb)` | definer | app_settings | staff role | admin | SAFE | anon, signed-in → signed-in |
| `admin_set_user_role_status(uuid,text,text,text)` | definer | user_roles | staff role | admin | SAFE | anon, signed-in → signed-in |
| `admin_set_vendor_check(uuid,text,boolean,text,jsonb)` | definer | vendor_review_checks, audit_log | staff role, session user | package | SAFE | signed-in → signed-in |
| `admin_set_vendor_subaccount(uuid,text)` | definer | no direct writes | staff role | none in code | SAFE | signed-in → signed-in |
| `admin_set_viewing_rules(text,text,boolean,numeric,integer,text)` | definer | catalog_service_rules, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_set_visit_photo_rule(text,text,text)` | definer | catalog_service_rules, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_set_visit_photo_settings(jsonb)` | definer | visit_photo_settings, visit_safety_checks | staff role, session user (inner function) | admin | SAFE | signed-in → signed-in |
| `admin_settle_goodwill(uuid,text,text)` | definer | goodwill_entries, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_sync_whatsapp_template(text,text,text,text,text)` | definer | whatsapp_templates | staff role | none in code | SAFE | anon, signed-in → signed-in |
| `admin_template_health_summary()` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_update_booking_policy(jsonb,text)` | definer | booking_policy_settings, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `admin_update_rate_settings(jsonb,timestamp with time zone,text)` | definer | rate_settings | staff role | admin | SAFE | signed-in → signed-in |
| `admin_vat_report(text,timestamp with time zone,timestamp with time zone)` | definer | no direct writes | staff role | admin | SAFE | PUBLIC, anon, signed-in → signed-in |
| `admin_vat_summary(date,date)` | definer | no direct writes | staff role | none in code | SAFE | PUBLIC, anon, signed-in → signed-in |
| `admin_vendor_template_switches()` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_visit_photo_desk()` | definer | no direct writes | staff role (inner function) | admin | SAFE | signed-in → signed-in |
| `admin_visit_photo_log(text,integer)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `admin_void_credits(uuid,text,integer,text)` | definer | no direct writes | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_whatsapp_assign(uuid,uuid)` | definer | threads, messages, whatsapp_admin_actions | session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_whatsapp_mark_read(uuid,bigint)` | definer | admin_thread_reads | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_whatsapp_note(uuid,text)` | definer | messages, whatsapp_admin_actions | session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_whatsapp_reply(uuid,text)` | definer | messages, whatsapp_outbox, threads, whatsapp_admin_actions | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_whatsapp_resolve(uuid,boolean)` | definer | threads, messages, whatsapp_admin_actions | session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_whatsapp_send_media(uuid,text,text,integer,text,text,text)` | definer | messages, message_media, whatsapp_outbox, threads +2 | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_whatsapp_set_tags(uuid,text[])` | definer | threads, whatsapp_admin_actions | session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_whatsapp_takeover(uuid,boolean,text)` | definer | threads, whatsapp_admin_actions, messages, whatsapp_outbox | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `admin_write_audit(text,text,text,jsonb)` | definer | audit_log | staff role, session user, server role | SQL | SAFE | anon, signed-in → signed-in |
| `agent_assistant_settings()` | definer | no direct writes | none found | SQL | REVOKE | anon, signed-in → server only |
| `agent_circuit_breaker_open()` | definer | no direct writes | none found | edge, SQL | REVOKE | anon, signed-in → server only |
| `agent_circuit_breaker_record(boolean)` | definer | app_settings | staff role, server role | edge | REVOKE | anon, signed-in → server only |
| `agent_circuit_breaker_state()` | definer | no direct writes | none found | SQL | REVOKE | anon, signed-in → server only |
| `agent_format_outbound(text,boolean)` | definer | no direct writes | none found | SQL | REVOKE | anon, signed-in → server only |
| `agent_is_killed(uuid)` | definer | no direct writes | none found | edge, SQL | REVOKE | anon, signed-in → server only |
| `agent_kill_switch_state()` | definer | no direct writes | none found | SQL | REVOKE | anon, signed-in → server only |
| `apply_whatsapp_status_event(text,text,text)` | definer | whatsapp_identities, whatsapp_outbox, messages | none found | none in code | REVOKE | anon, signed-in → server only |
| `assert_ledger_group_balanced(uuid)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `assert_not_self_deal(uuid)` | invoker | no direct writes | none found | none in code | REVOKE | PUBLIC, anon, signed-in → server only |
| `assert_vendor_active(uuid,text)` | definer | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `assist_enabled()` | definer | no direct writes | none found | edge, SQL | REVOKE | signed-in → server only |
| `audit_admin_write()` | definer | trigger; audit_log | server role | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `autopilot_enabled()` | definer | no direct writes | none found | web, edge, SQL | SAFE | signed-in → signed-in |
| `autopilot_present_shortlist(uuid)` | definer | no direct writes | staff role, session user, server role (inner function) | none in code | SAFE | signed-in → signed-in |
| `avatar_queue_counts()` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `avatar_upload_quota(text)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `booking_buyer_accept_job_price(uuid,integer)` | definer | no direct writes | session user | web, SQL | SAFE | signed-in → signed-in |
| `booking_buyer_confirm_job_done(uuid,integer)` | definer | no direct writes | staff role, session user | web, SQL | SAFE | signed-in → signed-in |
| `booking_buyer_counter_job_price(uuid,integer,integer)` | definer | bookings | session user | web, SQL | SAFE | signed-in → signed-in |
| `booking_buyer_decline_job_price(uuid,integer,text)` | definer | no direct writes | session user | web, SQL | SAFE | signed-in → signed-in |
| `booking_buyer_ready(uuid)` | definer | bookings | session user | web, SQL | SAFE | signed-in → signed-in |
| `booking_buyer_remind_price(uuid,integer)` | definer | no direct writes | none found | web | SAFE | signed-in → signed-in |
| `booking_buyer_report_price(uuid,integer,text)` | definer | bookings | none found | web | SAFE | signed-in → signed-in |
| `booking_buyer_request_quote_changes(uuid,integer,text)` | definer | booking_job_quotes, bookings | session user | web | SAFE | signed-in → signed-in |
| `booking_buyer_viewing_result(uuid,integer,text)` | definer | visit_cases, payouts, bookings | session user | web, SQL | SAFE | signed-in → signed-in |
| `booking_caller_role(bookings)` | definer | no direct writes | session user | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `booking_cancel_visit(uuid,integer,text)` | definer | payments | session user | web | SAFE | signed-in → signed-in |
| `booking_cancel(uuid,integer,text)` | definer | no direct writes | staff role, session user | none in code | SAFE | signed-in → signed-in |
| `booking_closure_summary(uuid)` | definer | no direct writes | session user (inner function) | web | SAFE | signed-in → signed-in |
| `booking_dispute(uuid,integer,text)` | definer | claims | staff role, session user | web, SQL | SAFE | signed-in → signed-in |
| `booking_effective_policy(bookings)` | definer | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `booking_events_confirm_notice()` | definer | trigger; buyer_update_deliveries | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `booking_events_queue_wa()` | definer | trigger; booking_wa_queue | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `booking_fee_paid_minor(uuid)` | definer | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `booking_job_quote_guard()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `booking_job_quotes_mark_lead_quoted()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `booking_links(uuid)` | definer | no direct writes | staff role, session user, membership | web | SAFE | signed-in → signed-in |
| `booking_open_chat(uuid)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `booking_propose_new_time(uuid)` | definer | booking_closure_state | session user | web | SAFE | signed-in → signed-in |
| `booking_propose_visit_change(uuid,timestamp with time zone,text)` | definer | booking_visit_changes, bookings | session user | web | SAFE | signed-in → signed-in |
| `booking_request_appeal(uuid,text)` | definer | booking_appeals | session user | web | SAFE | signed-in → signed-in |
| `booking_respond_visit_change(uuid,boolean)` | definer | booking_visit_changes, bookings | session user | web, SQL | SAFE | signed-in → signed-in |
| `booking_set_chat_free(uuid,boolean)` | definer | booking_closure_state | session user | web | SAFE | signed-in → signed-in |
| `booking_set_visit_time(uuid,timestamp with time zone,text)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `booking_stage_for_inspection_state(text,boolean)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `booking_status_for_stage(text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `booking_vendor_arrive(uuid,text)` | definer | no direct writes | session user (inner function) | web, SQL | SAFE | signed-in → signed-in |
| `booking_vendor_mark_job_done(uuid,integer)` | definer | no direct writes | session user (inner function) | web, SQL | SAFE | signed-in → signed-in |
| `booking_vendor_mark_visit_done(uuid,integer)` | definer | no direct writes | session user | web, SQL | SAFE | signed-in → signed-in |
| `booking_vendor_respond_job_counter(uuid,integer,boolean)` | definer | bookings | session user | web, SQL | SAFE | signed-in → signed-in |
| `booking_vendor_send_job_price(uuid,integer,integer,boolean,boolean,text)` | definer | no direct writes | session user (inner function) | SQL | SAFE | signed-in → signed-in |
| `booking_vendor_send_job_quote(uuid,integer,jsonb,text)` | definer | no direct writes | session user (inner function) | web | SAFE | signed-in → signed-in |
| `booking_visit_time_check(timestamp with time zone,integer)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `booking_withdraw_visit_change(uuid)` | definer | booking_visit_changes, bookings | session user | web | SAFE | signed-in → signed-in |
| `bookings_default_stage_plan()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `bookings_payout_gates()` | definer | trigger; payouts | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `bookings_policy_snapshot()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `bookings_stamp_completed_at()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `bookings_vendor_chosen_event()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `bump_whatsapp_media_rate(uuid,integer)` | definer | whatsapp_media_rate | none found | edge | REVOKE | anon, signed-in → server only |
| `buyer_accept_fixed_price(uuid)` | definer | payments, bookings, inspection_bookings | session user | web, SQL | SAFE | signed-in → signed-in |
| `buyer_accept_offer(uuid)` | definer | offers, bookings, missions | session user | none in code | SAFE | signed-in → signed-in |
| `buyer_accept_quote_choice(uuid,integer)` | definer | no direct writes | session user | none in code | SAFE | signed-in → signed-in |
| `buyer_accept_quote(uuid)` | definer | no direct writes | session user | web, SQL | SAFE | signed-in → signed-in |
| `buyer_approve_autopilot_option(uuid,uuid)` | definer | no direct writes | session user (inner function) | none in code | SAFE | signed-in → signed-in |
| `buyer_autopilot_control(uuid,text,uuid)` | definer | no direct writes | session user, membership (inner function) | web | SAFE | signed-in → signed-in |
| `buyer_cancel_request(uuid,text)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `buyer_checkout_quote(uuid,text)` | definer | no direct writes | none found | web | SAFE | signed-in → signed-in |
| `buyer_confirm_autopilot(uuid,jsonb,boolean)` | definer | no direct writes | session user (inner function) | web | SAFE | signed-in → signed-in |
| `buyer_confirm_job_done(uuid)` | definer | bookings | session user | web | SAFE | signed-in → signed-in |
| `buyer_create_request(text,text,jsonb,integer,integer)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `buyer_decide_missing_photo(uuid,text)` | definer | visit_photo_exceptions | session user | web | SAFE | signed-in → signed-in |
| `buyer_decline_fixed_price(uuid)` | definer | bookings | session user | web, SQL | SAFE | signed-in → signed-in |
| `buyer_edit_request(uuid,jsonb)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `buyer_estimate_autopilot_cost(uuid)` | definer | no direct writes | session user | web, SQL | SAFE | anon, signed-in → signed-in |
| `buyer_event_kind_to_milestone(text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `buyer_get_autopilot_status(uuid)` | definer | no direct writes | staff role, session user | web | SAFE | signed-in → signed-in |
| `buyer_get_inspection_booking(uuid)` | definer | no direct writes | staff role, session user | SQL | SAFE | signed-in → signed-in |
| `buyer_get_inspection_for_quote(uuid)` | definer | no direct writes | staff role, session user | web | SAFE | signed-in → signed-in |
| `buyer_get_invoice(uuid)` | definer | no direct writes | staff role, session user | none in code | SAFE | signed-in → signed-in |
| `buyer_get_payment_attempt_tx_ref(uuid,text)` | definer | no direct writes | session user | edge | SAFE | PUBLIC, anon, signed-in → signed-in |
| `buyer_get_request_detail(uuid)` | definer | no direct writes | session user | web | SAFE | PUBLIC, anon, signed-in → signed-in |
| `buyer_get_request(uuid)` | definer | no direct writes | session user, membership (inner function) | web | SAFE | signed-in → signed-in |
| `buyer_include_vendor_again(uuid,uuid)` | definer | request_vendor_exclusions, vendor_leads | session user | web | SAFE | signed-in → signed-in |
| `buyer_initiate_booking_payment(uuid,text)` | definer | no direct writes | session user | SQL | SAFE | signed-in → signed-in |
| `buyer_initiate_inspection_job_payment(uuid,text)` | definer | no direct writes | session user (inner function) | web | SAFE | signed-in → signed-in |
| `buyer_initiate_inspection_payment(uuid,text)` | definer | no direct writes | session user (inner function) | web, SQL | SAFE | signed-in → signed-in |
| `buyer_initiate_plan_payment(text,text)` | definer | payments | session user | web | SAFE | signed-in → signed-in |
| `buyer_list_assist_suggestions(uuid,text)` | definer | no direct writes | staff role, server role | web | SAFE | signed-in → signed-in |
| `buyer_list_claims()` | definer | no direct writes | session user | none in code | SAFE | signed-in → signed-in |
| `buyer_list_notifications(integer,integer)` | definer | no direct writes | session user | none in code | SAFE | signed-in → signed-in |
| `buyer_list_payments()` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `buyer_list_request_timeline(uuid)` | definer | no direct writes | session user (inner function) | web | SAFE | signed-in → signed-in |
| `buyer_list_requests()` | definer | no direct writes | session user, membership (inner function) | web | SAFE | signed-in → signed-in |
| `buyer_mark_all_notifications_read()` | definer | notifications | session user | none in code | SAFE | signed-in → signed-in |
| `buyer_mark_notification_read(uuid)` | definer | notifications | session user | none in code | SAFE | signed-in → signed-in |
| `buyer_milestone_copy_base_pre132(text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `buyer_milestone_copy_base(text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `buyer_milestone_copy(text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `buyer_mute_request(uuid,boolean)` | definer | requests | session user | web | SAFE | signed-in → signed-in |
| `buyer_open_warranty_claim(uuid,text,uuid)` | definer | inspection_bookings, claims | session user | web | SAFE | signed-in → signed-in |
| `buyer_owns_request(uuid,uuid)` | definer | no direct writes | session user, membership | SQL | NEEDS A CHECK | anon, signed-in → server only |
| `buyer_poll_payment_status(uuid)` | definer | no direct writes | session user, membership | web | SAFE | signed-in → signed-in |
| `buyer_reopen_after_close(uuid,boolean)` | definer | request_vendor_exclusions, vendor_leads, request_matches, quotes +2 | session user | web | SAFE | signed-in → signed-in |
| `buyer_reopen_request(uuid)` | definer | requests | session user | web | SAFE | signed-in → signed-in |
| `buyer_request_booking_change(uuid,text,integer)` | definer | booking_change_requests | session user | none in code | SAFE | signed-in → signed-in |
| `buyer_request_more_vendors(uuid)` | definer | request_matches | session user | web | SAFE | signed-in → signed-in |
| `buyer_resolve_assist_suggestion(uuid,text,text,text,text)` | definer | no direct writes | staff role, session user, server role (inner function) | web, edge | SAFE | signed-in → signed-in |
| `buyer_respond_change_request(uuid,boolean)` | definer | booking_extra_work | session user | web, SQL | SAFE | signed-in → signed-in |
| `buyer_respond_visit_photo(uuid,boolean)` | definer | visit_safety_checks | session user | web | SAFE | signed-in → signed-in |
| `buyer_sandbox_complete_payment(uuid)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `buyer_submit_review(uuid,integer,text,uuid)` | definer | reviews | session user | web | SAFE | signed-in → signed-in |
| `buyer_upsert_negotiation_settings(uuid,jsonb)` | definer | requests | session user | SQL | SAFE | anon, signed-in → signed-in |
| `can_upload_case_file(text)` | definer | no direct writes | session user, membership | policy | SAFE | signed-in → signed-in |
| `can_upload_chat_file(text)` | definer | no direct writes | session user, membership | policy | SAFE | signed-in → signed-in |
| `can_upload_visit_photo(text)` | definer | no direct writes | session user, membership | policy | SAFE | signed-in → signed-in |
| `can_view_case_file(text)` | definer | no direct writes | staff role, session user, membership | policy | SAFE | signed-in → signed-in |
| `can_view_chat_file(text)` | definer | no direct writes | membership | policy | SAFE | signed-in → signed-in |
| `can_write_vendor_file(text)` | definer | no direct writes | session user | policy | SAFE | signed-in → signed-in |
| `cancel_payment_invoice(uuid)` | definer | payments | session user | web | SAFE | PUBLIC, anon, signed-in → signed-in |
| `cancel_phone_verification()` | definer | phone_verification_codes | session user | web | SAFE | signed-in → signed-in |
| `catalog_get_published()` | definer | no direct writes | none found | package | SAFE | anon, signed-in → anon, signed-in |
| `catalog_get_version(integer)` | definer | no direct writes | none found | package, SQL | SAFE | anon, signed-in → anon, signed-in |
| `catalog_inspection_rules(text,text)` | definer | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `catalog_p80_current_version_id()` | definer | no direct writes | none found | SQL | REVOKE | anon, signed-in → server only |
| `catalog_published_version()` | definer | no direct writes | none found | package, SQL | SAFE | anon, signed-in → anon, signed-in |
| `catalog_restructure_p62_down()` | definer | vendor_rates, vendor_addons, vendor_services, catalog_restructure_log +1 | none found | none in code | REVOKE | PUBLIC, anon, signed-in → server only |
| `catalog_restructure_p62_up()` | definer | vendor_services, catalog_restructure_log, vendor_rates, vendor_addons | none found | none in code | REVOKE | PUBLIC, anon, signed-in → server only |
| `catalog_version_publish_audit()` | definer | trigger; audit_log | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `chat_attachment_visible(chat_attachments)` | definer | no direct writes | staff role, session user, membership | SQL | REVOKE | signed-in → server only |
| `chat_message_photos(uuid)` | definer | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `chat_start_photo(uuid,text)` | definer | chat_attachments | staff role, session user, membership | web | SAFE | signed-in → signed-in |
| `chat_submit_photo(uuid,text)` | definer | chat_attachments | session user | web | SAFE | signed-in → signed-in |
| `claim_askalert_jobs(integer,integer)` | definer | no direct writes | none found | edge | REVOKE | anon, signed-in → server only |
| `claim_expired_message_media(integer)` | definer | message_media, audit_log | none found | edge | REVOKE | anon, signed-in → server only |
| `claim_whatsapp_identity_for_user(uuid,text)` | definer | whatsapp_identities, whatsapp_buyers, requests, conversation_participants +2 | membership | none in code | REVOKE | anon, signed-in → server only |
| `claim_whatsapp_outbox(integer,integer,text)` | definer | whatsapp_outbox | none found | edge | REVOKE | anon, signed-in → server only |
| `complete_avatar_upload(uuid)` | definer | profile_avatars | session user | web | SAFE | signed-in → signed-in |
| `complete_vendor_document_upload(uuid)` | definer | vendor_documents, audit_log | session user | web | SAFE | signed-in → signed-in |
| `compute_stage_plan(text,boolean)` | invoker | no direct writes | none found | SQL | SAFE | PUBLIC, anon, signed-in → signed-in |
| `compute_staged_fee(integer,jsonb)` | invoker | no direct writes | none found | none in code | REVOKE | PUBLIC, anon, signed-in → server only |
| `compute_vat_split(integer,numeric,boolean)` | invoker | no direct writes | none found | none in code | REVOKE | PUBLIC, anon, signed-in → server only |
| `consume_entitlement_or_raise(uuid,text,text,jsonb,text)` | definer | no direct writes | server role | SQL | REVOKE | signed-in → server only |
| `consume_entitlement(uuid,text,text,jsonb,text)` | definer | entitlement_consumptions, usage_events | staff role, session user, server role | web, edge, SQL | SAFE | signed-in → signed-in |
| `conversation_attach_thread_message(uuid,uuid,uuid)` | definer | no direct writes | staff role, session user, membership, server role (inner function) | edge | REVOKE | signed-in → server only |
| `conversation_backfill_from_threads()` | definer | channel_bindings, messages | none found | none in code | REVOKE | anon, signed-in → server only |
| `conversation_ensure_buyer_concierge(uuid)` | definer | conversations, conversation_participants | staff role, session user, membership, server role | edge, SQL | REVOKE | anon, signed-in → server only |
| `conversation_ensure_buyer_vendor(uuid,uuid)` | definer | conversations, conversation_participants | staff role, session user, membership, server role | web, SQL | SAFE | anon, signed-in → signed-in |
| `conversation_get_messages(uuid,bigint)` | definer | no direct writes | membership | web | SAFE | anon, signed-in → signed-in |
| `conversation_handback(uuid)` | definer | conversations, threads, messages | staff role | none in code | REVOKE | anon, signed-in → server only |
| `conversation_hub_for_whatsapp_thread(uuid)` | definer | no direct writes | none found | SQL | REVOKE | anon, signed-in → server only |
| `conversation_hub_mask_body(text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `conversation_list_for_me()` | definer | no direct writes | staff role, session user, membership | web | SAFE | anon, signed-in → signed-in |
| `conversation_mark_read(uuid,bigint)` | definer | conversation_participants | session user, membership | web | SAFE | anon, signed-in → signed-in |
| `conversation_relay_rate_ok(uuid)` | definer | no direct writes | membership | SQL | REVOKE | signed-in → server only |
| `conversation_repartition_thread_by_request(uuid)` | definer | messages | staff role, session user, server role | none in code | REVOKE | anon, signed-in → server only |
| `conversation_report_abuse(uuid,text,uuid,text)` | definer | conversation_abuse_reports | session user, membership | web | SAFE | signed-in → signed-in |
| `conversation_route_inbound(uuid,text,uuid,jsonb)` | definer | no direct writes | server role | none in code | REVOKE | anon, signed-in → server only |
| `conversation_send(uuid,text,text,text)` | definer | no direct writes | session user, membership | web, SQL | SAFE | signed-in → signed-in |
| `conversation_sync_owned_request_concierges(uuid)` | definer | no direct writes | staff role, session user, membership, server role | SQL | REVOKE | anon, signed-in → server only |
| `conversation_sync_thread_messages(uuid)` | definer | messages | staff role, server role | edge, SQL | REVOKE | anon, signed-in → server only |
| `conversation_takeover(uuid)` | definer | conversations, threads, messages | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `conversation_user_is_participant(uuid,uuid)` | definer | no direct writes | staff role, session user, membership | policy, SQL | NEEDS A CHECK | anon, signed-in → signed-in |
| `conversation_whatsapp_thread_id(uuid)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `create_booking_payment(uuid,text,text)` | definer | payments | session user | web, SQL | SAFE | signed-in → signed-in |
| `create_payment_invoice(text,jsonb,text)` | definer | payments | session user | web | SAFE | signed-in → signed-in |
| `create_vendor_lead(uuid,uuid,text,jsonb,uuid,uuid,timestamp with time zone)` | definer | vendor_leads | none found | SQL | REVOKE | anon, signed-in → server only |
| `create_whatsapp_claim_token(uuid,text,uuid)` | definer | whatsapp_claim_tokens | none found | edge | REVOKE | anon, signed-in → server only |
| `credit_ledger_apply(uuid,text,text,integer,text,text,uuid,jsonb)` | definer | credit_wallets, credit_ledger, credit_transactions | none found | SQL | REVOKE | signed-in → server only |
| `decide_avatar(uuid,text,text,text)` | definer | profile_avatars, profiles, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `desk_assert_can_mutate()` | definer | no direct writes | staff role, session user | SQL | SAFE | anon, signed-in → signed-in |
| `desk_check_sla()` | definer | desk_settings, desk_escalation_emails, desk_away_sends, whatsapp_outbox | none found | edge, cron | REVOKE | anon, signed-in → server only |
| `desk_day_bounds(jsonb,integer)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `desk_hours_valid(jsonb)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `desk_is_open(timestamp with time zone,text,jsonb)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `desk_local_minutes(timestamp with time zone,text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `desk_mark_escalation_sent(uuid,text)` | definer | desk_escalation_emails | server role | edge | SAFE | anon, signed-in → signed-in |
| `desk_mask_text(text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `desk_next_opening_label(timestamp with time zone,text,jsonb)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `desk_notify_human_action()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `desk_notify_inbound_message()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `desk_notify_thread_change()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `desk_pending_escalation_emails()` | definer | no direct writes | server role | edge | REVOKE | anon, signed-in → server only |
| `desk_poll(bigint,bigint,uuid,integer)` | definer | no direct writes | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `desk_thread_media(uuid)` | definer | no direct writes | staff role | admin | SAFE | anon, signed-in → signed-in |
| `desk_thread_messages(uuid,integer,bigint)` | definer | no direct writes | staff role | admin | SAFE | anon, signed-in → signed-in |
| `display_label(text)` | invoker | no direct writes | none found | SQL | SAFE | PUBLIC, anon, signed-in → signed-in |
| `enqueue_job(jsonb)` | definer | job_dead_letters | none found | edge, SQL | REVOKE | anon, signed-in → server only |
| `ensure_credit_wallet(uuid,text)` | definer | credit_wallets | none found | SQL | REVOKE | signed-in → server only |
| `ensure_plan_assignment(uuid,text)` | definer | subscriptions | none found | SQL | REVOKE | signed-in → server only |
| `entitlement_credit_cost(text)` | definer | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `entitlement_unit_cost(text)` | definer | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `expire_missions(integer)` | definer | no direct writes | none found | SQL | REVOKE | anon, signed-in → server only |
| `expire_stale_invoices()` | definer | payments | none found | cron | REVOKE | PUBLIC, anon, signed-in → server only |
| `format_naira_minor(integer)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `generate_check_in_code(text)` | invoker | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `geo_covers_location_slug(text,text)` | definer | no direct writes | none found | SQL | REVOKE | anon, signed-in → server only |
| `geo_get_published()` | definer | no direct writes | none found | package | SAFE | anon, signed-in → anon, signed-in |
| `geo_get_version(integer)` | definer | no direct writes | none found | package, SQL | SAFE | anon, signed-in → anon, signed-in |
| `geo_published_version()` | definer | no direct writes | none found | package, SQL | SAFE | anon, signed-in → anon, signed-in |
| `get_active_rate_settings()` | definer | no direct writes | none found | admin, SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `get_app_setting(text)` | definer | no direct writes | none found | web, admin, SQL | NEEDS A CHECK | PUBLIC, anon, signed-in → signed-in |
| `get_booking_payment_summary(uuid,text)` | definer | no direct writes | staff role, session user (inner function) | none in code | REVOKE | signed-in → server only |
| `get_booking_plan(uuid)` | definer | no direct writes | none found | web, SQL | SAFE | signed-in → signed-in |
| `get_booking_policy_settings()` | definer | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `get_booking_refund_rules()` | definer | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `get_booking_vendor_card(uuid)` | definer | no direct writes | staff role, session user | web | SAFE | signed-in → signed-in |
| `get_buyer_invoice(uuid)` | definer | no direct writes | staff role, session user | none in code | REVOKE | PUBLIC, anon, signed-in → server only |
| `get_my_plan_state(text)` | definer | no direct writes | session user | web, SQL | SAFE | signed-in → signed-in |
| `get_my_profile_avatar(text)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `get_next_credit_note_number(integer)` | definer | invoice_sequences | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `get_next_invoice_number(integer)` | definer | invoice_sequences | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `get_next_pay_number()` | definer | pay_sequences | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `get_notification_prefs(text)` | definer | no direct writes | session user | web, SQL | SAFE | signed-in → signed-in |
| `get_payment_invoice(uuid)` | definer | no direct writes | none found | web | SAFE | signed-in → signed-in |
| `get_payment_receipt(uuid)` | definer | no direct writes | staff role, session user | none in code | REVOKE | signed-in → server only |
| `get_plan_state_for_user(uuid,text)` | definer | no direct writes | staff role, server role | admin, edge | SAFE | signed-in → signed-in |
| `get_profile_avatar(uuid,uuid)` | definer | no direct writes | session user | web | NEEDS A CHECK | anon, signed-in → signed-in |
| `get_quote_card(uuid)` | definer | no direct writes | staff role, session user | web | SAFE | signed-in → signed-in |
| `get_request_abuse_limits()` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `get_request_booking_id(uuid)` | definer | no direct writes | staff role, session user | web | SAFE | signed-in → signed-in |
| `get_vendor_earnings_statement(uuid,timestamp with time zone,timestamp with time zone)` | definer | no direct writes | staff role, session user | none in code | REVOKE | PUBLIC, anon, signed-in → server only |
| `get_vendor_payout_detail(uuid)` | definer | no direct writes | staff role, session user | none in code | REVOKE | PUBLIC, anon, signed-in → server only |
| `get_visit_check(uuid)` | definer | no direct writes | staff role, session user (inner function) | web, SQL | SAFE | signed-in → signed-in |
| `get_whatsapp_first_contact_settings()` | definer | no direct writes | none found | admin, edge, SQL | NEEDS A CHECK | anon, signed-in → signed-in |
| `global_switch_audit_append_only()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `handle_new_user()` | definer | trigger; profiles, user_roles, user_settings | staff role | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `has_admin_role(text[])` | definer | no direct writes | staff role, session user | policy, SQL | SAFE | signed-in → signed-in |
| `hold_message_media_for_claim(uuid,boolean)` | definer | message_media, audit_log | none found | none in code | REVOKE | anon, signed-in → server only |
| `hub_list_conversations(text)` | definer | no direct writes | staff role, session user, membership | web | SAFE | signed-in → signed-in |
| `hub_mark_read(uuid,text)` | definer | conversation_reads | session user, membership | web | SAFE | signed-in → signed-in |
| `hub_unread_total(text)` | definer | no direct writes | session user, membership | web | SAFE | signed-in → signed-in |
| `inspect_whatsapp_claim_token(text)` | definer | no direct writes | session user | web | SAFE | anon, signed-in → anon, signed-in |
| `inspection_apply_event(uuid,text,text,jsonb)` | definer | inspection_bookings, inspection_events | session user | web | SAFE | signed-in → signed-in |
| `inspection_booking_take_offer_time()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `inspection_bookings_after_insert()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `inspection_bookings_after_update()` | definer | trigger; bookings | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `invoke_process_jobs_cron()` | definer | no direct writes | none found | cron, SQL | REVOKE | anon, signed-in → server only |
| `is_admin()` | definer | no direct writes | staff role, session user | policy, SQL | SAFE | PUBLIC, anon, signed-in → signed-in |
| `is_own_vendor_user(uuid)` | invoker | no direct writes | session user | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `is_phone_taken(text,uuid)` | definer | phone_lookup_events | session user | web | SAFE | anon, signed-in → anon, signed-in |
| `is_service_role()` | invoker | no direct writes | server role | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `kick_process_jobs()` | definer | no direct writes | staff role, server role | none in code | REVOKE | anon, signed-in → server only |
| `ledger_entries_immutable()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `link_thread_photos_to_request(uuid,uuid,integer)` | definer | request_media, message_media | none found | edge | REVOKE | anon, signed-in → server only |
| `list_avatar_queue(text,integer)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `list_my_support_cases(text)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `lock_whatsapp_identity(uuid)` | definer | no direct writes | none found | edge | REVOKE | anon, signed-in → server only |
| `looks_like_payment_request(text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `mark_message_media_purged(uuid[])` | definer | message_media | none found | edge | REVOKE | anon, signed-in → server only |
| `mark_vendor_lead_status(uuid,text,jsonb)` | definer | vendor_leads | none found | none in code | REVOKE | anon, signed-in → server only |
| `messages_assign_seq()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `messages_keep_vendor_mode_out_of_buyer_chat()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `missions_follow_lifecycle()` | definer | trigger; requests | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `moderation_can_see(uuid,text,text)` | definer | no direct writes | staff role, session user, membership | policy, SQL | SAFE | signed-in → signed-in |
| `moderation_due_at(timestamp with time zone)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `moderation_mask_by_rules(text)` | definer | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `moderation_sender_notice(text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `money_direct_split(integer,numeric,integer,text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `money_inspection_fee_split(integer,numeric,integer)` | invoker | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `my_staff_avatar()` | definer | no direct writes | staff role, session user | admin | SAFE | signed-in → signed-in |
| `negotiation_agree_deal(uuid)` | definer | negotiation_sessions, negotiation_events, deals | session user | SQL | SAFE | anon, signed-in → signed-in |
| `negotiation_list_for_request(uuid)` | definer | no direct writes | staff role, session user | none in code | SAFE | anon, signed-in → signed-in |
| `negotiation_propose_counter(uuid,uuid,integer,text,boolean)` | definer | negotiation_sessions, negotiation_events, agent_decisions | staff role, session user, membership, server role | SQL | SAFE | anon, signed-in → signed-in |
| `negotiation_record_vendor_revision(uuid,integer)` | definer | negotiation_sessions, negotiation_events | staff role, server role | none in code | REVOKE | anon, signed-in → server only |
| `normalize_phone_e164(text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `normalize_web_link(text)` | invoker | no direct writes | none found | SQL | SAFE | PUBLIC, anon, signed-in → signed-in |
| `notices_display_label()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `notification_deep_link(text,text,jsonb)` | invoker | no direct writes | none found | SQL | SAFE | PUBLIC, anon, signed-in → signed-in |
| `notification_fixed_link(text,jsonb)` | invoker | no direct writes | none found | SQL | SAFE | PUBLIC, anon, signed-in → signed-in |
| `notification_group_for(text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `notification_list(text,integer,integer)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `notification_mark_all_read(text)` | definer | notifications | session user | web | SAFE | signed-in → signed-in |
| `notification_mark_read(uuid)` | definer | notifications | session user | web | SAFE | signed-in → signed-in |
| `notification_unread(text)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `notifications_fix_link()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `notifications_normalize_link()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `notifications_set_mode()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `notify_admins_buyer_reply()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `notify_admins(text,text,text,text,text,text,text,text,text,text,uuid,timestamp with time zone)` | definer | admin_notifications | none found | edge, SQL | REVOKE | anon, signed-in → server only |
| `notify(text,text,text,jsonb,text,text,text,text)` | definer | notifications | none found | edge, SQL | REVOKE | signed-in → server only |
| `ops_requeue_buyer_deliveries(boolean)` | definer | buyer_update_deliveries | staff role, server role | none in code | SAFE | signed-in → signed-in |
| `ops_requeue_unknown_type_dead_letters(text[],boolean)` | definer | no direct writes | staff role, server role | none in code | SAFE | signed-in → signed-in |
| `owns_vendor_folder(text)` | definer | no direct writes | session user, membership | policy | SAFE | signed-in → signed-in |
| `payment_mode_public()` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `payments_block_plain_booking_purpose()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `payouts_choose_method()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `payouts_notify_paused()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `phone_verification_status()` | definer | phone_verification_codes | session user | web | SAFE | signed-in → signed-in |
| `plan_features_for_subscription(subscriptions)` | definer | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `plan_limits_for_subscription(subscriptions)` | definer | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `prepare_payment_attempt(uuid)` | definer | no direct writes | none found | edge | SAFE | signed-in → signed-in |
| `presence_checks_required(text,text)` | definer | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `process_askalert_job_batch(integer,integer)` | definer | job_dead_letters | none found | edge | REVOKE | anon, signed-in → server only |
| `process_mission_job(jsonb)` | definer | mission_candidates | none found | edge, SQL | REVOKE | anon, signed-in → server only |
| `public_staged_wording_enabled()` | definer | no direct writes | none found | web | SAFE | anon, signed-in → anon, signed-in |
| `purge_webhook_event_payloads(integer)` | definer | webhook_events | none found | cron | REVOKE | anon, signed-in → server only |
| `purpose_config(text)` | definer | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `quote_card(quotes)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `quote_service_slug(uuid,uuid)` | definer | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `quotes_clean_lines()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `quotes_mark_lead_quoted()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `quotes_require_visit_time()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `quotes_validate_type()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `record_collection_fee(uuid,integer,text)` | definer | processor_fees, ledger_entries | none found | none in code | REVOKE | PUBLIC, anon, signed-in → server only |
| `record_db_size()` | definer | db_size_snapshots | none found | cron | REVOKE | anon, signed-in → server only |
| `record_payout_fee(uuid,integer,text,text)` | definer | processor_fees, ledger_entries | none found | none in code | REVOKE | PUBLIC, anon, signed-in → server only |
| `redeem_whatsapp_claim_token(text)` | definer | verified_phones, profiles, notifications, whatsapp_identities +3 | session user | web | SAFE | anon, signed-in → signed-in |
| `refund_booking_payment(uuid,text,text,integer)` | definer | refund_requests, payouts | staff role, session user | edge, SQL | SAFE | signed-in → signed-in |
| `remove_push_subscription(text)` | definer | push_subscriptions | session user | web | SAFE | signed-in → signed-in |
| `renew_expired_payment(uuid)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `report_catalog_surface(text,integer,integer)` | definer | catalog_surface_reports | none found | package | SAFE | anon, signed-in → anon, signed-in |
| `request_abuse_limits()` | definer | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `request_account_deletion(text)` | definer | profiles, audit_log | session user | web | SAFE | PUBLIC, anon, signed-in → signed-in |
| `request_avatar_upload(text)` | definer | profile_avatars | session user | web | SAFE | signed-in → signed-in |
| `request_build_shortlist(uuid)` | definer | no direct writes | staff role, session user, server role | SQL | REVOKE | anon, signed-in → server only |
| `request_compute_instant_quote(uuid,text,integer)` | definer | no direct writes | none found | SQL | REVOKE | anon, signed-in → server only |
| `request_count_open_quotes(uuid)` | definer | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `request_events_buyer_fanout()` | definer | trigger; buyer_update_deliveries | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `request_events_no_change()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `request_events_one_payment_due()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `request_is_owned_by_me(uuid)` | definer | no direct writes | session user | policy | SAFE | signed-in → signed-in |
| `request_lifecycle_from_mission(mission_status)` | invoker | no direct writes | none found | package, SQL | SAFE | PUBLIC, anon, signed-in → signed-in |
| `request_log_unmet_demand(uuid,integer,integer)` | definer | unmet_demand | none found | SQL | REVOKE | anon, signed-in → server only |
| `request_p81_minor(jsonb)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `request_phone_verification(text)` | definer | phone_verification_codes, profiles | session user | web | SAFE | signed-in → signed-in |
| `request_sanitize_lead_payload(jsonb)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `request_skip_inspection(uuid,text)` | definer | bookings | session user | web, SQL | SAFE | signed-in → signed-in |
| `request_vendor_document_rescan(uuid)` | definer | vendor_documents, audit_log | staff role, session user | none in code | REVOKE | signed-in → server only |
| `requests_claim_buyer_key()` | definer | trigger; request_idempotency | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `requests_fill_buyer_from_identity()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `requests_fill_summary()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `requests_hide_budget_figure()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `requests_lifecycle_guard()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `requests_lifecycle_record()` | definer | trigger; no direct writes | session user | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `resolve_deep_link(text,text,text,text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `resolve_request_buyer_user_id(uuid,uuid)` | definer | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `respond_skip_inspection(uuid,boolean)` | definer | bookings | session user | web, SQL | SAFE | signed-in → signed-in |
| `reviews_notify_vendor()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `run_message_retention()` | definer | messages | none found | cron | REVOKE | anon, signed-in → server only |
| `sandbox_complete_plan_purchase(text,text)` | definer | subscriptions | session user | web | SAFE | signed-in → signed-in |
| `save_push_subscription(text,jsonb,text)` | definer | push_subscriptions | session user | web | SAFE | signed-in → signed-in |
| `save_vendor_guarantor(text,text,text)` | definer | vendor_profiles | session user | web | SAFE | signed-in → signed-in |
| `save_vendor_identity_number(text,text)` | definer | vendor_profiles | session user | web | SAFE | signed-in → signed-in |
| `set_app_setting(text,text)` | definer | app_settings | staff role, session user | admin | SAFE | PUBLIC, anon, signed-in → signed-in |
| `set_my_staff_avatar(text)` | definer | profiles | staff role, session user | admin | SAFE | signed-in → signed-in |
| `set_notification_pref(text,text,text,boolean)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `set_notification_setting(text,jsonb)` | definer | app_settings, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `set_presence_checks(text,text,boolean)` | definer | catalog_category_rules, catalog_service_rules, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `set_push_events_enabled(boolean)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `set_quiet_hours_switch(text,boolean)` | definer | buyer_update_deliveries, vendor_status_emails | staff role | admin | SAFE | signed-in → signed-in |
| `set_request_abuse_limits(integer,integer)` | definer | app_settings, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `set_staged_wording(boolean)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `set_updated_at()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `set_vendor_whatsapp_alerts(boolean)` | definer | vendor_whatsapp_links, consents | session user | web | SAFE | signed-in → signed-in |
| `set_verification_setting(text,jsonb)` | definer | app_settings, audit_log | staff role, session user | admin | SAFE | signed-in → signed-in |
| `set_wa_vendor_template_approved(text,boolean)` | definer | no direct writes | staff role | admin | SAFE | signed-in → signed-in |
| `set_whatsapp_first_contact_settings(integer,jsonb)` | definer | app_settings, audit_log | staff role, session user | admin | SAFE | anon, signed-in → signed-in |
| `set_whatsapp_marketing_optin(boolean)` | definer | whatsapp_marketing_consents | session user | web | SAFE | signed-in → signed-in |
| `split_payment(integer,text,jsonb,integer,integer)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `submit_support_case(text,text,uuid,text,text,text)` | definer | support_tickets, claims, payouts | session user | web | SAFE | signed-in → signed-in |
| `submit_vendor_profile()` | definer | vendor_profiles, audit_log | session user | web | SAFE | signed-in → signed-in |
| `support_case_reply(text,uuid,text)` | definer | case_messages, claims, support_tickets | staff role, session user | web, admin, edge | SAFE | signed-in → signed-in |
| `support_options(text)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `support_start_photo(text,uuid,text)` | definer | case_attachments | session user | web | SAFE | signed-in → signed-in |
| `support_submit_photo(uuid)` | definer | case_attachments | session user | web | SAFE | signed-in → signed-in |
| `threads_bump_desk_seq()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `threads_reopen_on_inbound()` | definer | trigger; threads | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `transition_mission(uuid,mission_status,text)` | definer | missions | none found | SQL | REVOKE | anon, signed-in → server only |
| `trg_avatar_needs_review_notify()` | definer | trigger; admin_notifications | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `unlock_whatsapp_identity(uuid)` | definer | no direct writes | none found | edge | REVOKE | anon, signed-in → server only |
| `upsert_catalog_gap(text,jsonb,text,uuid)` | definer | catalog_gaps | none found | edge | REVOKE | anon, signed-in → server only |
| `usage_count_for_meter(uuid,text,text,timestamp with time zone)` | definer | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `vendor_ask_question(uuid,uuid,text)` | definer | no direct writes | staff role, session user, server role (inner function) | web | SAFE | signed-in → signed-in |
| `vendor_bank_report_not_me()` | definer | vendor_bank_accounts, audit_log | session user | web | SAFE | signed-in → signed-in |
| `vendor_bank_state()` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `vendor_cancel_change_request(uuid)` | definer | booking_extra_work | session user | web, SQL | SAFE | signed-in → signed-in |
| `vendor_covers_request_area(text[],text)` | definer | no direct writes | none found | SQL | REVOKE | anon, signed-in → server only |
| `vendor_dashboard_stats()` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `vendor_decline_lead(uuid,text)` | definer | vendor_leads, request_matches | session user | web | SAFE | signed-in → signed-in |
| `vendor_document_approval_blockers(uuid)` | definer | no direct writes | staff role, server role | SQL | REVOKE | signed-in → server only |
| `vendor_event_email_kind(text,text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `vendor_get_lead(uuid)` | definer | no direct writes | session user (inner function) | web | SAFE | signed-in → signed-in |
| `vendor_lead_booking(uuid)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `vendor_lead_open_chat(uuid)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `vendor_leads_strip_budget()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `vendor_list_bookings()` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `vendor_list_earnings()` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `vendor_list_leads()` | definer | no direct writes | session user (inner function) | web | SAFE | signed-in → signed-in |
| `vendor_mark_booking_completed(uuid)` | definer | bookings, vendor_slot_holds | session user | web | SAFE | signed-in → signed-in |
| `vendor_payout_details_keep_confirmed()` | definer | trigger; no direct writes | staff role, server role | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `vendor_profile_missing_fields(vendor_profiles)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `vendor_profiles_guard_subaccount()` | definer | trigger; no direct writes | staff role, server role | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `vendor_profiles_guard()` | definer | trigger; no direct writes | staff role, server role | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `vendor_profiles_review_items_reset()` | invoker | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `vendor_request_change(uuid,integer,text,text)` | definer | booking_extra_work | session user | web, SQL | SAFE | signed-in → signed-in |
| `vendor_requirements_met(uuid)` | definer | no direct writes | staff role, session user, server role | SQL | REVOKE | signed-in → server only |
| `vendor_resolve_booking_change(uuid,text,text)` | definer | booking_change_requests, bookings | session user | none in code | SAFE | signed-in → signed-in |
| `vendor_review_open_checks(uuid)` | definer | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `vendor_review_required_checks(uuid)` | definer | no direct writes | staff role, server role | SQL | SAFE | signed-in → signed-in |
| `vendor_revise_quote(uuid,integer,jsonb,text,text)` | definer | quotes | session user (inner function) | web | SAFE | signed-in → signed-in |
| `vendor_safe_json(jsonb)` | invoker | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `vendor_safe_text(text)` | invoker | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `vendor_scanner_configured()` | definer | no direct writes | none found | SQL | REVOKE | signed-in → server only |
| `vendor_schedule_booking(uuid,timestamp with time zone,text)` | definer | bookings | session user | web | SAFE | signed-in → signed-in |
| `vendor_send_fixed_price(uuid,integer,jsonb)` | definer | bookings | session user | web, SQL | SAFE | signed-in → signed-in |
| `vendor_send_quote_internal(uuid,text,integer,jsonb,text,uuid,integer,text,uuid)` | definer | quotes, quote_revisions, offers, vendor_leads +2 | session user | SQL | REVOKE | anon, signed-in → server only |
| `vendor_send_quote(uuid,text,integer,jsonb,text,uuid,integer,text)` | definer | no direct writes | session user | web | SAFE | signed-in → signed-in |
| `vendor_start_booking(uuid)` | definer | no direct writes | session user | web, SQL | SAFE | signed-in → signed-in |
| `vendor_start_change_work(uuid)` | definer | booking_extra_work | session user | none in code | SAFE | signed-in → signed-in |
| `vendor_start_visit_photo(uuid,text,boolean,boolean)` | definer | visit_safety_checks | session user | web | SAFE | signed-in → signed-in |
| `vendor_status_notify()` | definer | trigger; notifications, vendor_status_emails | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `vendor_step_for_item(text)` | invoker | no direct writes | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `vendor_submit_visit_photo(uuid)` | definer | visit_safety_checks | session user | web | SAFE | signed-in → signed-in |
| `vendor_whatsapp_confirm_link(text,uuid)` | definer | vendor_whatsapp_links, vendor_whatsapp_link_codes, audit_log | none found | none in code | REVOKE | anon, signed-in → server only |
| `vendor_whatsapp_set_alerts_paused(boolean)` | definer | vendor_whatsapp_links | session user | none in code | REVOKE | anon, signed-in → server only |
| `vendor_whatsapp_start_link(text)` | definer | vendor_whatsapp_link_codes, audit_log | session user | none in code | REVOKE | anon, signed-in → server only |
| `vendor_withdraw_quote(uuid)` | definer | quotes, offers, vendor_leads | session user | web | SAFE | signed-in → signed-in |
| `visit_photo_view(uuid)` | definer | audit_log | staff role, session user | edge | SAFE | signed-in → signed-in |
| `whatsapp_active_chat_on_delivery()` | definer | trigger; whatsapp_active_chat | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `whatsapp_fail_reason(text)` | invoker | no direct writes | none found | none in code | REVOKE | PUBLIC, anon, signed-in → server only |
| `whatsapp_outbox_lead_delivery_sync()` | definer | trigger; no direct writes | none found | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `whatsapp_outbox_shape()` | definer | trigger; no direct writes | membership | trigger | REVOKE | PUBLIC, anon, signed-in → server only |
| `write_plan_payment_ledger_group(uuid)` | definer | ledger_entries | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |
| `write_refund_ledger_group(uuid,uuid,integer,text)` | definer | refunds, ledger_entries | none found | none in code | REVOKE | PUBLIC, anon, signed-in → server only |
| `write_staged_fee_ledger_group(uuid)` | definer | ledger_entries | none found | SQL | REVOKE | PUBLIC, anon, signed-in → server only |

## Tables and views

Policies shown are the ones a browser role can still use after the migrations.

| Table | RLS | Exposure before | Exposure after | Read policies | Write policies | Sensitive columns |
| --- | --- | --- | --- | --- | --- | --- |
| admin_invitations | on | signed-in write | signed-in write | admin_invitations_admin_all: is_admin() | admin_invitations_admin_all: is_admin() | email |
| admin_notification_reads | on | signed-in write | signed-in write | admin_notification_reads_own: (is_admin() AND (admin_id = auth.uid())) | admin_notification_reads_own: (is_admin() AND (admin_id = auth.uid())) | - |
| admin_notifications | on | signed-in read | signed-in read | admin_notifications_admin_select: admin_can_see_notification(audience, audience_role, audience | - | body, dedupe_key |
| admin_self_conversations | view | view, server only | view, server only | - | - | - |
| admin_sound_settings | on | signed-in write | signed-in write | admin_sound_settings_own: (is_admin() AND (admin_id = auth.uid())) | admin_sound_settings_own: (is_admin() AND (admin_id = auth.uid())) | - |
| admin_thread_reads | on | signed-in write | signed-in write | admin_thread_reads_own: (is_admin() AND (admin_id = auth.uid())) | admin_thread_reads_own: (is_admin() AND (admin_id = auth.uid())) | - |
| agent_decisions | on | signed-in read | signed-in read | agent_decisions_admin_select: is_admin() | - | input_tokens, output_tokens |
| agent_model_prices | on | server only | server only | - | - | - |
| agent_models | on | server only | server only | - | - | max_input_tokens, max_output_tokens |
| agent_suggestions | on | signed-in read | signed-in read | agent_suggestions_buyer_select: (buyer_user_id = auth.uid()) | - | draft_body, final_body, input_tokens, output_tokens, trigger_message_id, message_id |
| ai_call_log | on | server only | server only | - | - | input_tokens, output_tokens, cached_tokens, error_code |
| app_runtime_config | on | server only | server only | - | - | key |
| app_settings | on | anonymous read | signed-in read | app_settings_admin_read: is_admin() | - | key |
| area_fee_tiers | on | server only | server only | - | - | - |
| areas | on | anonymous read | anonymous read | areas_public_read: true | - | - |
| audit_log | on | signed-in read | signed-in read | audit_log_admin_select: is_admin() | - | - |
| autopilot_runs | on | signed-in read | signed-in read | autopilot_runs_buyer: (buyer_user_id = auth.uid()); autopilot_runs_admin: is_admin() | - | ceiling_minor, target_minor |
| booking_appeals | on | server only | server only | - | - | - |
| booking_change_requests | on | signed-in read | signed-in read | booking_change_requests_participant_select: ((requested_by = auth.uid()) OR is_admin() OR (EXISTS ( SELE | - | - |
| booking_closure_state | on | server only | server only | - | - | - |
| booking_events | on | signed-in read | signed-in read | booking_events_participant_select: (is_admin() OR (EXISTS ( SELECT 1 FROM bookings b WHERE ((b. | - | event_key, idempotency_key |
| booking_extra_work | on | signed-in read | signed-in read | booking_extra_work_select: (is_admin() OR (EXISTS ( SELECT 1 FROM bookings b WHERE ((b. | - | - |
| booking_job_quotes | on | server only | server only | - | - | - |
| booking_migration_report | on | signed-in read | signed-in read | booking_migration_report_admin: is_admin() | - | - |
| booking_policy_settings | on | signed-in read | signed-in read | booking_policy_settings_read: true | - | review_target_hours |
| booking_visit_changes | on | server only | server only | - | - | - |
| booking_wa_queue | on | server only | server only | - | - | event_key |
| booking_wa_taps | on | server only | server only | - | - | token_hash |
| bookings | on | signed-in read | signed-in read | bookings_party_select: ((buyer_user_id = auth.uid()) OR (vendor_user_id = auth.uid(; bookings_vendor_select: ((buyer_user_id = auth.uid()) OR (vendor_user_id = auth.uid( | - | - |
| budget_scrub86_backup | on | server only | server only | - | - | - |
| buyer_update_deliveries | on | signed-in read | signed-in read | buyer_update_deliveries_buyer_select: ((buyer_user_id = auth.uid()) OR (EXISTS ( SELECT 1 FROM req; buyer_update_deliveries_admin_select: is_admin() | - | body |
| canned_replies | on | signed-in write | signed-in write | canned_replies_admin_all: is_admin() | canned_replies_admin_all: is_admin() | body |
| case_attachments | on | server only | server only | - | - | - |
| case_messages | on | server only | server only | - | - | body |
| catalog_aliases | on | anonymous read | anonymous read | catalog_aliases_public_read: (archived_at IS NULL); catalog_aliases_admin_write: is_admin() | catalog_aliases_admin_write: is_admin() | - |
| catalog_attributes | on | anonymous read | anonymous read | catalog_attributes_public_read: (archived_at IS NULL); catalog_attributes_admin_write: is_admin() | catalog_attributes_admin_write: is_admin() | key |
| catalog_category_rules | on | signed-in read | signed-in read | catalog_category_rules_read: true | - | - |
| catalog_drafts | on | signed-in read | signed-in read | catalog_drafts_admin_read: is_admin() | - | - |
| catalog_gaps | on | signed-in read | signed-in read | catalog_gaps_admin_select: is_admin() | - | - |
| catalog_restructure_log | on | signed-in read | signed-in read | catalog_restructure_log_admin_read: is_admin() | - | migration_key |
| catalog_service_rules | on | signed-in read | signed-in read | catalog_service_rules_read: true | - | - |
| catalog_surface_reports | on | signed-in read | signed-in read | catalog_surface_reports_admin_read: is_admin() | - | - |
| catalog_versions | on | anonymous read | anonymous read | catalog_versions_public_read: ((published_at IS NOT NULL) AND (archived_at IS NULL)); catalog_versions_admin_write: is_admin() | catalog_versions_admin_write: is_admin() | - |
| categories | on | anonymous read | anonymous read | categories_public_read_all: true | - | - |
| category_areas | on | anonymous read | anonymous read | category_areas_public_read_all: true | - | - |
| category_attributes | on | anonymous read | anonymous read | category_attributes_public_read_all: true | - | key |
| category_types | on | anonymous read | anonymous read | category_types_public_read: ((status = 'active'::text) AND (archived_at IS NULL)); category_types_admin_write: is_admin() | category_types_admin_write: is_admin() | - |
| category_versions | on | anonymous read | anonymous read | category_versions_public_read_all: true | - | - |
| channel_bindings | on | signed-in read | signed-in read | channel_bindings_participant_select: conversation_user_is_participant(conversation_id) | - | - |
| channel_outbox | on | server only | server only | - | - | message_id, error_code |
| chat_attachments | on | server only | server only | - | - | message_id |
| chat_payment_flags | on | server only | server only | - | - | message_id |
| claims | on | signed-in write | signed-in write | claims_participant_select: (is_admin() OR ((buyer_user_id = auth.uid()) AND ((booking_i | claims_buyer_insert: ((buyer_user_id = auth.uid()) AND (status = 'open'::text)); claims_admin_update: is_admin() | - |
| consents | on | signed-in write | signed-in write | consents_select_own: (auth.uid() = user_id) | consents_insert_own: (auth.uid() = user_id) | - |
| conversation_abuse_reports | on | signed-in write | signed-in write | conversation_abuse_reports_select_admin: (is_admin() OR (reporter_user_id = auth.uid())) | conversation_abuse_reports_insert: ((reporter_user_id = auth.uid()) AND conversation_user_is_pa | message_id |
| conversation_participants | on | signed-in read | signed-in read | conversation_participants_participant_select: conversation_user_is_participant(conversation_id) | - | participant_key |
| conversation_reads | on | signed-in write | signed-in write | conversation_reads_own: (user_id = auth.uid()) | conversation_reads_own: (user_id = auth.uid()) | - |
| conversation_state | on | signed-in read | signed-in read | conversation_state_admin_select: is_admin() | - | - |
| conversations | on | signed-in read | signed-in read | conversations_participant_select: conversation_user_is_participant(id) | - | - |
| credit_ledger | on | signed-in read | signed-in read | credit_ledger_own_read: (auth.uid() = user_id); credit_ledger_admin_read: is_admin() | - | idempotency_key |
| credit_transactions | on | signed-in read | signed-in read | credit_transactions_own_read: (auth.uid() = user_id) | - | - |
| credit_wallets | on | signed-in read | signed-in read | credit_wallets_own_read: (auth.uid() = user_id) | - | - |
| db_size_snapshots | on | anonymous read | signed-in read | db_size_snapshots_admin_read: is_admin() | - | - |
| deals | on | signed-in read | signed-in read | deals_buyer: (EXISTS ( SELECT 1 FROM requests r WHERE ((r.id = deals.requ; deals_vendor: (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = d; deals_admin: is_admin() | - | - |
| desk_away_sends | on | signed-in read | signed-in read | desk_away_sends_admin_select: is_admin() | - | - |
| desk_escalation_emails | on | signed-in read | signed-in read | desk_escalation_emails_admin_select: is_admin() | - | dedupe_key, to_email, body |
| desk_settings | on | signed-in read | signed-in read | desk_settings_admin_select: is_admin() | - | away_message, operations_email |
| entitlement_consumptions | on | signed-in read | signed-in read | entitlement_consumptions_own_read: (auth.uid() = user_id) | - | idempotency_key |
| geo_drafts | on | signed-in read | signed-in read | geo_drafts_admin_read: is_admin() | - | - |
| geo_nodes | on | anonymous read | anonymous read | geo_nodes_public_read: ((status = 'active'::text) AND (archived_at IS NULL)) | - | - |
| geo_versions | on | signed-in read | signed-in read | geo_versions_admin_read: is_admin() | - | - |
| global_switch_audit | on | signed-in read | signed-in read | global_switch_audit_admin_read: is_admin() | - | key |
| goodwill_entries | on | server only | server only | - | - | - |
| identity_checks | on | signed-in read | signed-in read | identity_checks_owner_select: ((user_id = auth.uid()) OR is_admin()) | - | error_code |
| inspection_bookings | on | signed-in write | signed-in read | inspection_bookings_participant_read: ((buyer_user_id = auth.uid()) OR is_admin()) | - | check_in_code |
| inspection_events | on | signed-in read | signed-in read | inspection_events_read: (is_admin() OR (EXISTS ( SELECT 1 FROM inspection_bookings b | - | - |
| inspection_fee_tier_limits | on | server only | server only | - | - | - |
| invoice_sequences | on | server only | server only | - | - | - |
| invoices | on | signed-in read | signed-in read | invoices_participant_select: ((buyer_user_id = auth.uid()) OR is_admin() OR (EXISTS ( SEL | - | - |
| job_dead_letters | on | signed-in read | signed-in read | job_dead_letters_admin_select: is_admin() | - | error_code |
| job_price_cases | on | server only | server only | - | - | - |
| lead_delivery_attempts | on | signed-in read | signed-in read | lead_delivery_attempts_admin_select: is_admin() | - | - |
| ledger_entries | on | signed-in read | signed-in read | ledger_entries_admin_select: is_admin() | - | account, memo_code |
| message_budgets | on | anonymous write | server only | - | - | - |
| message_media | on | signed-in read | signed-in read | message_media_admin_read: is_admin() | - | message_id, failure_code |
| message_status_events | on | server only | server only | - | - | error_code |
| messages | on | signed-in read | signed-in read | messages_admin_select: is_admin(); messages_conversation_participant_select: ((conversation_id IS NOT NULL) AND conversation_user_is_part | - | body, channel_message_id, error_code |
| mission_candidates | on | signed-in read | signed-in read | mission_candidates_vendor_select: ((vendor_user_id = auth.uid()) OR (EXISTS ( SELECT 1 FROM (m | - | - |
| missions | on | signed-in read | signed-in read | missions_buyer_select: (EXISTS ( SELECT 1 FROM requests r WHERE ((r.id = missions.r | - | last_idempotency_key |
| moderation_mask_rules | on | server only | server only | - | - | - |
| moderation_reviews | on | server only | server only | - | - | message_id, held_body, reason_code |
| moderation_rules | on | server only | server only | - | - | - |
| negotiation_events | on | signed-in read | signed-in read | negotiation_events_participant: (EXISTS ( SELECT 1 FROM ((negotiation_sessions s JOIN reques | - | - |
| negotiation_sessions | on | signed-in read | signed-in read | negotiation_sessions_buyer: (EXISTS ( SELECT 1 FROM requests r WHERE ((r.id = negotiatio; negotiation_sessions_admin: is_admin() | - | - |
| ng_banks | on | signed-in read | signed-in read | ng_banks_read: true | - | code |
| notification_channel_prefs | on | signed-in read | signed-in read | notification_channel_prefs_own_read: (user_id = auth.uid()) | - | email_on, email_groups |
| notification_pref_skips | on | server only | server only | - | - | - |
| notification_preferences | on | anonymous write | server only | - | - | - |
| notification_templates | OFF | no RLS, reachable | no RLS, reachable | - | - | event_key |
| notification_test_pushes | on | server only | server only | - | - | - |
| notifications | on | anonymous write | signed-in write | notifications_auth_select_own: (user_id = (auth.uid())::text) | notifications_auth_update_own: (user_id = (auth.uid())::text) | body, dedupe_key |
| offers | on | signed-in write | signed-in read | offers_vendor_select: ((vendor_user_id = auth.uid()) OR (EXISTS ( SELECT 1 FROM (m | - | message |
| pay_sequences | on | server only | server only | - | - | - |
| payment_attempts | on | signed-in read | signed-in read | payment_attempts_buyer_read: (EXISTS ( SELECT 1 FROM payments p WHERE ((p.id = payment_at | - | - |
| payment_events | on | signed-in read | signed-in read | payment_events_admin_select: is_admin() | - | - |
| payment_provider_settings | on | signed-in write | signed-in write | payment_provider_settings_admin_read: is_admin(); payment_provider_settings_admin: has_admin_role(ARRAY['admin_super'::text, 'admin_operations' | payment_provider_settings_admin: has_admin_role(ARRAY['admin_super'::text, 'admin_operations' | - |
| payments | on | signed-in read | signed-in read | payments_participant_select: ((buyer_user_id = auth.uid()) OR is_admin() OR (EXISTS ( SEL; payments_buyer_read: ((buyer_user_id = auth.uid()) OR ((vendor_profile_id IS NOT  | - | idempotency_key |
| payouts | on | signed-in read | signed-in read | payouts_vendor_select: (is_admin() OR (EXISTS ( SELECT 1 FROM vendor_profiles vp WH | - | flutterwave_subaccount_id, last_error_code |
| phone_lookup_events | on | server only | server only | - | - | caller_key |
| phone_verification_codes | on | signed-in read | signed-in read | phone_verification_codes_owner_select: ((user_id = auth.uid()) OR is_admin()) | - | phone_e164, code_hash, mismatch_sender_phone |
| phone_verify_attempts | on | server only | server only | - | - | sender_phone_e164 |
| plan_versions | on | anonymous read | anonymous read | plan_versions_public_read: (EXISTS ( SELECT 1 FROM plans p WHERE ((p.id = plan_versions | - | - |
| plans | on | anonymous read | anonymous read | plans_public_read: (disabled = false) | - | - |
| processor_fee_actuals | on | server only | server only | - | - | - |
| processor_fees | on | signed-in read | signed-in read | processor_fees_admin_read: is_admin() | - | - |
| profile_avatars | on | anonymous write | anonymous read | avatar_owner_select: (auth.uid() = user_id) | avatar_owner_insert: (auth.uid() = user_id) | reason_code |
| profiles | on | signed-in write | signed-in write | profiles_select_own: ((auth.uid() = id) AND (deleted_at IS NULL)) | profiles_update_own: ((auth.uid() = id) AND (deleted_at IS NULL)) | phone_e164, phone_verified_at |
| push_event_allowlist | on | server only | server only | - | - | key |
| push_event_deliveries | on | signed-in read | signed-in read | push_event_deliveries_admin_read: is_admin() | - | event_key |
| push_subscriptions | on | anonymous write | signed-in read | push_subscriptions_own_select: (user_id = (auth.uid())::text) | - | - |
| quote_revisions | on | signed-in read | signed-in read | quote_revisions_participant_select: (is_admin() OR (EXISTS ( SELECT 1 FROM quotes q WHERE ((q.id | - | message |
| quotes | on | signed-in read | signed-in read | quotes_vendor_select: (is_admin() OR (vendor_user_id = auth.uid()) OR (EXISTS ( SE | - | message |
| rate_settings | on | signed-in read | signed-in read | rate_settings_admin_read: is_admin() | - | - |
| refund_requests | on | server only | server only | - | - | reason_code |
| refunds | on | signed-in read | signed-in read | refunds_admin_select: is_admin(); refunds_buyer_select: (EXISTS ( SELECT 1 FROM payments p WHERE ((p.id = refunds.pa | - | reason_code |
| reminder_wa_decisions | on | server only | server only | - | - | - |
| request_events | on | server only | server only | - | - | - |
| request_idempotency | on | server only | server only | - | - | buyer_key, idempotency_key |
| request_items | on | signed-in read | signed-in read | request_items_read_own: request_is_owned_by_me(request_id) | - | - |
| request_lifecycle_transitions | on | server only | server only | - | - | - |
| request_matches | on | signed-in read | signed-in read | request_matches_vendor_select: (is_admin() OR (vendor_user_id = auth.uid()) OR (EXISTS ( SE | - | - |
| request_media | on | signed-in read | signed-in read | request_media_admin_read: is_admin() | - | message_media_id |
| request_overview | view | view, server only | view, server only | - | - | - |
| request_vendor_exclusions | on | server only | server only | - | - | - |
| requests | on | signed-in write | signed-in read | requests_owner_select: ((buyer_user_id = auth.uid()) OR is_admin()) | - | budget_min_minor, budget_max_minor, buyer_key, dedupe_key |
| reviews | on | signed-in write | signed-in read | reviews_auth_select: true | - | - |
| saved_replies | on | anonymous write | server only | - | - | - |
| saved_vendors | on | signed-in write | signed-in write | saved_vendors_buyer_all: ((buyer_user_id = auth.uid()) OR is_admin()) | saved_vendors_buyer_all: ((buyer_user_id = auth.uid()) OR is_admin()) | - |
| service_types | on | anonymous read | anonymous read | service_types_public_read: (archived_at IS NULL); service_types_admin_write: is_admin() | service_types_admin_write: is_admin() | - |
| services | on | anonymous read | anonymous read | services_public_read: ((status = 'active'::text) AND (archived_at IS NULL)); services_admin_write: is_admin() | services_admin_write: is_admin() | - |
| site_pages | on | anonymous write | anonymous read | site_pages_public_read: true; site_pages_admin_write: has_admin_role(ARRAY['admin_super'::text, 'admin_operations' | site_pages_admin_write: has_admin_role(ARRAY['admin_super'::text, 'admin_operations' | - |
| stt_transcripts | on | server only | server only | - | - | media_key, error_code |
| subscriptions | on | signed-in read | signed-in read | subscriptions_own_read: (auth.uid() = user_id) | - | - |
| support_tickets | on | signed-in write | signed-in write | support_tickets_owner_select: ((user_id = auth.uid()) OR is_admin()) | support_tickets_owner_insert: ((user_id = auth.uid()) AND (status = 'open'::text)); support_tickets_admin_update: is_admin() | message |
| threads | on | signed-in write | signed-in write | threads_admin_select: is_admin() | threads_admin_update: is_admin() | - |
| unmet_demand | on | signed-in read | signed-in read | unmet_demand_buyer_select: (EXISTS ( SELECT 1 FROM requests r WHERE ((r.id = unmet_dema | - | - |
| usage_events | on | signed-in read | signed-in read | usage_events_own_read: (auth.uid() = user_id) | - | idempotency_key |
| user_roles | on | signed-in read | signed-in read | user_roles_select_own: (auth.uid() = user_id) | - | - |
| user_settings | on | signed-in write | signed-in write | user_settings_select_own: (auth.uid() = user_id) | user_settings_insert_own: (auth.uid() = user_id); user_settings_update_own: (auth.uid() = user_id) | - |
| vendor_addons | on | signed-in write | signed-in write | vendor_addons_owner_write: (EXISTS ( SELECT 1 FROM (vendor_services vs JOIN vendor_prof | vendor_addons_owner_write: (EXISTS ( SELECT 1 FROM (vendor_services vs JOIN vendor_prof | - |
| vendor_bank_accounts | on | signed-in read | signed-in read | vendor_bank_accounts_read: (is_admin() OR (EXISTS ( SELECT 1 FROM vendor_profiles vp WH | - | bank_code, account_name, account_last4, subaccount_ref |
| vendor_bank_checks | on | signed-in read | signed-in read | vendor_bank_checks_read: (is_admin() OR (EXISTS ( SELECT 1 FROM vendor_profiles vp WH | - | bank_code, account_last4, pending_subaccount_ref |
| vendor_bank_wa_notices | on | server only | server only | - | - | - |
| vendor_categories | on | signed-in write | signed-in write | vendor_categories_owner: (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = v; vendor_categories_owner_write: (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = v | vendor_categories_owner_write: (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = v | - |
| vendor_documents | on | signed-in write | signed-in write | vendor_documents_owner_select: (owner_user_id = auth.uid()) | vendor_documents_owner_insert: ((owner_user_id = auth.uid()) AND (status = 'pending_upload'; vendor_documents_owner_delete: ((owner_user_id = auth.uid()) AND (EXISTS ( SELECT 1 FROM ve | requirement_key |
| vendor_intake_drafts | on | signed-in read | signed-in read | vendor_intake_drafts_own_read: (claimed_by_user_id = auth.uid()) | - | phone_e164 |
| vendor_leads | on | signed-in read | signed-in read | vendor_leads_owner_select: (is_admin() OR (EXISTS ( SELECT 1 FROM vendor_profiles vp WH | - | - |
| vendor_payout_details | on | signed-in write | signed-in write | vendor_payout_owner_all: (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = v | vendor_payout_owner_all: (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = v | account_name, account_number_last4 |
| vendor_profiles | on | signed-in write | signed-in write | vendor_profiles_owner_all: ((user_id = auth.uid()) OR is_admin()) | vendor_profiles_owner_all: ((user_id = auth.uid()) OR is_admin()) | legal_name, date_of_birth, home_address, business_address, nin_last4, bvn_last4, guarantor_name, guarantor_relationship, guarantor_phone_last4, flutterwave_subaccount_id |
| vendor_rate_cards | on | signed-in write | signed-in write | vendor_rate_cards_owner_all: (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = v | vendor_rate_cards_owner_all: (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = v | - |
| vendor_rates | on | signed-in write | signed-in write | vendor_rates_owner_write: (EXISTS ( SELECT 1 FROM (vendor_services vs JOIN vendor_prof | vendor_rates_owner_write: (EXISTS ( SELECT 1 FROM (vendor_services vs JOIN vendor_prof | - |
| vendor_requirements | on | anonymous read | anonymous read | vendor_requirements_public_read_all: true | - | - |
| vendor_review_checks | on | server only | server only | - | - | check_key |
| vendor_service_types | on | signed-in write | signed-in write | vendor_service_types_owner_write: (EXISTS ( SELECT 1 FROM (vendor_services vs JOIN vendor_prof | vendor_service_types_owner_write: (EXISTS ( SELECT 1 FROM (vendor_services vs JOIN vendor_prof | - |
| vendor_services | on | signed-in write | signed-in write | vendor_services_owner: (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = v; vendor_services_owner_write: (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = v | vendor_services_owner_write: (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = v | - |
| vendor_slot_holds | on | signed-in read | signed-in read | vendor_slot_holds_participant_select: (is_admin() OR (EXISTS ( SELECT 1 FROM vendor_profiles vp WH | - | - |
| vendor_status_emails | on | server only | server only | - | - | - |
| vendor_strikes | on | signed-in read | signed-in read | vendor_strikes_admin_read: is_admin() | - | reason_code |
| vendor_types | on | signed-in write | signed-in write | vendor_types_owner_write: (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = v | vendor_types_owner_write: (EXISTS ( SELECT 1 FROM vendor_profiles vp WHERE ((vp.id = v | - |
| vendor_wa_alerts | on | server only | server only | - | - | - |
| vendor_whatsapp_link_codes | on | signed-in read | signed-in read | vendor_whatsapp_link_codes_owner_select: (is_admin() OR (EXISTS ( SELECT 1 FROM vendor_profiles vp WH | - | code |
| vendor_whatsapp_links | on | signed-in read | signed-in read | vendor_whatsapp_links_owner_select: (is_admin() OR (EXISTS ( SELECT 1 FROM vendor_profiles vp WH | - | - |
| verified_phones | on | signed-in read | signed-in read | verified_phones_owner_select: ((user_id = auth.uid()) OR is_admin()) | - | phone_e164 |
| visit_cases | on | signed-in read | signed-in read | visit_cases_admin_read: is_admin() | - | - |
| visit_photo_exceptions | on | server only | server only | - | - | - |
| visit_photo_notices | on | server only | server only | - | - | visit_key |
| visit_photo_settings | on | server only | server only | - | - | - |
| visit_safety_checks | on | server only | server only | - | - | - |
| watchdog_runs | on | signed-in read | signed-in read | watchdog_runs_admin: is_admin() | - | - |
| watchdog_settings | on | signed-in read | signed-in read | watchdog_settings_admin: is_admin() | - | - |
| webhook_events | on | signed-in read | signed-in read | webhook_events_admin_select: is_admin() | - | last_error_code |
| whatsapp_active_chat | on | server only | server only | - | - | - |
| whatsapp_admin_actions | on | signed-in read | signed-in read | whatsapp_admin_actions_admin_select: is_admin() | - | - |
| whatsapp_buyers | on | server only | server only | - | - | - |
| whatsapp_claim_tokens | on | server only | server only | - | - | phone_e164, token_hash |
| whatsapp_identities | on | signed-in read | signed-in read | whatsapp_identities_admin_select: is_admin() | - | phone_e164, phone_hash |
| whatsapp_identity_consents | on | server only | server only | - | - | - |
| whatsapp_inbound_outcomes | on | server only | server only | - | - | message_id, error_code |
| whatsapp_inbound_rate | on | server only | server only | - | - | message_count |
| whatsapp_marketing_consents | on | signed-in read | signed-in read | whatsapp_marketing_consents_own: (user_id = auth.uid()) | - | phone_e164 |
| whatsapp_media_rate | on | server only | server only | - | - | - |
| whatsapp_outbox | on | signed-in read | signed-in read | whatsapp_outbox_admin_select: is_admin() | - | message_id, idempotency_key, error_code |
| whatsapp_pending_actions | on | server only | server only | - | - | - |
| whatsapp_stt_daily | on | server only | server only | - | - | subject_key |
| whatsapp_template_fallback_log | on | signed-in read | signed-in read | whatsapp_template_fallback_log_admin_read: is_admin() | - | - |
| whatsapp_templates | on | signed-in write | signed-in write | whatsapp_templates_admin_select: is_admin() | whatsapp_templates_admin_update: is_admin() | language_code, body |
| whatsapp_usage_events | on | server only | server only | - | - | message_kind |
