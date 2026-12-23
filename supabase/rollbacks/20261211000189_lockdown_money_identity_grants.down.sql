-- Rollback of 20261211000189_lockdown_money_identity_grants. This re-opens what the migration closed.

grant execute on function public.admin_accept_invitation() to anon, authenticated;

grant execute on function public.admin_check_payment_flag(uuid,text) to authenticated;
revoke execute on function public.admin_check_payment_flag(uuid,text) from anon;

grant execute on function public.admin_decide_bank_review(uuid,boolean,text) to authenticated;
revoke execute on function public.admin_decide_bank_review(uuid,boolean,text) from anon;

grant execute on function public.admin_decide_refund_request(uuid,text,text) to authenticated;
revoke execute on function public.admin_decide_refund_request(uuid,text,text) from anon;

grant execute on function public.admin_fees_report(timestamp with time zone,timestamp with time zone) to public, anon, authenticated;

grant execute on function public.admin_get_payment_provider_settings() to authenticated;
revoke execute on function public.admin_get_payment_provider_settings() from anon;

grant execute on function public.admin_get_rate_settings_history(integer) to public, anon, authenticated;

grant execute on function public.admin_get_user_phone(uuid) to authenticated;
revoke execute on function public.admin_get_user_phone(uuid) from anon;

grant execute on function public.admin_grant_credits(uuid,text,integer,text) to authenticated;
revoke execute on function public.admin_grant_credits(uuid,text,integer,text) from anon;

grant execute on function public.admin_grant_plan(uuid,text,text,integer,text) to authenticated;
revoke execute on function public.admin_grant_plan(uuid,text,text,integer,text) from anon;

grant execute on function public.admin_ledger_integrity_check() to public, anon, authenticated;

grant execute on function public.admin_list_bank_reviews(text) to authenticated;
revoke execute on function public.admin_list_bank_reviews(text) from anon;

grant execute on function public.admin_list_fee_limits() to authenticated;
revoke execute on function public.admin_list_fee_limits() from anon;

grant execute on function public.admin_list_my_roles() to anon, authenticated;

grant execute on function public.admin_list_payment_flags() to authenticated;
revoke execute on function public.admin_list_payment_flags() from anon;

grant execute on function public.admin_list_payments(text,integer,integer) to authenticated;
revoke execute on function public.admin_list_payments(text,integer,integer) from anon;

grant execute on function public.admin_list_payouts(text,integer,integer) to authenticated;
revoke execute on function public.admin_list_payouts(text,integer,integer) from anon;

grant execute on function public.admin_list_price_cases() to authenticated;
revoke execute on function public.admin_list_price_cases() from anon;

grant execute on function public.admin_payout_reconciliation(text) to authenticated;
revoke execute on function public.admin_payout_reconciliation(text) from anon;

grant execute on function public.admin_record_payout_settlement(uuid,integer) to authenticated;
revoke execute on function public.admin_record_payout_settlement(uuid,integer) from anon;

grant execute on function public.admin_release_payout(uuid,text) to authenticated;
revoke execute on function public.admin_release_payout(uuid,text) from anon;

grant execute on function public.admin_release_verified_phone(uuid,text) to authenticated;
revoke execute on function public.admin_release_verified_phone(uuid,text) from anon;

grant execute on function public.admin_resolve_identity_check(uuid,text,text) to authenticated;
revoke execute on function public.admin_resolve_identity_check(uuid,text,text) from anon;

grant execute on function public.admin_resolve_price_case(uuid,text,text) to authenticated;
revoke execute on function public.admin_resolve_price_case(uuid,text,text) from anon;

grant execute on function public.admin_retry_payout(uuid) to authenticated;
revoke execute on function public.admin_retry_payout(uuid) from anon;

grant execute on function public.admin_reveal_guarantor_phone(uuid,text) to authenticated;
revoke execute on function public.admin_reveal_guarantor_phone(uuid,text) from anon;

grant execute on function public.admin_revoke_credits(uuid,text,integer,text) to authenticated;
revoke execute on function public.admin_revoke_credits(uuid,text,integer,text) from anon;

grant execute on function public.admin_revoke_plan(uuid,text,text) to authenticated;
revoke execute on function public.admin_revoke_plan(uuid,text,text) from anon;

grant execute on function public.admin_save_payment_provider_settings(jsonb) to authenticated;
revoke execute on function public.admin_save_payment_provider_settings(jsonb) from anon;

