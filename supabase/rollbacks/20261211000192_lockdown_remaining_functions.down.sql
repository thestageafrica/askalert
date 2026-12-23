-- Rollback of 20261211000192_lockdown_remaining_functions. This re-opens what the migration closed.

grant execute on function public.ack_askalert_job(bigint) to anon, authenticated;

grant execute on function public.admin_accept_visit_recommendation(uuid,text,boolean) to authenticated;
revoke execute on function public.admin_accept_visit_recommendation(uuid,text,boolean) from anon;

grant execute on function public.admin_add_request_vendor(uuid,uuid,text) to authenticated;
revoke execute on function public.admin_add_request_vendor(uuid,uuid,text) from anon;

grant execute on function public.admin_ai_cost_summary(integer) to authenticated;
revoke execute on function public.admin_ai_cost_summary(integer) from anon;

grant execute on function public.admin_autopilot_takeover(uuid) to anon, authenticated;

grant execute on function public.admin_catalog_get_state() to authenticated;
revoke execute on function public.admin_catalog_get_state() from anon;

grant execute on function public.admin_catalog_health() to authenticated;
revoke execute on function public.admin_catalog_health() from anon;

grant execute on function public.admin_catalog_publish(text) to authenticated;
revoke execute on function public.admin_catalog_publish(text) from anon;

grant execute on function public.admin_close_booking_appeal(uuid,text,text) to authenticated;
revoke execute on function public.admin_close_booking_appeal(uuid,text,text) from anon;

grant execute on function public.admin_decide_change_request(uuid,boolean,text) to authenticated;
revoke execute on function public.admin_decide_change_request(uuid,boolean,text) from anon;

grant execute on function public.admin_decide_inspection_review(uuid,text,text) to authenticated;
revoke execute on function public.admin_decide_inspection_review(uuid,text,text) from anon;

grant execute on function public.admin_decide_visit_photo(uuid,boolean) to authenticated;
revoke execute on function public.admin_decide_visit_photo(uuid,boolean) from anon;

grant execute on function public.admin_desk_attention_count() to anon, authenticated;

grant execute on function public.admin_geo_get_state() to authenticated;
revoke execute on function public.admin_geo_get_state() from anon;

grant execute on function public.admin_geo_publish(text) to authenticated;
revoke execute on function public.admin_geo_publish(text) from anon;

grant execute on function public.admin_get_agent_config() to authenticated;
revoke execute on function public.admin_get_agent_config() from anon;

grant execute on function public.admin_get_booking(uuid) to authenticated;
revoke execute on function public.admin_get_booking(uuid) from anon;

grant execute on function public.admin_get_desk_settings() to anon, authenticated;

grant execute on function public.admin_get_leads_live() to authenticated;
revoke execute on function public.admin_get_leads_live() from anon;

grant execute on function public.admin_get_moderator_cap() to authenticated;
revoke execute on function public.admin_get_moderator_cap() from anon;

grant execute on function public.admin_get_request(uuid) to authenticated;
revoke execute on function public.admin_get_request(uuid) from anon;

grant execute on function public.admin_get_request_buyer(uuid) to authenticated;
revoke execute on function public.admin_get_request_buyer(uuid) from anon;

grant execute on function public.admin_get_sound_settings() to anon, authenticated;

grant execute on function public.admin_get_unit_costs() to anon, authenticated;

grant execute on function public.admin_get_vendor(uuid) to authenticated;
revoke execute on function public.admin_get_vendor(uuid) from anon;

grant execute on function public.admin_get_vendor_state(uuid) to authenticated;
revoke execute on function public.admin_get_vendor_state(uuid) from anon;

grant execute on function public.admin_global_switch_status() to authenticated;
revoke execute on function public.admin_global_switch_status() from anon;

grant execute on function public.admin_inspection_funnel(date,date) to authenticated;
revoke execute on function public.admin_inspection_funnel(date,date) from anon;

grant execute on function public.admin_invite_staff(text,text,text) to anon, authenticated;

grant execute on function public.admin_list_agent_decisions(integer) to anon, authenticated;

grant execute on function public.admin_list_audit(text,text,integer) to anon, authenticated;

grant execute on function public.admin_list_booking_appeals(text) to authenticated;
revoke execute on function public.admin_list_booking_appeals(text) from anon;

grant execute on function public.admin_list_booking_disputes(text) to authenticated;
revoke execute on function public.admin_list_booking_disputes(text) from anon;

grant execute on function public.admin_list_bookings(text,text,date,date,integer,integer) to authenticated;
revoke execute on function public.admin_list_bookings(text,text,date,date,integer,integer) from anon;

grant execute on function public.admin_list_chat_reports(text) to authenticated;
revoke execute on function public.admin_list_chat_reports(text) from anon;

grant execute on function public.admin_list_claims(text,integer,integer) to authenticated;
revoke execute on function public.admin_list_claims(text,integer,integer) from anon;

grant execute on function public.admin_list_inspection_reviews() to authenticated;
revoke execute on function public.admin_list_inspection_reviews() from anon;

grant execute on function public.admin_list_release_queue(text) to authenticated;
revoke execute on function public.admin_list_release_queue(text) from anon;

grant execute on function public.admin_list_requests(text,text,text,text,date,date,boolean,boolean,integer,text,text,text,integer,integer) to authenticated;
revoke execute on function public.admin_list_requests(text,text,text,text,date,date,boolean,boolean,integer,text,text,text,integer,integer) from anon;

grant execute on function public.admin_list_support_cases(text) to authenticated;
revoke execute on function public.admin_list_support_cases(text) from anon;

grant execute on function public.admin_list_usage_events(uuid,text,integer) to anon, authenticated;

grant execute on function public.admin_list_usage_users(text) to anon, authenticated;

grant execute on function public.admin_list_users(text) to anon, authenticated;

