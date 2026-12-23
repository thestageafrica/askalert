-- Rollback of 20261211000194_lockdown_table_access. This re-opens what the migration closed.

drop policy if exists app_settings_admin_read on public.app_settings;
drop policy if exists db_size_snapshots_admin_read on public.db_size_snapshots;

drop policy if exists notifications_anon_own on public.notifications;
create policy notifications_anon_own on public.notifications for all to anon
  using ((user_id = 'demo-buyer'::text))
  with check ((user_id = 'demo-buyer'::text));

drop policy if exists notification_preferences_anon_own on public.notification_preferences;
create policy notification_preferences_anon_own on public.notification_preferences for all to anon
  using ((user_id = 'demo-buyer'::text))
  with check ((user_id = 'demo-buyer'::text));

drop policy if exists push_subscriptions_anon_own on public.push_subscriptions;
create policy push_subscriptions_anon_own on public.push_subscriptions for all to anon
  using ((user_id = 'demo-buyer'::text))
  with check ((user_id = 'demo-buyer'::text));

drop policy if exists app_settings_public_read on public.app_settings;
create policy app_settings_public_read on public.app_settings for select to anon, authenticated
  using (true);

drop policy if exists db_size_snapshots_anon_read on public.db_size_snapshots;
create policy db_size_snapshots_anon_read on public.db_size_snapshots for select to anon, authenticated
  using (true);

revoke update (display_name, phone_e164, avatar_url, deletion_requested_at) on public.profiles from authenticated;

grant select,insert,update,delete on public.admin_invitations to anon;

grant select,insert,update,delete on public.admin_invitations to authenticated;

grant select,insert,update,delete on public.admin_notification_reads to anon;

grant select,insert,update,delete on public.admin_notification_reads to authenticated;

grant select,insert,update,delete on public.admin_notifications to anon;

grant select,insert,update,delete on public.admin_notifications to authenticated;

grant select,insert,update,delete on public.admin_sound_settings to anon;

grant select,insert,update,delete on public.admin_sound_settings to authenticated;

grant select,insert,update,delete on public.admin_thread_reads to anon;

grant select,insert,update,delete on public.admin_thread_reads to authenticated;

grant select,insert,update,delete on public.agent_decisions to anon;

grant select,insert,update,delete on public.agent_decisions to authenticated;

grant select,insert,update,delete on public.agent_suggestions to anon;

grant select,insert,update,delete on public.agent_suggestions to authenticated;

grant select,insert,update,delete on public.app_runtime_config to anon;

grant select,insert,update,delete on public.app_runtime_config to authenticated;

grant select on public.app_settings to anon;

grant select on public.app_settings to authenticated;

grant select,insert,update,delete on public.area_fee_tiers to anon;

grant select,insert,update,delete on public.area_fee_tiers to authenticated;

grant select,insert,update,delete on public.areas to anon;

grant select,insert,update,delete on public.areas to authenticated;

grant select,insert,update,delete on public.audit_log to anon;

grant select,insert,update,delete on public.audit_log to authenticated;

grant select,insert,update,delete on public.autopilot_runs to anon;

grant select,insert,update,delete on public.autopilot_runs to authenticated;

grant select,insert,update,delete on public.booking_appeals to anon;

grant select,insert,update,delete on public.booking_appeals to authenticated;

grant select,insert,update,delete on public.booking_change_requests to anon;

grant select,insert,update,delete on public.booking_change_requests to authenticated;

grant select,insert,update,delete on public.booking_closure_state to anon;

grant select,insert,update,delete on public.booking_closure_state to authenticated;

grant select on public.booking_events to authenticated;

grant select on public.booking_extra_work to authenticated;

grant select,insert,update,delete on public.booking_job_quotes to anon;

grant select,insert,update,delete on public.booking_job_quotes to authenticated;

grant select on public.booking_migration_report to authenticated;

grant select on public.booking_policy_settings to authenticated;

grant select,insert,update,delete on public.booking_visit_changes to anon;

grant select,insert,update,delete on public.booking_visit_changes to authenticated;

grant select,insert,update,delete on public.bookings to anon;

grant select,insert,update,delete on public.bookings to authenticated;

grant select,insert,update,delete on public.buyer_update_deliveries to anon;

grant select,insert,update,delete on public.buyer_update_deliveries to authenticated;

grant select,insert,update,delete on public.canned_replies to anon;