grant execute on function public.admin_set_agent_price(text,numeric,numeric,numeric,boolean) to authenticated;
revoke execute on function public.admin_set_agent_price(text,numeric,numeric,numeric,boolean) from anon;

grant execute on function public.admin_set_fee_limit(text,text,text,integer,integer) to authenticated;
revoke execute on function public.admin_set_fee_limit(text,text,text,integer,integer) from anon;

grant execute on function public.admin_set_fee_tier(text,text) to authenticated;
revoke execute on function public.admin_set_fee_tier(text,text) from anon;

grant execute on function public.admin_set_user_role_status(uuid,text,text,text) to anon, authenticated;

grant execute on function public.admin_set_vendor_subaccount(uuid,text) to authenticated;
revoke execute on function public.admin_set_vendor_subaccount(uuid,text) from anon;

grant execute on function public.admin_update_rate_settings(jsonb,timestamp with time zone,text) to authenticated;
revoke execute on function public.admin_update_rate_settings(jsonb,timestamp with time zone,text) from anon;

grant execute on function public.admin_void_credits(uuid,text,integer,text) to anon, authenticated;

grant execute on function public.assert_ledger_group_balanced(uuid) to public, anon, authenticated;

grant execute on function public.booking_buyer_accept_job_price(uuid,integer) to authenticated;
revoke execute on function public.booking_buyer_accept_job_price(uuid,integer) from anon;

grant execute on function public.booking_buyer_counter_job_price(uuid,integer,integer) to authenticated;
revoke execute on function public.booking_buyer_counter_job_price(uuid,integer,integer) from anon;

grant execute on function public.booking_buyer_decline_job_price(uuid,integer,text) to authenticated;
revoke execute on function public.booking_buyer_decline_job_price(uuid,integer,text) from anon;

grant execute on function public.booking_buyer_remind_price(uuid,integer) to authenticated;
revoke execute on function public.booking_buyer_remind_price(uuid,integer) from anon;

grant execute on function public.booking_buyer_report_price(uuid,integer,text) to authenticated;
revoke execute on function public.booking_buyer_report_price(uuid,integer,text) from anon;

grant execute on function public.booking_caller_role(bookings) to public, anon, authenticated;

grant execute on function public.booking_fee_paid_minor(uuid) to public, anon, authenticated;

grant execute on function public.booking_vendor_send_job_price(uuid,integer,integer,boolean,boolean,text) to authenticated;
revoke execute on function public.booking_vendor_send_job_price(uuid,integer,integer,boolean,boolean,text) from anon;

grant execute on function public.bookings_default_stage_plan() to public, anon, authenticated;

grant execute on function public.bookings_payout_gates() to public, anon, authenticated;

grant execute on function public.buyer_accept_fixed_price(uuid) to authenticated;
revoke execute on function public.buyer_accept_fixed_price(uuid) from anon;

grant execute on function public.buyer_accept_quote(uuid) to authenticated;
revoke execute on function public.buyer_accept_quote(uuid) from anon;

grant execute on function public.buyer_accept_quote_choice(uuid,integer) to authenticated;
revoke execute on function public.buyer_accept_quote_choice(uuid,integer) from anon;

grant execute on function public.buyer_checkout_quote(uuid,text) to authenticated;
revoke execute on function public.buyer_checkout_quote(uuid,text) from anon;

grant execute on function public.buyer_decline_fixed_price(uuid) to authenticated;
revoke execute on function public.buyer_decline_fixed_price(uuid) from anon;

grant execute on function public.buyer_get_invoice(uuid) to authenticated;
revoke execute on function public.buyer_get_invoice(uuid) from anon;

grant execute on function public.buyer_get_payment_attempt_tx_ref(uuid,text) to public, anon, authenticated;

grant execute on function public.buyer_initiate_booking_payment(uuid,text) to authenticated;
revoke execute on function public.buyer_initiate_booking_payment(uuid,text) from anon;

grant execute on function public.buyer_initiate_inspection_job_payment(uuid,text) to authenticated;
revoke execute on function public.buyer_initiate_inspection_job_payment(uuid,text) from anon;

grant execute on function public.buyer_initiate_inspection_payment(uuid,text) to authenticated;
revoke execute on function public.buyer_initiate_inspection_payment(uuid,text) from anon;

grant execute on function public.buyer_initiate_plan_payment(text,text) to authenticated;
revoke execute on function public.buyer_initiate_plan_payment(text,text) from anon;

grant execute on function public.buyer_list_payments() to authenticated;
revoke execute on function public.buyer_list_payments() from anon;