grant execute on function public.admin_list_vendor_documents(uuid) to authenticated;
revoke execute on function public.admin_list_vendor_documents(uuid) from anon;

grant execute on function public.admin_list_vendors(text,text,text,text,integer) to authenticated;
revoke execute on function public.admin_list_vendors(text,text,text,text,integer) from anon;

grant execute on function public.admin_list_visit_cases(text) to authenticated;
revoke execute on function public.admin_list_visit_cases(text) from anon;

grant execute on function public.admin_loop_funnel(timestamp with time zone,timestamp with time zone) to authenticated;
revoke execute on function public.admin_loop_funnel(timestamp with time zone,timestamp with time zone) from anon;

grant execute on function public.admin_loop_health() to authenticated;
revoke execute on function public.admin_loop_health() from anon;

grant execute on function public.admin_moderation_decide(uuid,text) to authenticated;
revoke execute on function public.admin_moderation_decide(uuid,text) from anon;

grant execute on function public.admin_moderation_queue() to authenticated;
revoke execute on function public.admin_moderation_queue() from anon;

grant execute on function public.admin_moderator_overview() to authenticated;
revoke execute on function public.admin_moderator_overview() from anon;

grant execute on function public.admin_nudge_request_vendors(uuid,text) to authenticated;
revoke execute on function public.admin_nudge_request_vendors(uuid,text) from anon;

grant execute on function public.admin_open_vendor_document(text) to authenticated;
revoke execute on function public.admin_open_vendor_document(text) from anon;

grant execute on function public.admin_ops_summary(integer) to authenticated;
revoke execute on function public.admin_ops_summary(integer) from anon;

grant execute on function public.admin_override_skip_inspection(uuid,text) to authenticated;
revoke execute on function public.admin_override_skip_inspection(uuid,text) from anon;

grant execute on function public.admin_override_visit_photo(uuid,text) to authenticated;
revoke execute on function public.admin_override_visit_photo(uuid,text) from anon;

grant execute on function public.admin_recent_document_view(text) to authenticated;
revoke execute on function public.admin_recent_document_view(text) from anon;

grant execute on function public.admin_request_chat(uuid) to authenticated;
revoke execute on function public.admin_request_chat(uuid) from anon;

grant execute on function public.admin_request_lifecycle(uuid) to authenticated;
revoke execute on function public.admin_request_lifecycle(uuid) from anon;

grant execute on function public.admin_request_outreach_timeline(uuid) to authenticated;
revoke execute on function public.admin_request_outreach_timeline(uuid) from anon;

grant execute on function public.admin_request_quote_list_json(uuid,uuid) to authenticated;
revoke execute on function public.admin_request_quote_list_json(uuid,uuid) from anon;

grant execute on function public.admin_rescan_visit_photo(uuid) to authenticated;
revoke execute on function public.admin_rescan_visit_photo(uuid) from anon;

grant execute on function public.admin_reset_buyer_request_usage(uuid,text) to authenticated;
revoke execute on function public.admin_reset_buyer_request_usage(uuid,text) from anon;

grant execute on function public.admin_reset_usage(uuid,text,text[],text) to authenticated;
revoke execute on function public.admin_reset_usage(uuid,text,text[],text) from anon;

grant execute on function public.admin_resize_request_search(uuid,text,integer,text) to authenticated;
revoke execute on function public.admin_resize_request_search(uuid,text,integer,text) from anon;

grant execute on function public.admin_resolve_booking_dispute(uuid,text,integer,text) to authenticated;
revoke execute on function public.admin_resolve_booking_dispute(uuid,text,integer,text) from anon;

grant execute on function public.admin_resolve_claim(uuid,text,text,integer) to authenticated;
revoke execute on function public.admin_resolve_claim(uuid,text,text,integer) from anon;

grant execute on function public.admin_resolve_visit_case(uuid,text,integer,text,boolean) to authenticated;
revoke execute on function public.admin_resolve_visit_case(uuid,text,integer,text,boolean) from anon;

grant execute on function public.admin_revenue_report(text,date,date) to public, anon, authenticated;

grant execute on function public.admin_review_noshow(uuid,text,text) to authenticated;
revoke execute on function public.admin_review_noshow(uuid,text,text) from anon;

grant execute on function public.admin_review_vendor(uuid,text,text,text,text,text[]) to authenticated;
revoke execute on function public.admin_review_vendor(uuid,text,text,text,text,text[]) from anon;

grant execute on function public.admin_review_visit_photo(uuid,text,boolean) to authenticated;
revoke execute on function public.admin_review_visit_photo(uuid,text,boolean) from anon;

grant execute on function public.admin_run_watchdogs() to authenticated;
revoke execute on function public.admin_run_watchdogs() from anon;

grant execute on function public.admin_save_desk_settings(text,jsonb,text,integer,integer,text,boolean) to anon, authenticated;

grant execute on function public.admin_save_sound_settings(boolean,numeric,boolean) to anon, authenticated;

grant execute on function public.admin_set_agent_model(text,text,text,integer,integer,numeric,boolean) to authenticated;
revoke execute on function public.admin_set_agent_model(text,text,text,integer,integer,numeric,boolean) from anon;

grant execute on function public.admin_set_chat_report_status(uuid,text,text) to authenticated;
revoke execute on function public.admin_set_chat_report_status(uuid,text,text) from anon;

grant execute on function public.admin_set_ticket_status(uuid,text) to authenticated;
revoke execute on function public.admin_set_ticket_status(uuid,text) from anon;

grant execute on function public.admin_set_vendor_check(uuid,text,boolean,text,jsonb) to authenticated;
revoke execute on function public.admin_set_vendor_check(uuid,text,boolean,text,jsonb) from anon;

grant execute on function public.admin_set_visit_photo_settings(jsonb) to authenticated;
revoke execute on function public.admin_set_visit_photo_settings(jsonb) from anon;