grant select,insert,update,delete on public.canned_replies to authenticated;

grant select,insert,update,delete on public.catalog_aliases to anon;

grant select,insert,update,delete on public.catalog_aliases to authenticated;

grant select,insert,update,delete on public.catalog_attributes to anon;

grant select,insert,update,delete on public.catalog_attributes to authenticated;

grant select on public.catalog_category_rules to authenticated;

grant select on public.catalog_drafts to authenticated;

grant select,insert,update,delete on public.catalog_gaps to anon;

grant select,insert,update,delete on public.catalog_gaps to authenticated;

grant select,insert,update,delete on public.catalog_restructure_log to anon;

grant select,insert,update,delete on public.catalog_restructure_log to authenticated;

grant select on public.catalog_service_rules to authenticated;

grant select on public.catalog_surface_reports to authenticated;

grant select,insert,update,delete on public.catalog_versions to anon;

grant select,insert,update,delete on public.catalog_versions to authenticated;

grant select,insert,update,delete on public.categories to anon;

grant select,insert,update,delete on public.categories to authenticated;

grant select,insert,update,delete on public.category_areas to anon;

grant select,insert,update,delete on public.category_areas to authenticated;

grant select,insert,update,delete on public.category_attributes to anon;

grant select,insert,update,delete on public.category_attributes to authenticated;

grant select,insert,update,delete on public.category_types to anon;

grant select,insert,update,delete on public.category_types to authenticated;

grant select,insert,update,delete on public.category_versions to anon;

grant select,insert,update,delete on public.category_versions to authenticated;

grant select,insert,update,delete on public.channel_bindings to anon;

grant select,insert,update,delete on public.channel_bindings to authenticated;

grant select,insert,update,delete on public.channel_outbox to anon;

grant select,insert,update,delete on public.channel_outbox to authenticated;

grant select,insert,update,delete on public.chat_payment_flags to anon;

grant select,insert,update,delete on public.chat_payment_flags to authenticated;

grant select,insert,update,delete on public.claims to anon;

grant select,insert,update,delete on public.claims to authenticated;

grant select,insert,update,delete on public.consents to anon;

grant select,insert,update,delete on public.consents to authenticated;

grant select,insert,update,delete on public.conversation_abuse_reports to anon;

grant select,insert,update,delete on public.conversation_abuse_reports to authenticated;

grant select,insert,update,delete on public.conversation_participants to anon;

grant select,insert,update,delete on public.conversation_participants to authenticated;

grant select,insert,update,delete on public.conversation_reads to anon;

grant select,insert,update,delete on public.conversation_reads to authenticated;

grant select,insert,update,delete on public.conversation_state to anon;

grant select,insert,update,delete on public.conversation_state to authenticated;

grant select,insert,update,delete on public.conversations to anon;

grant select,insert,update,delete on public.conversations to authenticated;

grant select,insert,update,delete on public.credit_ledger to anon;

grant select,insert,update,delete on public.credit_ledger to authenticated;

grant select,insert,update,delete on public.credit_transactions to anon;

grant select,insert,update,delete on public.credit_transactions to authenticated;

grant select,insert,update,delete on public.credit_wallets to anon;

grant select,insert,update,delete on public.credit_wallets to authenticated;

grant select,insert,update,delete on public.db_size_snapshots to anon;

grant select,insert,update,delete on public.db_size_snapshots to authenticated;

grant select,insert,update,delete on public.deals to anon;

grant select,insert,update,delete on public.deals to authenticated;

grant select,insert,update,delete on public.desk_away_sends to anon;

grant select,insert,update,delete on public.desk_away_sends to authenticated;

grant select,insert,update,delete on public.desk_escalation_emails to anon;

grant select,insert,update,delete on public.desk_escalation_emails to authenticated;

grant select,insert,update,delete on public.desk_settings to anon;

grant select,insert,update,delete on public.desk_settings to authenticated;

grant select,insert,update,delete on public.entitlement_consumptions to anon;

grant select,insert,update,delete on public.entitlement_consumptions to authenticated;

grant select on public.geo_drafts to authenticated;

grant select,insert,update,delete on public.geo_nodes to anon;

grant select,insert,update,delete on public.geo_nodes to authenticated;

grant select on public.geo_versions to authenticated;

grant select on public.global_switch_audit to authenticated;

grant select,insert,update,delete on public.goodwill_entries to anon;