grant execute on function public.buyer_poll_payment_status(uuid) to authenticated;
revoke execute on function public.buyer_poll_payment_status(uuid) from anon;

grant execute on function public.buyer_sandbox_complete_payment(uuid) to authenticated;
revoke execute on function public.buyer_sandbox_complete_payment(uuid) from anon;

grant execute on function public.cancel_payment_invoice(uuid) to public, anon, authenticated;

grant execute on function public.cancel_phone_verification() to authenticated;
revoke execute on function public.cancel_phone_verification() from anon;

grant execute on function public.claim_whatsapp_identity_for_user(uuid,text) to anon, authenticated;

grant execute on function public.claim_whatsapp_outbox(integer,integer,text) to anon, authenticated;

grant execute on function public.compute_stage_plan(text,boolean) to public, anon, authenticated;

grant execute on function public.compute_staged_fee(integer,jsonb) to public, anon, authenticated;

grant execute on function public.consume_entitlement(uuid,text,text,jsonb,text) to authenticated;
revoke execute on function public.consume_entitlement(uuid,text,text,jsonb,text) from anon;

grant execute on function public.consume_entitlement_or_raise(uuid,text,text,jsonb,text) to authenticated;
revoke execute on function public.consume_entitlement_or_raise(uuid,text,text,jsonb,text) from anon;

grant execute on function public.conversation_relay_rate_ok(uuid) to authenticated;
revoke execute on function public.conversation_relay_rate_ok(uuid) from anon;

grant execute on function public.create_booking_payment(uuid,text,text) to authenticated;
revoke execute on function public.create_booking_payment(uuid,text,text) from anon;

grant execute on function public.create_payment_invoice(text,jsonb,text) to authenticated;
revoke execute on function public.create_payment_invoice(text,jsonb,text) from anon;

grant execute on function public.create_whatsapp_claim_token(uuid,text,uuid) to anon, authenticated;

grant execute on function public.credit_ledger_apply(uuid,text,text,integer,text,text,uuid,jsonb) to authenticated;
revoke execute on function public.credit_ledger_apply(uuid,text,text,integer,text,text,uuid,jsonb) from anon;

grant execute on function public.ensure_credit_wallet(uuid,text) to authenticated;
revoke execute on function public.ensure_credit_wallet(uuid,text) from anon;

grant execute on function public.ensure_plan_assignment(uuid,text) to authenticated;
revoke execute on function public.ensure_plan_assignment(uuid,text) from anon;

grant execute on function public.entitlement_credit_cost(text) to authenticated;
revoke execute on function public.entitlement_credit_cost(text) from anon;

grant execute on function public.entitlement_unit_cost(text) to authenticated;
revoke execute on function public.entitlement_unit_cost(text) from anon;

grant execute on function public.expire_stale_invoices() to public, anon, authenticated;

grant execute on function public.generate_check_in_code(text) to authenticated;
revoke execute on function public.generate_check_in_code(text) from anon;

grant execute on function public.get_active_rate_settings() to public, anon, authenticated;

grant execute on function public.get_booking_payment_summary(uuid,text) to authenticated;
revoke execute on function public.get_booking_payment_summary(uuid,text) from anon;

grant execute on function public.get_booking_plan(uuid) to authenticated;
revoke execute on function public.get_booking_plan(uuid) from anon;

grant execute on function public.get_booking_refund_rules() to public, anon, authenticated;

grant execute on function public.get_buyer_invoice(uuid) to public, anon, authenticated;

grant execute on function public.get_my_plan_state(text) to authenticated;
revoke execute on function public.get_my_plan_state(text) from anon;

grant execute on function public.get_next_credit_note_number(integer) to public, anon, authenticated;

grant execute on function public.get_next_invoice_number(integer) to public, anon, authenticated;

grant execute on function public.get_next_pay_number() to public, anon, authenticated;

grant execute on function public.get_payment_invoice(uuid) to authenticated;
revoke execute on function public.get_payment_invoice(uuid) from anon;

grant execute on function public.get_payment_receipt(uuid) to authenticated;
revoke execute on function public.get_payment_receipt(uuid) from anon;

grant execute on function public.get_plan_state_for_user(uuid,text) to authenticated;
revoke execute on function public.get_plan_state_for_user(uuid,text) from anon;

grant execute on function public.get_vendor_payout_detail(uuid) to public, anon, authenticated;