grant execute on function public.admin_settle_goodwill(uuid,text,text) to authenticated;
revoke execute on function public.admin_settle_goodwill(uuid,text,text) from anon;

grant execute on function public.admin_template_health_summary() to authenticated;
revoke execute on function public.admin_template_health_summary() from anon;

grant execute on function public.admin_vat_report(text,timestamp with time zone,timestamp with time zone) to public, anon, authenticated;

grant execute on function public.admin_vat_summary(date,date) to public, anon, authenticated;

grant execute on function public.admin_vendor_template_switches() to authenticated;
revoke execute on function public.admin_vendor_template_switches() from anon;

grant execute on function public.admin_visit_photo_desk() to authenticated;
revoke execute on function public.admin_visit_photo_desk() from anon;

grant execute on function public.admin_visit_photo_log(text,integer) to authenticated;
revoke execute on function public.admin_visit_photo_log(text,integer) from anon;

grant execute on function public.admin_whatsapp_assign(uuid,uuid) to anon, authenticated;

grant execute on function public.admin_whatsapp_mark_read(uuid,bigint) to anon, authenticated;

grant execute on function public.admin_whatsapp_note(uuid,text) to anon, authenticated;

grant execute on function public.admin_whatsapp_resolve(uuid,boolean) to anon, authenticated;

grant execute on function public.admin_whatsapp_set_tags(uuid,text[]) to anon, authenticated;

grant execute on function public.admin_write_audit(text,text,text,jsonb) to anon, authenticated;

grant execute on function public.agent_assistant_settings() to anon, authenticated;

grant execute on function public.agent_circuit_breaker_open() to anon, authenticated;

grant execute on function public.agent_circuit_breaker_state() to anon, authenticated;

grant execute on function public.agent_format_outbound(text,boolean) to anon, authenticated;

grant execute on function public.agent_is_killed(uuid) to anon, authenticated;

grant execute on function public.agent_kill_switch_state() to anon, authenticated;

grant execute on function public.apply_whatsapp_status_event(text,text,text) to anon, authenticated;

grant execute on function public.assert_not_self_deal(uuid) to public, anon, authenticated;

grant execute on function public.assert_vendor_active(uuid,text) to public, anon, authenticated;

grant execute on function public.assist_enabled() to authenticated;
revoke execute on function public.assist_enabled() from anon;

grant execute on function public.audit_admin_write() to public, anon, authenticated;

grant execute on function public.autopilot_enabled() to authenticated;
revoke execute on function public.autopilot_enabled() from anon;

grant execute on function public.autopilot_present_shortlist(uuid) to authenticated;
revoke execute on function public.autopilot_present_shortlist(uuid) from anon;

grant execute on function public.avatar_queue_counts() to authenticated;
revoke execute on function public.avatar_queue_counts() from anon;

grant execute on function public.avatar_upload_quota(text) to authenticated;
revoke execute on function public.avatar_upload_quota(text) from anon;

grant execute on function public.booking_buyer_confirm_job_done(uuid,integer) to authenticated;
revoke execute on function public.booking_buyer_confirm_job_done(uuid,integer) from anon;

grant execute on function public.booking_buyer_ready(uuid) to authenticated;
revoke execute on function public.booking_buyer_ready(uuid) from anon;

grant execute on function public.booking_buyer_request_quote_changes(uuid,integer,text) to authenticated;
revoke execute on function public.booking_buyer_request_quote_changes(uuid,integer,text) from anon;

grant execute on function public.booking_buyer_viewing_result(uuid,integer,text) to authenticated;
revoke execute on function public.booking_buyer_viewing_result(uuid,integer,text) from anon;

grant execute on function public.booking_cancel(uuid,integer,text) to authenticated;
revoke execute on function public.booking_cancel(uuid,integer,text) from anon;

grant execute on function public.booking_cancel_visit(uuid,integer,text) to authenticated;
revoke execute on function public.booking_cancel_visit(uuid,integer,text) from anon;

grant execute on function public.booking_closure_summary(uuid) to authenticated;
revoke execute on function public.booking_closure_summary(uuid) from anon;

grant execute on function public.booking_dispute(uuid,integer,text) to authenticated;
revoke execute on function public.booking_dispute(uuid,integer,text) from anon;

grant execute on function public.booking_effective_policy(bookings) to public, anon, authenticated;

grant execute on function public.booking_events_confirm_notice() to public, anon, authenticated;

grant execute on function public.booking_events_queue_wa() to public, anon, authenticated;

grant execute on function public.booking_job_quote_guard() to public, anon, authenticated;

grant execute on function public.booking_job_quotes_mark_lead_quoted() to public, anon, authenticated;

grant execute on function public.booking_links(uuid) to authenticated;
revoke execute on function public.booking_links(uuid) from anon;

grant execute on function public.booking_open_chat(uuid) to authenticated;
revoke execute on function public.booking_open_chat(uuid) from anon;

grant execute on function public.booking_propose_new_time(uuid) to authenticated;
revoke execute on function public.booking_propose_new_time(uuid) from anon;

grant execute on function public.booking_propose_visit_change(uuid,timestamp with time zone,text) to authenticated;
revoke execute on function public.booking_propose_visit_change(uuid,timestamp with time zone,text) from anon;

grant execute on function public.booking_request_appeal(uuid,text) to authenticated;
revoke execute on function public.booking_request_appeal(uuid,text) from anon;

grant execute on function public.booking_respond_visit_change(uuid,boolean) to authenticated;
revoke execute on function public.booking_respond_visit_change(uuid,boolean) from anon;

grant execute on function public.booking_set_chat_free(uuid,boolean) to authenticated;
revoke execute on function public.booking_set_chat_free(uuid,boolean) from anon;

grant execute on function public.booking_set_visit_time(uuid,timestamp with time zone,text) to authenticated;
revoke execute on function public.booking_set_visit_time(uuid,timestamp with time zone,text) from anon;