grant select,insert,update,delete on public.goodwill_entries to authenticated;

grant select,insert,update,delete on public.identity_checks to anon;

grant select,insert,update,delete on public.identity_checks to authenticated;

grant select,insert,update,delete on public.inspection_bookings to anon;

grant select,insert,update,delete on public.inspection_bookings to authenticated;

grant select,insert,update,delete on public.inspection_events to anon;

grant select,insert,update,delete on public.inspection_events to authenticated;

grant select,insert,update,delete on public.inspection_fee_tier_limits to anon;

grant select,insert,update,delete on public.inspection_fee_tier_limits to authenticated;

grant select,insert,update,delete on public.invoice_sequences to anon;

grant select,insert,update,delete on public.invoice_sequences to authenticated;

grant select,insert,update,delete on public.invoices to anon;

grant select,insert,update,delete on public.invoices to authenticated;

grant select,insert,update,delete on public.job_dead_letters to anon;

grant select,insert,update,delete on public.job_dead_letters to authenticated;

grant select,insert,update,delete on public.job_price_cases to anon;

grant select,insert,update,delete on public.job_price_cases to authenticated;

grant select,insert,update,delete on public.lead_delivery_attempts to anon;

grant select,insert,update,delete on public.lead_delivery_attempts to authenticated;

grant select,insert,update,delete on public.ledger_entries to anon;

grant select,insert,update,delete on public.ledger_entries to authenticated;

grant select,insert,update,delete on public.message_media to anon;

grant select,insert,update,delete on public.message_media to authenticated;

grant select,insert,update,delete on public.message_status_events to anon;

grant select,insert,update,delete on public.message_status_events to authenticated;

grant select,insert,update,delete on public.messages to anon;

grant select,insert,update,delete on public.messages to authenticated;

grant select,insert,update,delete on public.mission_candidates to anon;

grant select,insert,update,delete on public.mission_candidates to authenticated;

grant select,insert,update,delete on public.missions to anon;

grant select,insert,update,delete on public.missions to authenticated;

grant select,insert,update,delete on public.negotiation_events to anon;

grant select,insert,update,delete on public.negotiation_events to authenticated;

grant select,insert,update,delete on public.negotiation_sessions to anon;

grant select,insert,update,delete on public.negotiation_sessions to authenticated;

grant select,insert,update,delete on public.ng_banks to anon;

grant select,insert,update,delete on public.ng_banks to authenticated;

grant select on public.notification_channel_prefs to authenticated;

grant select,insert,update,delete on public.notification_preferences to anon;

grant select,insert,update,delete on public.notification_preferences to authenticated;

grant select on public.notification_templates to authenticated;

grant select,insert,update,delete on public.notifications to anon;

grant select,update on public.notifications to authenticated;

grant select,insert,update,delete on public.offers to anon;

grant select,insert,update,delete on public.offers to authenticated;

grant select,insert,update,delete on public.pay_sequences to anon;

grant select,insert,update,delete on public.pay_sequences to authenticated;

grant select,insert,update,delete on public.payment_attempts to anon;

grant select on public.payment_attempts to authenticated;

grant select,insert,update,delete on public.payment_events to anon;

grant select,insert,update,delete on public.payment_events to authenticated;

grant select,insert,update,delete on public.payment_provider_settings to anon;

grant select,insert,update,delete on public.payment_provider_settings to authenticated;

grant select,insert,update,delete on public.payments to anon;

grant select on public.payments to authenticated;

grant select,insert,update,delete on public.payouts to anon;

grant select,insert,update,delete on public.payouts to authenticated;

grant select,insert,update,delete on public.phone_lookup_events to anon;

grant select,insert,update,delete on public.phone_lookup_events to authenticated;

grant select,insert,update,delete on public.phone_verification_codes to anon;

grant select,insert,update,delete on public.phone_verification_codes to authenticated;

grant select,insert,update,delete on public.phone_verify_attempts to anon;

grant select,insert,update,delete on public.phone_verify_attempts to authenticated;

grant select,insert,update,delete on public.plan_versions to anon;

grant select,insert,update,delete on public.plan_versions to authenticated;

grant select,insert,update,delete on public.plans to anon;

grant select,insert,update,delete on public.plans to authenticated;

grant select,insert,update,delete on public.processor_fees to anon;

grant select,insert,update,delete on public.processor_fees to authenticated;