grant execute on function public.has_admin_role(text[]) to authenticated;
revoke execute on function public.has_admin_role(text[]) from anon;

grant execute on function public.inspect_whatsapp_claim_token(text) to anon, authenticated;

grant execute on function public.is_phone_taken(text,uuid) to anon, authenticated;

grant execute on function public.is_service_role() to public, anon, authenticated;

grant execute on function public.ledger_entries_immutable() to public, anon, authenticated;

grant execute on function public.lock_whatsapp_identity(uuid) to anon, authenticated;

grant execute on function public.looks_like_payment_request(text) to public, anon, authenticated;

grant execute on function public.money_inspection_fee_split(integer,numeric,integer) to authenticated;
revoke execute on function public.money_inspection_fee_split(integer,numeric,integer) from anon;

grant execute on function public.normalize_phone_e164(text) to public, anon, authenticated;

grant execute on function public.payment_mode_public() to authenticated;
revoke execute on function public.payment_mode_public() from anon;

grant execute on function public.payments_block_plain_booking_purpose() to public, anon, authenticated;

grant execute on function public.payouts_choose_method() to public, anon, authenticated;

grant execute on function public.payouts_notify_paused() to public, anon, authenticated;

grant execute on function public.phone_verification_status() to authenticated;
revoke execute on function public.phone_verification_status() from anon;

grant execute on function public.plan_features_for_subscription(subscriptions) to authenticated;
revoke execute on function public.plan_features_for_subscription(subscriptions) from anon;

grant execute on function public.plan_limits_for_subscription(subscriptions) to authenticated;
revoke execute on function public.plan_limits_for_subscription(subscriptions) from anon;

grant execute on function public.prepare_payment_attempt(uuid) to authenticated;
revoke execute on function public.prepare_payment_attempt(uuid) from anon;

grant execute on function public.record_collection_fee(uuid,integer,text) to public, anon, authenticated;

grant execute on function public.record_payout_fee(uuid,integer,text,text) to public, anon, authenticated;

grant execute on function public.redeem_whatsapp_claim_token(text) to anon, authenticated;

grant execute on function public.refund_booking_payment(uuid,text,text,integer) to authenticated;
revoke execute on function public.refund_booking_payment(uuid,text,text,integer) from anon;

grant execute on function public.remove_push_subscription(text) to authenticated;
revoke execute on function public.remove_push_subscription(text) from anon;

grant execute on function public.renew_expired_payment(uuid) to authenticated;
revoke execute on function public.renew_expired_payment(uuid) from anon;

grant execute on function public.request_account_deletion(text) to public, anon, authenticated;

grant execute on function public.request_events_one_payment_due() to public, anon, authenticated;

grant execute on function public.request_phone_verification(text) to authenticated;
revoke execute on function public.request_phone_verification(text) from anon;

grant execute on function public.requests_fill_buyer_from_identity() to public, anon, authenticated;

grant execute on function public.sandbox_complete_plan_purchase(text,text) to authenticated;
revoke execute on function public.sandbox_complete_plan_purchase(text,text) from anon;

grant execute on function public.save_push_subscription(text,jsonb,text) to authenticated;
revoke execute on function public.save_push_subscription(text,jsonb,text) from anon;

grant execute on function public.save_vendor_identity_number(text,text) to authenticated;
revoke execute on function public.save_vendor_identity_number(text,text) from anon;

grant execute on function public.split_payment(integer,text,jsonb,integer,integer) to public, anon, authenticated;

grant execute on function public.unlock_whatsapp_identity(uuid) to anon, authenticated;

grant execute on function public.vendor_bank_report_not_me() to authenticated;
revoke execute on function public.vendor_bank_report_not_me() from anon;

grant execute on function public.vendor_bank_state() to authenticated;
revoke execute on function public.vendor_bank_state() from anon;

grant execute on function public.vendor_payout_details_keep_confirmed() to public, anon, authenticated;

grant execute on function public.vendor_profiles_guard_subaccount() to public, anon, authenticated;

grant execute on function public.vendor_send_fixed_price(uuid,integer,jsonb) to authenticated;
revoke execute on function public.vendor_send_fixed_price(uuid,integer,jsonb) from anon;

grant execute on function public.write_plan_payment_ledger_group(uuid) to public, anon, authenticated;

grant execute on function public.write_refund_ledger_group(uuid,uuid,integer,text) to public, anon, authenticated;

grant execute on function public.write_staged_fee_ledger_group(uuid) to public, anon, authenticated;

notify pgrst, 'reload schema';