grant execute on function public.booking_stage_for_inspection_state(text,boolean) to public, anon, authenticated;

grant execute on function public.booking_status_for_stage(text) to public, anon, authenticated;

grant execute on function public.booking_vendor_arrive(uuid,text) to authenticated;
revoke execute on function public.booking_vendor_arrive(uuid,text) from anon;

grant execute on function public.booking_vendor_mark_job_done(uuid,integer) to authenticated;
revoke execute on function public.booking_vendor_mark_job_done(uuid,integer) from anon;

grant execute on function public.booking_vendor_mark_visit_done(uuid,integer) to authenticated;
revoke execute on function public.booking_vendor_mark_visit_done(uuid,integer) from anon;

grant execute on function public.booking_vendor_respond_job_counter(uuid,integer,boolean) to authenticated;
revoke execute on function public.booking_vendor_respond_job_counter(uuid,integer,boolean) from anon;

grant execute on function public.booking_visit_time_check(timestamp with time zone,integer) to public, anon, authenticated;

grant execute on function public.booking_withdraw_visit_change(uuid) to authenticated;
revoke execute on function public.booking_withdraw_visit_change(uuid) from anon;

grant execute on function public.bookings_policy_snapshot() to public, anon, authenticated;

grant execute on function public.bookings_stamp_completed_at() to public, anon, authenticated;

grant execute on function public.bookings_vendor_chosen_event() to public, anon, authenticated;

grant execute on function public.bump_whatsapp_media_rate(uuid,integer) to anon, authenticated;

grant execute on function public.buyer_accept_offer(uuid) to authenticated;
revoke execute on function public.buyer_accept_offer(uuid) from anon;

grant execute on function public.buyer_approve_autopilot_option(uuid,uuid) to authenticated;
revoke execute on function public.buyer_approve_autopilot_option(uuid,uuid) from anon;

grant execute on function public.buyer_autopilot_control(uuid,text,uuid) to authenticated;
revoke execute on function public.buyer_autopilot_control(uuid,text,uuid) from anon;

grant execute on function public.buyer_cancel_request(uuid,text) to authenticated;
revoke execute on function public.buyer_cancel_request(uuid,text) from anon;

grant execute on function public.buyer_confirm_autopilot(uuid,jsonb,boolean) to authenticated;
revoke execute on function public.buyer_confirm_autopilot(uuid,jsonb,boolean) from anon;

grant execute on function public.buyer_confirm_job_done(uuid) to authenticated;
revoke execute on function public.buyer_confirm_job_done(uuid) from anon;

grant execute on function public.buyer_create_request(text,text,jsonb,integer,integer) to authenticated;
revoke execute on function public.buyer_create_request(text,text,jsonb,integer,integer) from anon;

grant execute on function public.buyer_decide_missing_photo(uuid,text) to authenticated;
revoke execute on function public.buyer_decide_missing_photo(uuid,text) from anon;

grant execute on function public.buyer_edit_request(uuid,jsonb) to authenticated;
revoke execute on function public.buyer_edit_request(uuid,jsonb) from anon;

grant execute on function public.buyer_estimate_autopilot_cost(uuid) to anon, authenticated;

grant execute on function public.buyer_event_kind_to_milestone(text) to public, anon, authenticated;

grant execute on function public.buyer_get_autopilot_status(uuid) to authenticated;
revoke execute on function public.buyer_get_autopilot_status(uuid) from anon;

grant execute on function public.buyer_get_inspection_booking(uuid) to authenticated;
revoke execute on function public.buyer_get_inspection_booking(uuid) from anon;

grant execute on function public.buyer_get_inspection_for_quote(uuid) to authenticated;
revoke execute on function public.buyer_get_inspection_for_quote(uuid) from anon;

grant execute on function public.buyer_get_request(uuid) to authenticated;
revoke execute on function public.buyer_get_request(uuid) from anon;

grant execute on function public.buyer_get_request_detail(uuid) to public, anon, authenticated;

grant execute on function public.buyer_include_vendor_again(uuid,uuid) to authenticated;
revoke execute on function public.buyer_include_vendor_again(uuid,uuid) from anon;

grant execute on function public.buyer_list_assist_suggestions(uuid,text) to authenticated;
revoke execute on function public.buyer_list_assist_suggestions(uuid,text) from anon;

grant execute on function public.buyer_list_claims() to authenticated;
revoke execute on function public.buyer_list_claims() from anon;

grant execute on function public.buyer_list_request_timeline(uuid) to authenticated;
revoke execute on function public.buyer_list_request_timeline(uuid) from anon;

grant execute on function public.buyer_list_requests() to authenticated;
revoke execute on function public.buyer_list_requests() from anon;

grant execute on function public.buyer_milestone_copy(text) to public, anon, authenticated;

grant execute on function public.buyer_milestone_copy_base(text) to public, anon, authenticated;

grant execute on function public.buyer_milestone_copy_base_pre132(text) to public, anon, authenticated;

grant execute on function public.buyer_mute_request(uuid,boolean) to authenticated;
revoke execute on function public.buyer_mute_request(uuid,boolean) from anon;

grant execute on function public.buyer_open_warranty_claim(uuid,text,uuid) to authenticated;
revoke execute on function public.buyer_open_warranty_claim(uuid,text,uuid) from anon;

grant execute on function public.buyer_owns_request(uuid,uuid) to anon, authenticated;

grant execute on function public.buyer_reopen_after_close(uuid,boolean) to authenticated;
revoke execute on function public.buyer_reopen_after_close(uuid,boolean) from anon;

grant execute on function public.buyer_reopen_request(uuid) to authenticated;
revoke execute on function public.buyer_reopen_request(uuid) from anon;

grant execute on function public.buyer_request_booking_change(uuid,text,integer) to authenticated;
revoke execute on function public.buyer_request_booking_change(uuid,text,integer) from anon;