grant select,insert,update,delete on public.profile_avatars to anon;

grant select,insert,update,delete on public.profile_avatars to authenticated;

grant select,insert,update,delete on public.profiles to anon;

grant select,insert,update,delete on public.profiles to authenticated;

grant select on public.push_event_deliveries to authenticated;

grant select,insert,update,delete on public.push_subscriptions to anon;

grant select on public.push_subscriptions to authenticated;

grant select,insert,update,delete on public.quote_revisions to anon;

grant select,insert,update,delete on public.quote_revisions to authenticated;

grant select,insert,update,delete on public.quotes to anon;

grant select,insert,update,delete on public.quotes to authenticated;

grant select,insert,update,delete on public.rate_settings to anon;

grant select,insert,update,delete on public.rate_settings to authenticated;

grant select,insert,update,delete on public.refund_requests to anon;

grant select,insert,update,delete on public.refund_requests to authenticated;

grant select,insert,update,delete on public.refunds to anon;

grant select,insert,update,delete on public.refunds to authenticated;

grant select,insert,update,delete on public.reminder_wa_decisions to anon;

grant select,insert,update,delete on public.reminder_wa_decisions to authenticated;

grant select on public.request_items to authenticated;

grant select,insert,update,delete on public.request_matches to anon;

grant select,insert,update,delete on public.request_matches to authenticated;

grant select,insert,update,delete on public.request_media to anon;

grant select,insert,update,delete on public.request_media to authenticated;

grant select,insert,update,delete on public.request_vendor_exclusions to anon;

grant select,insert,update,delete on public.request_vendor_exclusions to authenticated;

grant select,insert,update,delete on public.requests to anon;

grant select,insert,update,delete on public.requests to authenticated;

grant select,insert,update,delete on public.reviews to anon;

grant select,insert,update,delete on public.reviews to authenticated;

grant select,insert,update,delete on public.saved_vendors to anon;

grant select,insert,update,delete on public.saved_vendors to authenticated;

grant select,insert,update,delete on public.service_types to anon;

grant select,insert,update,delete on public.service_types to authenticated;

grant select,insert,update,delete on public.services to anon;

grant select,insert,update,delete on public.services to authenticated;

grant select,insert,update,delete on public.stt_transcripts to anon;

grant select,insert,update,delete on public.stt_transcripts to authenticated;

grant select,insert,update,delete on public.subscriptions to anon;

grant select,insert,update,delete on public.subscriptions to authenticated;

grant select,insert,update,delete on public.support_tickets to anon;

grant select,insert,update,delete on public.support_tickets to authenticated;

grant select,insert,update,delete on public.threads to anon;

grant select,insert,update,delete on public.threads to authenticated;

grant select,insert,update,delete on public.unmet_demand to anon;

grant select,insert,update,delete on public.unmet_demand to authenticated;

grant select,insert,update,delete on public.usage_events to anon;

grant select,insert,update,delete on public.usage_events to authenticated;

grant select,insert,update,delete on public.user_roles to anon;

grant select,insert,update,delete on public.user_roles to authenticated;

grant select,insert,update,delete on public.user_settings to anon;

grant select,insert,update,delete on public.user_settings to authenticated;

grant select,insert,update,delete on public.vendor_addons to anon;

grant select,insert,update,delete on public.vendor_addons to authenticated;

grant select,insert,update,delete on public.vendor_bank_accounts to anon;

grant select,insert,update,delete on public.vendor_bank_accounts to authenticated;

grant select,insert,update,delete on public.vendor_bank_checks to anon;

grant select,insert,update,delete on public.vendor_bank_checks to authenticated;

grant select,insert,update,delete on public.vendor_bank_wa_notices to anon;

grant select,insert,update,delete on public.vendor_bank_wa_notices to authenticated;

grant select,insert,update,delete on public.vendor_categories to anon;

grant select,insert,update,delete on public.vendor_categories to authenticated;

grant select,insert,update,delete on public.vendor_documents to anon;

grant select,insert,delete on public.vendor_documents to authenticated;

grant select,insert,update,delete on public.vendor_intake_drafts to anon;

grant select,insert,update,delete on public.vendor_intake_drafts to authenticated;

grant select,insert,update,delete on public.vendor_leads to anon;

grant select,insert,update,delete on public.vendor_leads to authenticated;

grant select,insert,update,delete on public.vendor_payout_details to anon;

