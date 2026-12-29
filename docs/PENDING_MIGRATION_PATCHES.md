# Pending migrations that change part of an existing function

Made from the migrations themselves (401 to 480, none applied yet). Each one looked for a piece of text in the function as the
database has it, and stopped when it was not there. All now go through `public.migration_patch`, which ignores line endings and
spacing. 401 skips a function that does not match and records it in `public.migration_notes`. The others stop the push, because
they carry money, blocking and privacy rules. The number in brackets is how many places change. Run
`docs/PREFLIGHT_PENDING_MIGRATIONS.sql` first to see what would happen on production.

| File | When the text is not there | Functions |
| --- | --- | --- |
| 20261211000401_usage_settings_readers.sql | skip and record | admin_whatsapp_send_media (3), auth_throttle_begin (5), avatar_upload_quota (3), booking_buyer_request_quote_changes, booking_vendor_send_job_quote, buyer_reopen_after_close, chat_start_photo_pre353 (2), complete_avatar_upload, complete_vendor_document_upload, consume_entitlement_pre350 (2), conversation_relay_rate_ok, conversation_report_abuse, create_booking_payment, create_payment_invoice, create_payment_invoice_pre371 (2), create_whatsapp_claim_token, mfa_throttle_begin (2), plan_run_reminders (4), public_prices, purge_stale_push_subscriptions, purge_webhook_event_payloads, report_chat_mistake, request_activate_waiting, request_avatar_upload (2), request_create, request_phone_verification, request_waiting_deadline, run_message_retention (2), service_chat_photos_to_purge, submit_support_case, support_case_reply, wa_recovery_done, whatsapp_purge_unregistered (2), whatsapp_run_account_reminders (3) |
| 20261211000403_chat_media_weights.sql | stop | consume_entitlement_or_raise, consume_entitlement_pre350 (5), my_plan_hub, plan_clean_limits (2), public_plan_catalog, usage_count_for_meter |
| 20261211000404_chat_media_store.sql | stop | chat_start_photo_pre353, conversation_notify_relay, conversation_notify_relay_pre41 (6), service_chat_photos_to_purge (2) |
| 20261211000405_chat_media_whatsapp.sql | stop | whatsapp_pending_set, whatsapp_relay_inbound |
| 20261211000406_request_photos_checked.sql | stop | admin_media_decide, admin_open_media_original |
| 20261211000408_identity_file_deletion.sql | stop | admin_list_vendor_documents, admin_open_vendor_document, set_verification_setting |
| 20261211000415_chat_list_and_pages.sql | stop | hub_list_conversations |
| 20261211000418_club_privacy_fixes.sql | stop | admin_add_club_milestone, admin_club_demand, admin_club_requests, club_set_interest |
| 20261211000419_club_images_requests.sql | stop | record_photo_thumb |
| 20261211000420_club_product_pages.sql | stop | club_checkout (7), club_lock (2), club_set_interest |
| 20261211000421_club_reviews.sql | stop | admin_club_claims, club_image_owner, club_image_visible, club_open_claim (2), club_tracking (2) |
| 20261211000422_club_savings_claims.sql | stop | club_batch_card, club_item_json |
| 20261211000423_club_staff_tools.sql | stop | admin_add_club_milestone, admin_close_club_window, admin_move_club_batch, admin_open_club_window |
| 20261211000424_club_dollar_payments.sql | stop | admin_claim_refund_send, get_payment_invoice, prepare_payment_charge |
| 20261211000425_club_staff_reads.sql | stop | admin_club_overview |
| 20261211000430_club_join_codes.sql | stop | admin_club_collect (2), club_join, my_club |
| 20261211000432_club_leave.sql | stop | admin_club_overview |
| 20261211000434_whatsapp_quiet_hold_and_undelivered.sql | stop | admin_loop_health, claim_whatsapp_outbox, conversation_notify_relay_pre41 (11), health_rows, whatsapp_relay_inbound |
| 20261211000435_whatsapp_links_and_promises.sql | stop | booking_wa_claim |
| 20261211000436_chat_block_and_report.sql | stop | admin_list_chat_reports (2), chat_report_notify, conversation_chat_block, whatsapp_media_check, whatsapp_media_store, whatsapp_relay_inbound |
| 20261211000437_club_uncollected_goods.sql | stop | admin_add_club_milestone, admin_club_list (3) |
| 20261211000440_dispute_outcomes.sql | stop | admin_close_booking_appeal (2), admin_resolve_claim (2), booking_closure_summary_4a (2), booking_dispute_base, booking_request_appeal (2), buyer_get_request, buyer_list_requests, case_json, case_json_base, payout_fee_apply, process_booking_timers, release_due_payouts, requests_lifecycle_guard, support_case_reply, support_start_photo |
| 20261211000441_vendor_ratings.sql | stop | buyer_get_request_base, claim_buyer_update_deliveries (2) |
| 20261211000442_vendor_portfolio.sql | stop | admin_media_decide, admin_media_queue, admin_open_media_original (2), record_photo_thumb |
| 20261211000444_staged_payout.sql | stop | admin_list_release_queue, booking_refund_amount, booking_wa_apply_pre45, bookings_payout_gates (2), create_booking_payment (5), dispute_apply, dispute_money, dispute_moved_minor, get_vendor_earnings_statement, payment_page_payouts, service_complete_refund_pre272 (2), service_confirm_payment_verified (2), vendor_list_earnings |
| 20261211000445_whatsapp_user_ids.sql | stop | account_password_context, admin_get_user_phone_unrecorded (2), admin_release_verified_phone, admin_unlink_test_number, complete_phone_verification_from_whatsapp (2), desk_notify_human_action, desk_notify_thread_change, desk_pending_escalation_emails, desk_poll_unrecorded, inspect_whatsapp_claim_token, mask_contact_text, phone_verification_status (2), redeem_whatsapp_claim_token, request_buyer_last4, request_phone_verification, require_number_change_grant, unlink_whatsapp_number (2), whatsapp_purge_unregistered (2) |
| 20261211000446_request_flow.sql | stop | admin_media_queue, run_message_retention |
| 20261211000447_support_desk.sql | stop | case_json, process_booking_timers, submit_support_case, support_case_reply |
| 20261211000448_whole_payout_approval.sql | stop | admin_list_release_queue, admin_payout_approvals, admin_release_payout, payout_release_trial, payouts_second_approval_guard |
| 20261211000480_blocked_people_no_leads.sql | stop | admin_add_request_vendor, admin_cancel_request, buyer_accept_quote_as_pre109, create_vendor_lead, negotiation_propose_counter, request_cancel, request_deliver_match_lead_pre41, request_run_matching, vendor_dashboard_stats, vendor_get_lead_pre38, vendor_list_leads_pre84 |