grant execute on function public.buyer_request_more_vendors(uuid) to authenticated;
revoke execute on function public.buyer_request_more_vendors(uuid) from anon;

grant execute on function public.buyer_resolve_assist_suggestion(uuid,text,text,text,text) to authenticated;
revoke execute on function public.buyer_resolve_assist_suggestion(uuid,text,text,text,text) from anon;

grant execute on function public.buyer_respond_change_request(uuid,boolean) to authenticated;
revoke execute on function public.buyer_respond_change_request(uuid,boolean) from anon;

grant execute on function public.buyer_respond_visit_photo(uuid,boolean) to authenticated;
revoke execute on function public.buyer_respond_visit_photo(uuid,boolean) from anon;

grant execute on function public.buyer_submit_review(uuid,integer,text,uuid) to authenticated;
revoke execute on function public.buyer_submit_review(uuid,integer,text,uuid) from anon;

grant execute on function public.buyer_upsert_negotiation_settings(uuid,jsonb) to anon, authenticated;

grant execute on function public.can_upload_case_file(text) to authenticated;
revoke execute on function public.can_upload_case_file(text) from anon;

grant execute on function public.can_upload_chat_file(text) to authenticated;
revoke execute on function public.can_upload_chat_file(text) from anon;

grant execute on function public.can_upload_visit_photo(text) to authenticated;
revoke execute on function public.can_upload_visit_photo(text) from anon;

grant execute on function public.can_view_case_file(text) to authenticated;
revoke execute on function public.can_view_case_file(text) from anon;

grant execute on function public.can_view_chat_file(text) to authenticated;
revoke execute on function public.can_view_chat_file(text) from anon;

grant execute on function public.can_write_vendor_file(text) to authenticated;
revoke execute on function public.can_write_vendor_file(text) from anon;

grant execute on function public.catalog_get_published() to anon, authenticated;

grant execute on function public.catalog_get_version(integer) to anon, authenticated;

grant execute on function public.catalog_inspection_rules(text,text) to public, anon, authenticated;

grant execute on function public.catalog_p80_current_version_id() to anon, authenticated;

grant execute on function public.catalog_published_version() to anon, authenticated;

grant execute on function public.catalog_version_publish_audit() to public, anon, authenticated;

grant execute on function public.chat_attachment_visible(chat_attachments) to authenticated;
revoke execute on function public.chat_attachment_visible(chat_attachments) from anon;

grant execute on function public.chat_message_photos(uuid) to authenticated;
revoke execute on function public.chat_message_photos(uuid) from anon;

grant execute on function public.chat_start_photo(uuid,text) to authenticated;
revoke execute on function public.chat_start_photo(uuid,text) from anon;

grant execute on function public.chat_submit_photo(uuid,text) to authenticated;
revoke execute on function public.chat_submit_photo(uuid,text) from anon;

grant execute on function public.claim_askalert_jobs(integer,integer) to anon, authenticated;

grant execute on function public.claim_expired_message_media(integer) to anon, authenticated;

grant execute on function public.complete_avatar_upload(uuid) to authenticated;
revoke execute on function public.complete_avatar_upload(uuid) from anon;

grant execute on function public.complete_vendor_document_upload(uuid) to authenticated;
revoke execute on function public.complete_vendor_document_upload(uuid) from anon;

grant execute on function public.compute_vat_split(integer,numeric,boolean) to public, anon, authenticated;

grant execute on function public.conversation_attach_thread_message(uuid,uuid,uuid) to authenticated;
revoke execute on function public.conversation_attach_thread_message(uuid,uuid,uuid) from anon;

grant execute on function public.conversation_backfill_from_threads() to anon, authenticated;

grant execute on function public.conversation_ensure_buyer_concierge(uuid) to anon, authenticated;

grant execute on function public.conversation_ensure_buyer_vendor(uuid,uuid) to anon, authenticated;

grant execute on function public.conversation_get_messages(uuid,bigint) to anon, authenticated;

grant execute on function public.conversation_handback(uuid) to anon, authenticated;

grant execute on function public.conversation_hub_for_whatsapp_thread(uuid) to anon, authenticated;

grant execute on function public.conversation_hub_mask_body(text) to public, anon, authenticated;

grant execute on function public.conversation_list_for_me() to anon, authenticated;

grant execute on function public.conversation_mark_read(uuid,bigint) to anon, authenticated;

grant execute on function public.conversation_repartition_thread_by_request(uuid) to anon, authenticated;

grant execute on function public.conversation_report_abuse(uuid,text,uuid,text) to authenticated;
revoke execute on function public.conversation_report_abuse(uuid,text,uuid,text) from anon;

grant execute on function public.conversation_route_inbound(uuid,text,uuid,jsonb) to anon, authenticated;

grant execute on function public.conversation_send(uuid,text,text,text) to authenticated;
revoke execute on function public.conversation_send(uuid,text,text,text) from anon;

grant execute on function public.conversation_sync_owned_request_concierges(uuid) to anon, authenticated;

grant execute on function public.conversation_sync_thread_messages(uuid) to anon, authenticated;

grant execute on function public.conversation_takeover(uuid) to anon, authenticated;

grant execute on function public.conversation_user_is_participant(uuid,uuid) to anon, authenticated;

grant execute on function public.conversation_whatsapp_thread_id(uuid) to public, anon, authenticated;

grant execute on function public.create_vendor_lead(uuid,uuid,text,jsonb,uuid,uuid,timestamp with time zone) to anon, authenticated;

grant execute on function public.decide_avatar(uuid,text,text,text) to authenticated;
revoke execute on function public.decide_avatar(uuid,text,text,text) from anon;

grant execute on function public.desk_assert_can_mutate() to anon, authenticated;

grant execute on function public.desk_day_bounds(jsonb,integer) to public, anon, authenticated;

grant execute on function public.desk_hours_valid(jsonb) to public, anon, authenticated;