grant select,insert,update,delete on public.vendor_payout_details to authenticated;

grant select,insert,update,delete on public.vendor_profiles to anon;

grant select,insert,update,delete on public.vendor_profiles to authenticated;

grant select,insert,update,delete on public.vendor_rate_cards to anon;

grant select,insert,update,delete on public.vendor_rate_cards to authenticated;

grant select,insert,update,delete on public.vendor_rates to anon;

grant select,insert,update,delete on public.vendor_rates to authenticated;

grant select,insert,update,delete on public.vendor_requirements to anon;

grant select,insert,update,delete on public.vendor_requirements to authenticated;

grant select,insert,update,delete on public.vendor_service_types to anon;

grant select,insert,update,delete on public.vendor_service_types to authenticated;

grant select,insert,update,delete on public.vendor_services to anon;

grant select,insert,update,delete on public.vendor_services to authenticated;

grant select,insert,update,delete on public.vendor_slot_holds to anon;

grant select,insert,update,delete on public.vendor_slot_holds to authenticated;

grant select,insert,update,delete on public.vendor_strikes to anon;

grant select,insert,update,delete on public.vendor_strikes to authenticated;

grant select,insert,update,delete on public.vendor_types to anon;

grant select,insert,update,delete on public.vendor_types to authenticated;

grant select,insert,update,delete on public.vendor_wa_alerts to anon;

grant select,insert,update,delete on public.vendor_wa_alerts to authenticated;

grant select,insert,update,delete on public.vendor_whatsapp_link_codes to anon;

grant select,insert,update,delete on public.vendor_whatsapp_link_codes to authenticated;

grant select,insert,update,delete on public.vendor_whatsapp_links to anon;

grant select,insert,update,delete on public.vendor_whatsapp_links to authenticated;

grant select,insert,update,delete on public.verified_phones to anon;

grant select,insert,update,delete on public.verified_phones to authenticated;

grant select,insert,update,delete on public.visit_cases to anon;

grant select,insert,update,delete on public.visit_cases to authenticated;

grant select,insert,update,delete on public.watchdog_runs to anon;

grant select,insert,update,delete on public.watchdog_runs to authenticated;

grant select,insert,update,delete on public.watchdog_settings to anon;

grant select,insert,update,delete on public.watchdog_settings to authenticated;

grant select,insert,update,delete on public.webhook_events to anon;

grant select,insert,update,delete on public.webhook_events to authenticated;

grant select,insert,update,delete on public.whatsapp_admin_actions to anon;

grant select,insert,update,delete on public.whatsapp_admin_actions to authenticated;

grant select,insert,update,delete on public.whatsapp_buyers to anon;

grant select,insert,update,delete on public.whatsapp_buyers to authenticated;

grant select,insert,update,delete on public.whatsapp_claim_tokens to anon;

grant select,insert,update,delete on public.whatsapp_claim_tokens to authenticated;

grant select,insert,update,delete on public.whatsapp_identities to anon;

grant select,insert,update,delete on public.whatsapp_identities to authenticated;

grant select,insert,update,delete on public.whatsapp_identity_consents to anon;

grant select,insert,update,delete on public.whatsapp_identity_consents to authenticated;

grant select,insert,update,delete on public.whatsapp_inbound_rate to anon;

grant select,insert,update,delete on public.whatsapp_inbound_rate to authenticated;

grant select on public.whatsapp_marketing_consents to authenticated;

grant select,insert,update,delete on public.whatsapp_media_rate to anon;

grant select,insert,update,delete on public.whatsapp_media_rate to authenticated;

grant select,insert,update,delete on public.whatsapp_outbox to anon;

grant select,insert,update,delete on public.whatsapp_outbox to authenticated;

grant select,insert,update,delete on public.whatsapp_pending_actions to anon;

grant select,insert,update,delete on public.whatsapp_pending_actions to authenticated;

grant select,insert,update,delete on public.whatsapp_stt_daily to anon;

grant select,insert,update,delete on public.whatsapp_stt_daily to authenticated;

grant select on public.whatsapp_template_fallback_log to authenticated;

grant select,insert,update,delete on public.whatsapp_templates to anon;

grant select,insert,update,delete on public.whatsapp_templates to authenticated;

grant select,insert,update,delete on public.whatsapp_usage_events to anon;

grant select,insert,update,delete on public.whatsapp_usage_events to authenticated;

notify pgrst, 'reload schema';