grant execute on function public.desk_is_open(timestamp with time zone,text,jsonb) to public, anon, authenticated;

grant execute on function public.desk_local_minutes(timestamp with time zone,text) to public, anon, authenticated;

grant execute on function public.desk_mark_escalation_sent(uuid,text) to anon, authenticated;

grant execute on function public.desk_mask_text(text) to public, anon, authenticated;

grant execute on function public.desk_next_opening_label(timestamp with time zone,text,jsonb) to public, anon, authenticated;

grant execute on function public.desk_notify_human_action() to public, anon, authenticated;

grant execute on function public.desk_notify_inbound_message() to public, anon, authenticated;

grant execute on function public.desk_notify_thread_change() to public, anon, authenticated;

grant execute on function public.desk_poll(bigint,bigint,uuid,integer) to anon, authenticated;

grant execute on function public.desk_thread_media(uuid) to anon, authenticated;

grant execute on function public.desk_thread_messages(uuid,integer,bigint) to anon, authenticated;

grant execute on function public.display_label(text) to public, anon, authenticated;

grant execute on function public.expire_missions(integer) to anon, authenticated;

grant execute on function public.format_naira_minor(integer) to public, anon, authenticated;

grant execute on function public.geo_covers_location_slug(text,text) to anon, authenticated;

grant execute on function public.geo_get_published() to anon, authenticated;

grant execute on function public.geo_get_version(integer) to anon, authenticated;

grant execute on function public.geo_published_version() to anon, authenticated;

grant execute on function public.get_app_setting(text) to public, anon, authenticated;

grant execute on function public.get_booking_policy_settings() to public, anon, authenticated;

grant execute on function public.get_booking_vendor_card(uuid) to authenticated;
revoke execute on function public.get_booking_vendor_card(uuid) from anon;

grant execute on function public.get_my_profile_avatar(text) to authenticated;
revoke execute on function public.get_my_profile_avatar(text) from anon;

grant execute on function public.get_profile_avatar(uuid,uuid) to anon, authenticated;

grant execute on function public.get_quote_card(uuid) to authenticated;
revoke execute on function public.get_quote_card(uuid) from anon;

grant execute on function public.get_request_abuse_limits() to authenticated;
revoke execute on function public.get_request_abuse_limits() from anon;

grant execute on function public.get_request_booking_id(uuid) to authenticated;
revoke execute on function public.get_request_booking_id(uuid) from anon;

grant execute on function public.get_vendor_earnings_statement(uuid,timestamp with time zone,timestamp with time zone) to public, anon, authenticated;

grant execute on function public.get_visit_check(uuid) to authenticated;
revoke execute on function public.get_visit_check(uuid) from anon;

grant execute on function public.get_whatsapp_first_contact_settings() to anon, authenticated;

grant execute on function public.global_switch_audit_append_only() to public, anon, authenticated;

grant execute on function public.handle_new_user() to public, anon, authenticated;

grant execute on function public.hold_message_media_for_claim(uuid,boolean) to anon, authenticated;

grant execute on function public.hub_list_conversations(text) to authenticated;
revoke execute on function public.hub_list_conversations(text) from anon;

grant execute on function public.hub_mark_read(uuid,text) to authenticated;
revoke execute on function public.hub_mark_read(uuid,text) from anon;

grant execute on function public.hub_unread_total(text) to authenticated;
revoke execute on function public.hub_unread_total(text) from anon;

grant execute on function public.inspection_apply_event(uuid,text,text,jsonb) to authenticated;
revoke execute on function public.inspection_apply_event(uuid,text,text,jsonb) from anon;

grant execute on function public.inspection_booking_take_offer_time() to public, anon, authenticated;

grant execute on function public.inspection_bookings_after_insert() to public, anon, authenticated;

grant execute on function public.inspection_bookings_after_update() to public, anon, authenticated;

grant execute on function public.invoke_process_jobs_cron() to anon, authenticated;

grant execute on function public.is_admin() to public, anon, authenticated;

grant execute on function public.is_own_vendor_user(uuid) to public, anon, authenticated;

grant execute on function public.kick_process_jobs() to anon, authenticated;

grant execute on function public.link_thread_photos_to_request(uuid,uuid,integer) to anon, authenticated;

grant execute on function public.list_avatar_queue(text,integer) to authenticated;
revoke execute on function public.list_avatar_queue(text,integer) from anon;

grant execute on function public.list_my_support_cases(text) to authenticated;
revoke execute on function public.list_my_support_cases(text) from anon;

grant execute on function public.mark_message_media_purged(uuid[]) to anon, authenticated;

grant execute on function public.mark_vendor_lead_status(uuid,text,jsonb) to anon, authenticated;

grant execute on function public.messages_assign_seq() to public, anon, authenticated;

grant execute on function public.messages_keep_vendor_mode_out_of_buyer_chat() to public, anon, authenticated;

grant execute on function public.missions_follow_lifecycle() to public, anon, authenticated;

grant execute on function public.moderation_can_see(uuid,text,text) to authenticated;
revoke execute on function public.moderation_can_see(uuid,text,text) from anon;

grant execute on function public.moderation_due_at(timestamp with time zone) to public, anon, authenticated;

grant execute on function public.moderation_mask_by_rules(text) to authenticated;
revoke execute on function public.moderation_mask_by_rules(text) from anon;

grant execute on function public.moderation_sender_notice(text) to public, anon, authenticated;

grant execute on function public.money_direct_split(integer,numeric,integer,text) to public, anon, authenticated;

grant execute on function public.my_staff_avatar() to authenticated;
revoke execute on function public.my_staff_avatar() from anon;

grant execute on function public.negotiation_agree_deal(uuid) to anon, authenticated;

grant execute on function public.negotiation_list_for_request(uuid) to anon, authenticated;

grant execute on function public.negotiation_propose_counter(uuid,uuid,integer,text,boolean) to anon, authenticated;

grant execute on function public.negotiation_record_vendor_revision(uuid,integer) to anon, authenticated;

grant execute on function public.normalize_web_link(text) to public, anon, authenticated;

grant execute on function public.notices_display_label() to public, anon, authenticated;

grant execute on function public.ops_requeue_unknown_type_dead_letters(text[],boolean) to authenticated;
revoke execute on function public.ops_requeue_unknown_type_dead_letters(text[],boolean) from anon;

grant execute on function public.owns_vendor_folder(text) to authenticated;
revoke execute on function public.owns_vendor_folder(text) from anon;

grant execute on function public.presence_checks_required(text,text) to authenticated;
revoke execute on function public.presence_checks_required(text,text) from anon;

grant execute on function public.process_askalert_job_batch(integer,integer) to anon, authenticated;

grant execute on function public.process_mission_job(jsonb) to anon, authenticated;

grant execute on function public.public_staged_wording_enabled() to anon, authenticated;

grant execute on function public.purge_webhook_event_payloads(integer) to anon, authenticated;

grant execute on function public.purpose_config(text) to public, anon, authenticated;

grant execute on function public.quote_card(quotes) to public, anon, authenticated;

grant execute on function public.quote_service_slug(uuid,uuid) to public, anon, authenticated;

grant execute on function public.quotes_clean_lines() to public, anon, authenticated;

grant execute on function public.quotes_mark_lead_quoted() to public, anon, authenticated;

grant execute on function public.quotes_require_visit_time() to public, anon, authenticated;

grant execute on function public.quotes_validate_type() to public, anon, authenticated;

grant execute on function public.record_db_size() to anon, authenticated;

grant execute on function public.request_abuse_limits() to authenticated;
revoke execute on function public.request_abuse_limits() from anon;

grant execute on function public.request_avatar_upload(text) to authenticated;
revoke execute on function public.request_avatar_upload(text) from anon;

grant execute on function public.request_build_shortlist(uuid) to anon, authenticated;

grant execute on function public.request_compute_instant_quote(uuid,text,integer) to anon, authenticated;

grant execute on function public.request_count_open_quotes(uuid) to authenticated;
revoke execute on function public.request_count_open_quotes(uuid) from anon;

grant execute on function public.request_events_no_change() to public, anon, authenticated;

grant execute on function public.request_is_owned_by_me(uuid) to authenticated;
revoke execute on function public.request_is_owned_by_me(uuid) from anon;

grant execute on function public.request_lifecycle_from_mission(mission_status) to public, anon, authenticated;

grant execute on function public.request_log_unmet_demand(uuid,integer,integer) to anon, authenticated;

grant execute on function public.request_p81_minor(jsonb) to public, anon, authenticated;

grant execute on function public.request_sanitize_lead_payload(jsonb) to public, anon, authenticated;

grant execute on function public.request_skip_inspection(uuid,text) to authenticated;
revoke execute on function public.request_skip_inspection(uuid,text) from anon;

grant execute on function public.request_vendor_document_rescan(uuid) to authenticated;
revoke execute on function public.request_vendor_document_rescan(uuid) from anon;

grant execute on function public.requests_claim_buyer_key() to public, anon, authenticated;

grant execute on function public.requests_fill_summary() to public, anon, authenticated;

grant execute on function public.requests_hide_budget_figure() to public, anon, authenticated;

grant execute on function public.requests_lifecycle_guard() to public, anon, authenticated;

grant execute on function public.requests_lifecycle_record() to public, anon, authenticated;

grant execute on function public.resolve_deep_link(text,text,text,text) to public, anon, authenticated;

grant execute on function public.resolve_request_buyer_user_id(uuid,uuid) to authenticated;
revoke execute on function public.resolve_request_buyer_user_id(uuid,uuid) from anon;

grant execute on function public.respond_skip_inspection(uuid,boolean) to authenticated;
revoke execute on function public.respond_skip_inspection(uuid,boolean) from anon;

grant execute on function public.reviews_notify_vendor() to public, anon, authenticated;

grant execute on function public.run_message_retention() to anon, authenticated;

grant execute on function public.save_vendor_guarantor(text,text,text) to authenticated;
revoke execute on function public.save_vendor_guarantor(text,text,text) from anon;

grant execute on function public.set_my_staff_avatar(text) to authenticated;
revoke execute on function public.set_my_staff_avatar(text) from anon;

grant execute on function public.set_quiet_hours_switch(text,boolean) to authenticated;
revoke execute on function public.set_quiet_hours_switch(text,boolean) from anon;

grant execute on function public.set_staged_wording(boolean) to authenticated;
revoke execute on function public.set_staged_wording(boolean) from anon;

grant execute on function public.set_updated_at() to public, anon, authenticated;

grant execute on function public.set_vendor_whatsapp_alerts(boolean) to authenticated;
revoke execute on function public.set_vendor_whatsapp_alerts(boolean) from anon;

grant execute on function public.set_wa_vendor_template_approved(text,boolean) to authenticated;
revoke execute on function public.set_wa_vendor_template_approved(text,boolean) from anon;

grant execute on function public.set_whatsapp_marketing_optin(boolean) to authenticated;
revoke execute on function public.set_whatsapp_marketing_optin(boolean) from anon;

grant execute on function public.submit_support_case(text,text,uuid,text,text,text) to authenticated;
revoke execute on function public.submit_support_case(text,text,uuid,text,text,text) from anon;

grant execute on function public.submit_vendor_profile() to authenticated;
revoke execute on function public.submit_vendor_profile() from anon;

grant execute on function public.support_case_reply(text,uuid,text) to authenticated;
revoke execute on function public.support_case_reply(text,uuid,text) from anon;

grant execute on function public.support_options(text) to authenticated;
revoke execute on function public.support_options(text) from anon;

grant execute on function public.support_start_photo(text,uuid,text) to authenticated;
revoke execute on function public.support_start_photo(text,uuid,text) from anon;

grant execute on function public.support_submit_photo(uuid) to authenticated;
revoke execute on function public.support_submit_photo(uuid) from anon;

grant execute on function public.threads_bump_desk_seq() to public, anon, authenticated;

grant execute on function public.threads_reopen_on_inbound() to public, anon, authenticated;

grant execute on function public.transition_mission(uuid,mission_status,text) to anon, authenticated;

grant execute on function public.usage_count_for_meter(uuid,text,text,timestamp with time zone) to authenticated;
revoke execute on function public.usage_count_for_meter(uuid,text,text,timestamp with time zone) from anon;

grant execute on function public.vendor_ask_question(uuid,uuid,text) to authenticated;
revoke execute on function public.vendor_ask_question(uuid,uuid,text) from anon;

grant execute on function public.vendor_cancel_change_request(uuid) to authenticated;
revoke execute on function public.vendor_cancel_change_request(uuid) from anon;

grant execute on function public.vendor_covers_request_area(text[],text) to anon, authenticated;

grant execute on function public.vendor_dashboard_stats() to authenticated;
revoke execute on function public.vendor_dashboard_stats() from anon;

grant execute on function public.vendor_decline_lead(uuid,text) to authenticated;
revoke execute on function public.vendor_decline_lead(uuid,text) from anon;

grant execute on function public.vendor_document_approval_blockers(uuid) to authenticated;
revoke execute on function public.vendor_document_approval_blockers(uuid) from anon;

grant execute on function public.vendor_get_lead(uuid) to authenticated;
revoke execute on function public.vendor_get_lead(uuid) from anon;

grant execute on function public.vendor_lead_booking(uuid) to authenticated;
revoke execute on function public.vendor_lead_booking(uuid) from anon;

grant execute on function public.vendor_lead_open_chat(uuid) to authenticated;
revoke execute on function public.vendor_lead_open_chat(uuid) from anon;

grant execute on function public.vendor_leads_strip_budget() to public, anon, authenticated;

grant execute on function public.vendor_list_bookings() to authenticated;
revoke execute on function public.vendor_list_bookings() from anon;

grant execute on function public.vendor_list_earnings() to authenticated;
revoke execute on function public.vendor_list_earnings() from anon;

grant execute on function public.vendor_list_leads() to authenticated;
revoke execute on function public.vendor_list_leads() from anon;

grant execute on function public.vendor_mark_booking_completed(uuid) to authenticated;
revoke execute on function public.vendor_mark_booking_completed(uuid) from anon;

grant execute on function public.vendor_profile_missing_fields(vendor_profiles) to public, anon, authenticated;

grant execute on function public.vendor_profiles_guard() to public, anon, authenticated;

grant execute on function public.vendor_profiles_review_items_reset() to public, anon, authenticated;

grant execute on function public.vendor_request_change(uuid,integer,text,text) to authenticated;
revoke execute on function public.vendor_request_change(uuid,integer,text,text) from anon;

grant execute on function public.vendor_requirements_met(uuid) to authenticated;
revoke execute on function public.vendor_requirements_met(uuid) from anon;

grant execute on function public.vendor_resolve_booking_change(uuid,text,text) to authenticated;
revoke execute on function public.vendor_resolve_booking_change(uuid,text,text) from anon;

grant execute on function public.vendor_review_open_checks(uuid) to authenticated;
revoke execute on function public.vendor_review_open_checks(uuid) from anon;

grant execute on function public.vendor_review_required_checks(uuid) to authenticated;
revoke execute on function public.vendor_review_required_checks(uuid) from anon;

grant execute on function public.vendor_revise_quote(uuid,integer,jsonb,text,text) to authenticated;
revoke execute on function public.vendor_revise_quote(uuid,integer,jsonb,text,text) from anon;

grant execute on function public.vendor_safe_json(jsonb) to authenticated;
revoke execute on function public.vendor_safe_json(jsonb) from anon;

grant execute on function public.vendor_safe_text(text) to authenticated;
revoke execute on function public.vendor_safe_text(text) from anon;

grant execute on function public.vendor_scanner_configured() to authenticated;
revoke execute on function public.vendor_scanner_configured() from anon;

grant execute on function public.vendor_schedule_booking(uuid,timestamp with time zone,text) to authenticated;
revoke execute on function public.vendor_schedule_booking(uuid,timestamp with time zone,text) from anon;

grant execute on function public.vendor_start_booking(uuid) to authenticated;
revoke execute on function public.vendor_start_booking(uuid) from anon;

grant execute on function public.vendor_start_change_work(uuid) to authenticated;
revoke execute on function public.vendor_start_change_work(uuid) from anon;

grant execute on function public.vendor_start_visit_photo(uuid,text,boolean,boolean) to authenticated;
revoke execute on function public.vendor_start_visit_photo(uuid,text,boolean,boolean) from anon;

grant execute on function public.vendor_step_for_item(text) to public, anon, authenticated;

grant execute on function public.vendor_submit_visit_photo(uuid) to authenticated;
revoke execute on function public.vendor_submit_visit_photo(uuid) from anon;

grant execute on function public.vendor_whatsapp_confirm_link(text,uuid) to anon, authenticated;

grant execute on function public.vendor_whatsapp_set_alerts_paused(boolean) to anon, authenticated;

grant execute on function public.vendor_whatsapp_start_link(text) to anon, authenticated;

grant execute on function public.vendor_withdraw_quote(uuid) to authenticated;
revoke execute on function public.vendor_withdraw_quote(uuid) from anon;

grant execute on function public.visit_photo_view(uuid) to authenticated;
revoke execute on function public.visit_photo_view(uuid) from anon;

grant execute on function public.whatsapp_fail_reason(text) to public, anon, authenticated;

notify pgrst, 'reload schema';
