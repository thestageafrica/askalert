-- PREFLIGHT for the pending migrations 537 to 554. READ-ONLY: one SELECT, it changes nothing.
-- Paste all of it in the Supabase SQL editor of the production project and run it BEFORE the push. Set the row limit to "No limit".
-- The result holds function names and yes or no. No function text and no personal data.
--
--   matches   yes  the migration will do what it did in the test database
--             no   'part'  the text to change is not there: the push would stop at that migration
--                  'whole' the function differs from the test copy and the migration would replace it: a hand edit would be lost
--                  'new'   a function of this name already exists: the migration would fail to create it, or would replace it
--   same_as_test_copy  no, with matches yes: something else in the function differs, but not the part that changes. Good to know.
--
-- The editor may warn about words such as update or delete: they are in the quoted search text, which is only compared.
-- Made from the migrations by comparing a test database at 536 with one at 554. Valid only while production is at migration 536.
with expected (kind, first_migration, fn, src_md5, needles) as (values
  ('whole', '546', 'public.add_processing_fee_refund(uuid,integer,text,uuid)', 'b4681d4bc1', null::text[]),
  ('whole', '546', 'public.add_two_part_fee_refund(uuid)', '81a1717680', null::text[]),
  ('part', '548', 'public.admin_add_club_milestone(uuid,text,text,date,date)', '049fcb2d3e', array[$pf$'Arrived at the Lagos hub'$pf$]),
  ('part', '548', 'public.admin_club_overview(text)', '57e5427c7a', array[$pf$'pickup_info', s.pickup_info,$pf$]),
  ('part', '544', 'public.admin_get_usage_settings()', '4fc055fd40', array[$pf$'min', s.min_minor, 'max', s.max_minor,$pf$]),
  ('part', '546', 'public.admin_list_inspection_reviews_pre39()', '2015536eb8', array[$pf$'amount_minor', q.amount_minor, 'reason_code', q.reason_code,$pf$]),
  ('part', '553', 'public.admin_list_notifications(integer,integer,boolean,text,text)', 'a4b7dbbaa7', array[$pf$jsonb_build_object('ok', true, 'unread',$pf$]),
  ('whole', '537', 'public.admin_plug_share_text()', '9034caea70', null::text[]),
  ('part', '537', 'public.admin_publish_plan(text,integer,integer,jsonb,text)', '98c3a1403b', array[$pf$'\d+ requests', coalesce(v_limits ->> 'requestsPerMonth', '0') || ' requests')$pf$]),
  ('part', '545', 'public.admin_refund_queue()', 'd6577faad2', array[$pf$a.provider_status, a.checked_at,$pf$, $pf$'check_after_minutes', s.check_after_minutes,$pf$, $pf$           min(r.created_at) as approved_at,$pf$, $pf$    'include_processing_fee', s.include_processing_fee,$pf$]),
  ('part', '546', 'public.admin_resolve_visit_case_pre37(uuid,text,integer,text,boolean)', '8fea04e3a1', array[$pf$perform public.notify(b.buyer_user_id::text, 'buyer', 'visit_resolved_' || v_kind || '_buyer',
      jsonb_build_object('booking_id', b.id, 'amount', public.format_naira_minor(v_refunded)), null,$pf$]),
  ('part', '537', 'public.admin_save_channel_setting(text,text,text)', 'b9dc8f1e78', array[$pf$  if p_key = 'channel_link' then
    if v_value <> ''$pf$, $pf$invite_text = case when p_key = 'invite_text' then v_value else invite_text end, updated_at = now();$pf$]),
  ('part', '537', 'public.admin_save_price(text,integer,text)', 'c570d0911b', array[$pf$'\d+ requests', p_value || ' requests')$pf$]),
  ('part', '544', 'public.admin_save_usage_setting(text,integer,text)', '7af7ff0df7', array[$pf$  if s.buckets is not null then$pf$]),
  ('part', '552', 'public.admin_vendor_desk(jsonb)', '998f2569fd', array[$pf$select v.id, v.status::text as status,$pf$, $pf$from kept where v_status = 'all' or status = v_status$pf$, $pf$jsonb_build_object('all', count(*),$pf$]),
  ('part', '552', 'public.admin_vendor_line(vendor_profiles,boolean)', 'c9e29dc3f5', array[$pf$'submitted_at', v.submitted_at,$pf$]),
  ('whole', '547', 'public.app_limits()', 'f751171169', null::text[]),
  ('part', '538', 'public.ask_vendor_open(uuid,uuid)', 'bfc20bf68a', array[$pf$v.status = 'approved'$pf$]),
  ('part', '546', 'public.booking_closure_summary(uuid)', '7a235b6a6a', array[$pf$  return v;
end;$pf$]),
  ('part', '546', 'public.booking_refund_fee(uuid,text,text,boolean)', '58d3b1772a', array[$pf$      v_amt := floor(greatest(v_pay.amount_minor - coalesce(v_pay.commission_minor, 0), 0)::numeric
                     * s.late_cancel_refund_pct / 100 + 0.5)::integer;$pf$]),
  ('part', '537', 'public.buyer_list_request_timeline_pre97(uuid)', '3f6800eb87', array[$pf$v_quotes::text || ' quotes ready'$pf$, $pf$'Asked ' || v_contacted::text || ' vendors'$pf$, $pf$'Usually 1 to 2 hours in Lekki.'$pf$, $pf$'next_action', 'Wait, or widen the search if it takes too long',
      'next_action_kind', 'widen'$pf$]),
  ('part', '537', 'public.buyer_milestone_copy_base_pre132(text)', '1b0fca46da', array[$pf$No quotes yet. You can widen the search, wait a bit longer, or edit your ask.$pf$]),
  ('part', '546', 'public.buyer_payment_check(uuid,uuid,integer)', '4d3bba2b0c', array[$pf$'processing_fee_minor', v_snap->'fee_minor',$pf$]),
  ('part', '550', 'public.club_can_see(club_products,club_batches,uuid)', 'adfc22e1bf', array[$pf$select p.published and ($pf$]),
  ('part', '551', 'public.club_clean_details(jsonb)', '13fc994aa7', array[$pf$('supplier_country', 60), $pf$]),
  ('part', '551', 'public.club_item(uuid)', '74cb64eed7', array[$pf$public.club_caller(coalesce($pf$]),
  ('part', '546', 'public.club_item_json(club_products,club_batches,uuid)', '11a12b0e33', array[$pf$'pickup_info', (select$pf$]),
  ('part', '550', 'public.club_join(text)', '79fd4530f3', array[$pf$select join_fee_minor into v_fee$pf$]),
  ('part', '550', 'public.club_join_code_start(text,text,text)', '4969ebf924', array[$pf$raise exception 'already_joined' using errcode = '22023';
  end if;$pf$]),
  ('part', '550', 'public.club_join_from_whatsapp(text,text,text,uuid)', 'fb60e220df', array[$pf$(c.side = 'export' and not exists (select 1 from public.vendor_profiles where user_id = c.user_id))$pf$]),
  ('part', '551', 'public.club_leave(text)', '023e9fbbde', array[$pf$delete from public.club_watchers where user_id = v_uid;$pf$]),
  ('part', '546', 'public.club_my_orders()', 'a612fad0e1', array[$pf$'payment_id', o.payment_id, 'batch_state'$pf$]),
  ('part', '546', 'public.club_queue_refund(uuid,text,integer)', '3ee56bdbcc', array[$pf$declare o public.club_orders;
begin$pf$, $pf$ 'processing', left(p_reason, 200));$pf$, $pf$'We are returning your payment the way you paid.'$pf$]),
  ('part', '546', 'public.club_refund_settled()', '3f8d1d5fde', array[$pf$      perform public.club_tell(o.user_id, 'import', 'Refund completed', 'Your payment has been returned.', 'club.refunded:' || new.id::text);$pf$]),
  ('part', '546', 'public.club_status_notice()', 'ebbd1da38e', array[$pf$ was cancelled. If you paid, your payment is being returned.$pf$, $pf$' arrived at the Lagos hub.'$pf$]),
  ('part', '551', 'public.club_wish(uuid,boolean)', 'ccc8ac9b8f', array[$pf$public.club_caller(coalesce($pf$]),
  ('part', '538', 'public.create_vendor_lead(uuid,uuid,text,jsonb,uuid,uuid,timestamp with time zone)', '2173188047', array[$pf$vp.status::text = 'approved'$pf$]),
  ('part', '537', 'public.desk_check_sla()', 'e2371d8ed5', array[$pf$'A human request has waited about ' || floor(v_wait_min)::text || ' minutes.'$pf$, $pf$'A human request has waited about ' || floor(v_wait_min)::text || ' minutes. Please reply.'$pf$]),
  ('part', '538', 'public.direct_vendor_open(uuid,uuid)', 'e59900ee45', array[$pf$v.status = 'approved'$pf$]),
  ('part', '546', 'public.dispute_money(uuid)', '0a0cf93975', array[$pf$select py.id, py.amount_minor, py.amount_minor - public.two_part_fee_total(py) as price_minor from$pf$, $pf$    'paid_minor', (select$pf$]),
  ('part', '546', 'public.dispute_words(uuid,text)', 'd796afb567', array[$pf$  v_amount := public.format_naira_minor(coalesce(c.decision_amount_minor, 0) + case when v_buyer then coalesce((select sum(f.amount_minor) from public.refunds f join public.payments p on p.id = f.payment_id
    where p.booking_id = c.booking_id and f.covers = 'two_part_fee' and f.reason_code = 'dispute_resolution' and f.status <> 'failed'), 0)::integer else 0 end);$pf$, $pf$v_what text; v_next text;$pf$, $pf$jsonb_build_object('decision', v_what, 'next_step', v_next)$pf$]),
  ('part', '546', 'public.fee_shortfall_close(uuid,text)', '8d5678bee1', array[$pf$  v_amount := p.amount_minor + p.processing_fee_minor - coalesce(p.provider_cost_minor, p.processing_fee_minor);$pf$]),
  ('part', '546', 'public.get_booking_plan(uuid)', 'a448959c89', array[$pf$    v_out := v_out || jsonb_build_array(e.v);$pf$, $pf$  return jsonb_set(v_plan, '{timeline}', v_out);$pf$]),
  ('part', '546', 'public.get_payment_fee_hold(uuid)', 'd3d91b6105', array[$pf$  return jsonb_build_object('ok', true, 'difference_payment_id', ($pf$]),
  ('part', '546', 'public.get_payment_invoice(uuid)', '3d0165dbf1', array[$pf$'paid_total_minor', f->'total_minor');$pf$]),
  ('part', '546', 'public.get_payment_processing(uuid)', 'b298c58198', array[$pf$  p public.payments;
  v_open boolean;
begin$pf$, $pf$  return jsonb_build_object(
    'ok', true,$pf$, $pf$        public.processing_line(p.processing_snapshot, p.amount_minor, 'international'))
    end);$pf$]),
  ('whole', '546', 'public.get_refund_rules(uuid,uuid)', 'bb3044eff2', null::text[]),
  ('part', '546', 'public.get_refund_rules_pre272(uuid,uuid)', 'd9b6b470c5', array[$pf$Cancel before the visit time and you get the whole fee back.$pf$, $pf$hours before the visit and you get the whole fee back.$pf$, $pf$Cancel later than that and the fee is not returned.$pf$, $pf$Cancel later than that and you still get the whole fee back.$pf$, $pf$Cancel later than that and you get %s%% of the fee back.$pf$, $pf$Cancel later than that and you get the fee back less a late cancellation charge.$pf$, $pf$Cancel later than that and you get back %s%% of what is left after a late cancellation charge.$pf$, $pf$You get the whole fee back if the vendor does not show up, cancels, or sends$pf$, $pf$If you decline the job after the visit, the fee is not returned.$pf$, $pf$If you hire this vendor, the whole fee counts toward the job price.$pf$, $pf$You get the whole fee back if the vendor does not show up or cancels.$pf$, $pf$If you view and decide not to go ahead, the fee is not returned.$pf$]),
  ('part', '537', 'public.health_part(text)', '11220ae5b9', array[$pf$s.pending_payment_minutes || ' minutes'$pf$, $pf$s.payout_unpaid_days || ' days, '$pf$, $pf$s.payout_settlement_days || ' days'$pf$, $pf$    select count(*) into n_b from public.payments p
     where p.status not in ('paid', 'refunded', 'partially_refunded', 'fee_shortfall')
       and (exists (select 1 from public.ops_payment_mismatches m where m.payment_id = p.id)
            or exists (select 1 from public.webhook_events w
                        where w.source = 'flutterwave' and w.received_at < v_now - interval '10 minutes'
                          and w.received_at > v_now - interval '14 days'
                          and w.payload->>'event' = 'charge.completed' and lower(w.payload->'data'->>'status') = 'successful'
                          and (w.payload->'data'->>'tx_ref' = p.tx_ref
                               or exists (select 1 from public.payment_attempts a where a.payment_id = p.id and a.tx_ref = w.payload->'data'->>'tx_ref'))));$pf$]),
  ('part', '548', 'public.my_club(text)', '1c784762a0', array[$pf$'level', m.level,$pf$, $pf$'business_name', business_name))$pf$]),
  ('part', '546', 'public.my_plan_quote(text,integer)', '21e12d85ab', array[$pf$  return public.plan_quote(auth.uid(), p_plan_id, p_months) - 'rates_id';$pf$]),
  ('whole', '538', 'public.my_plug_banner(text)', 'a3653aa3cd', null::text[]),
  ('part', '539', 'public.my_plug_track(text)', '637bc747ba', array[$pf$'budget_used', coalesce(v_budget, false),$pf$]),
  ('part', '539', 'public.my_prize(text)', '0e020c503a', array[$pf$    'can_enter', public.prize_eligible(v_uid, c),$pf$]),
  ('part', '538', 'public.my_prize_free_entry(uuid,boolean,integer)', '1be626a6ec', array[$pf$  if not public.prize_eligible(v_uid, c) then$pf$]),
  ('whole', '547', 'public.notification_person_quiet_hours(uuid)', '5463eec6da', null::text[]),
  ('whole', '553', 'public.notification_send_test(text)', 'ea796ea10f', null::text[]),
  ('part', '546', 'public.payment_receipt_fee_line()', 'b6d0ed6e49', array[$pf$|| ' payment processing fee.';$pf$]),
  ('part', '546', 'public.payments_take_processing_snapshot()', '3baa19315b', array[$pf$  return new;$pf$]),
  ('part', '538', 'public.plan_claim_emails(integer)', 'ac95878843', array[$pf$kind = 'receipt' or$pf$]),
  ('part', '546', 'public.plan_queue_receipt()', '7af0654237', array[$pf$|| new.receipt_number || '. Open it$pf$]),
  ('part', '546', 'public.plan_refund_approve(uuid,text)', '8e881fb675', array[$pf$  v_amount := public.format_naira_minor(q.amount_minor);$pf$]),
  ('part', '546', 'public.plan_refund_facts(uuid)', 'f99aa08be0', array[$pf$  v_return boolean := coalesce(public.plan_setting('refund_return_fee'), 0) = 1;$pf$, $pf$  select * into s from public.subscriptions where payment_id = p.id;$pf$]),
  ('part', '546', 'public.plan_refund_note(uuid)', '50a667fd85', array[$pf$jsonb_build_object('amount_minor', sum(r.amount_minor),$pf$]),
  ('part', '550', 'public.plan_run_reminders(timestamp with time zone,integer)', 'f0260096a1', array[$pf$'reminder', v_key, v_title, v_body, true)$pf$]),
  ('part', '538', 'public.plug_attach(uuid,plug_codes,text,text,uuid)', 'f290b74e57', array[$pf$p_code.user_id = p_user then return 'invalid'$pf$]),
  ('part', '538', 'public.plug_caller(text)', 'ba89599eda', array[$pf$  return v_uid;$pf$]),
  ('part', '537', 'public.plug_reward_open(uuid,text,integer,text,integer,integer,uuid,timestamp with time zone)', '9d2fddf301', array[$pf$update public.plug_budget set short_since = v_now;$pf$]),
  ('part', '537', 'public.plug_reward_take_back(uuid)', '36e28b588f', array[$pf$update public.plug_budget set spent_minor = greatest(spent_minor - v_back, 0), updated_at = v_now;$pf$]),
  ('part', '539', 'public.plug_reward_vest(uuid)', 'a84c002069', array[$pf$  if w.id is null then return; end if;$pf$]),
  ('whole', '537', 'public.plug_share_text()', '89028bd34b', null::text[]),
  ('part', '544', 'public.price_record_change(text,text,text,text)', '5b67a3fc24', array[$pf$perform public.notify_admins('system', 'A price setting was changed', 'Open Pricing to see what changed and why.',
      'price', p_key, '/admin/pricing/',$pf$]),
  ('part', '539', 'public.prize_freeze(uuid)', '5b3cddc6e7', array[$pf$  for v_user in select distinct user_id from public.prize_entries where campaign_id = c.id and status = 'ACTIVE' loop$pf$]),
  ('part', '538', 'public.prize_refresh(uuid,uuid,boolean)', '3331dcbde1', array[$pf$  if p_final or not v_ok then return; end if;$pf$]),
  ('part', '539', 'public.prize_tickets(uuid)', '5e3587df74', array[$pf$campaign_id = p_campaign and status = 'ACTIVE'$pf$]),
  ('whole', '546', 'public.processing_refund_sentence(jsonb)', '00907067b6', null::text[]),
  ('whole', '543', 'public.redact_contact_text(text)', 'a2b8bb6c52', null::text[]),
  ('part', '546', 'public.refund_attempt_confirm(uuid,text)', '9e9b51d0fa', array[$pf$jsonb_build_object('amount', public.format_naira_minor(v_price + v_fee),$pf$]),
  ('whole', '546', 'public.refunds_apply_processing_policy()', '51e1419753', null::text[]),
  ('part', '538', 'public.request_run_matching(uuid)', '422276f920', array[$pf$     where vp.status = 'approved'
       and v_r.category_slug$pf$]),
  ('part', '537', 'public.request_run_nudge(uuid)', '37cf9002f2', array[$pf$No quotes yet. You can edit your request or widen the area.$pf$]),
  ('part', '538', 'public.request_second_step()', '7246e0b52b', array[$pf$'/rpc/admin_accept_invitation') then$pf$]),
  ('whole', '553', 'public.run_history_cleanup(integer)', 'a57303f430', null::text[]),
  ('part', '537', 'public.schedule_runs_note()', '74f4891e83', array[$pf$(select max(runid) + 1 from fresh), 0))$q$;$pf$]),
  ('part', '538', 'public.second_step_state(uuid,uuid,text,boolean)', '6aea16a421', array[$pf$as frozen)$pf$, $pf$'ok', not frozen and ($pf$, $pf$when frozen then 'frozen'$pf$, $pf$(not enrolled and not p_password)$pf$, $pf$when p_password then 'code'$pf$]),
  ('whole', '545', 'public.service_refund_checked(uuid,boolean)', 'a8f309d839', null::text[]),
  ('part', '545', 'public.service_refund_provider_status(uuid,text,text)', '775258e483', array[$pf$  if public.refund_status_is_paid(p_status) then
    update public.refund_attempts set provider_status = left(lower(p_status), 60), checked_at = timezone('utc', now()) where id = a.id;$pf$, $pf$provider_status = left(lower(coalesce(p_status, '')), 60), checked_at = timezone('utc', now())
   where id = a.id;$pf$]),
  ('part', '540', 'public.service_set_notification_pref(uuid,text,text,text,boolean)', 'd9d31d91b2', array[$pf$p_group not in ('quotes', 'booking', 'messages', 'reminders')$pf$, $pf$  insert into public.notification_channel_prefs (user_id, mode) values (p_user_id, p_mode)$pf$]),
  ('part', '542', 'public.staff_invitation_create(uuid,text,text,text,text)', '2b04eb5d15', array[$pf$'admin_support', 'admin_readonly')$pf$]),
  ('part', '542', 'public.staff_list(uuid)', '64fe1cb6e7', array[$pf$'admin_support', 'admin_readonly')$pf$, $pf$'admin_support', 'admin_readonly'],$pf$]),
  ('part', '542', 'public.staff_set_active(uuid,uuid,boolean)', 'a137f92ee7', array[$pf$'admin_support', 'admin_readonly')$pf$]),
  ('part', '542', 'public.staff_set_role(uuid,uuid,text)', '9eee6861c3', array[$pf$'admin_support', 'admin_readonly')$pf$, $pf$'admin_support', 'admin_readonly'],$pf$]),
  ('part', '538', 'public.supply_hard_stops(uuid,uuid)', 'cfb04a6d07', array[$pf$case when vp.status = 'suspended' then$pf$]),
  ('part', '546', 'public.visit_case_recommendation_pre39(uuid)', 'ed4adfda07', array[$pf$    'fee_minor', v_fee, 'refunded_minor', v_done,$pf$]),
  ('part', '553', 'public.watchdog_run_detectors()', 'bc73dd58d3', array[$pf$          perform public.watchdog_audit(
            'watchdog_second_wave', 'requests', r.id::text,
            'auto_remedy_lifecycle_sla', jsonb_build_object('lifecycle', r.lifecycle)
          );$pf$]),
  ('part', '538', 'public.whatsapp_relay_inbound(uuid,text,text,uuid)', '3d321fa3d2', array[$pf$'chat_sender_paused') then sqlerrm$pf$])
), fresh (first_migration, fns) as (values
  ('537', 'admin_save_platform_area(text,text) count_words(bigint,text,text) platform_area_name() plug_share_words()'),
  ('538', 'account_act(uuid,text,text[],text,text,text,timestamptz,uuid) account_actor(uuid) account_allows(uuid,text) account_cleanup() account_feature_until(uuid,text) account_feature_word(text) account_guard(uuid,text) account_guard_row() account_is_blocked(uuid) account_mode() account_payout_guard() account_payouts_wait(uuid) account_reason_word(text) account_staff_check(uuid,text,timestamptz) account_state(uuid) account_tell(uuid,text,text,text) account_vendor_open(uuid) account_whatsapp_check(uuid) admin_account_action(uuid,text,text,text,integer,text[],text) admin_account_mode() admin_account_payouts(uuid,boolean,text) admin_account_view(uuid) admin_appeals(text) admin_decide_appeal(uuid,boolean,text,text) admin_lift_restriction(uuid,text) admin_set_account_preview(boolean,text) appeal_photo_ok(text) my_account_state() my_appeal_send(uuid,text,text[])'),
  ('539', 'admin_save_trust_retention(integer,integer,text) admin_save_trust_rule(text,integer,integer,text,integer,text,boolean,text) admin_trust_center(text,text,text,integer) admin_trust_decide(uuid,text,text,integer) admin_trust_flag(uuid) admin_trust_person(uuid) admin_trust_settings() admin_trust_unsafe(uuid,text) trust_apply(uuid) trust_bank_note(uuid,text) trust_check_person(uuid) trust_cleanup() trust_days(text,integer) trust_flag(text,text,uuid[],jsonb,integer,text) trust_held(uuid) trust_ip_blocked(text) trust_is_safe(text,text) trust_linked(uuid) trust_mask_ip(inet) trust_net(inet) trust_note(text,uuid,text,text,text,jsonb) trust_note_own(text,uuid) trust_note_row() trust_run() trust_staff(boolean) trust_step_up_open(uuid) trust_strong(uuid,uuid) trust_waits(uuid,text) trust_would(trust_flags)'),
  ('540', 'accepts_offers_by_email(uuid) accepts_offers_on_whatsapp(uuid) admin_announcement_act(uuid,text,text) admin_announcement_reach(jsonb,text) admin_announcements(text,integer) admin_audience_options() admin_pick_people(text,text[]) admin_save_announcement(uuid,jsonb) admin_save_announcement_settings(integer,integer,integer,text[],text) announcement_bell(announcements,uuid,text) announcement_card(announcements,text) announcement_known_site(text) announcement_leaving(uuid) announcement_link_ok(text) announcement_log(text,uuid,jsonb) announcement_may_whatsapp(announcements,uuid) announcement_mode(uuid,jsonb) announcement_route(text,text) announcement_run() announcement_staff(boolean) announcement_tap(uuid,text) announcement_url(announcements,text) announcement_words(announcements,uuid) audience_clean(jsonb) audience_has(uuid,jsonb) audience_reach(jsonb,boolean) can_upload_content(text) mask_email(text) my_announcements(text) my_offers() set_my_offers(text,boolean) whatsapp_window_is_open(uuid)'),
  ('541', 'admin_mail_cancel(uuid,text) admin_mail_history(uuid) admin_mail_home(text) admin_mail_open(uuid) admin_mail_reach(jsonb,text) admin_mail_send(jsonb) admin_mail_template(uuid,jsonb) admin_save_mail_settings(integer,integer,text,text) mail_blocked(uuid,text) mail_checked(uuid,text) mail_claim(integer) mail_cleanup() mail_fill() mail_finish(uuid,text,text,text) mail_sent_today() mail_service() mail_setting(text,integer) mail_staff() mail_to_check(integer) rich_text_problem(text,text)'),
  ('542', 'admin_post_open(uuid) admin_post_preview(uuid) admin_post_revision(uuid) admin_post_save(uuid,jsonb,boolean) admin_post_status(uuid,text,text,timestamptz) admin_posts(text,timestamptz) admin_save_blog_settings(boolean,text) admin_top_posts() blog_cleanup() blog_list(text,integer) blog_post(text) blog_preview(text) blog_publish_due() blog_sitemap() blog_view(text) my_blog() my_blog_seen() post_audit(text,uuid,jsonb) post_card(posts) post_desk() post_full(posts) post_mine(uuid) post_out(posts) post_problem(posts) post_writers_publish()'),
  ('544', 'admin_reset_trust_rule(text,text) admin_reset_usage_setting(text,text) admin_save_announcement_sites(text[],text) admin_save_mail_address(text,text)'),
  ('545', 'service_refund_attempt_by_reference(text) service_refund_checked(uuid,boolean,text)'),
  ('546', 'booking_cancel_preview(uuid) booking_refund_words(uuid,timestamptz,text,timestamptz) fee_back_now(text) fee_refund_line(jsonb,text,integer,boolean) fee_shortfall_refund_minor(payments) late_cancel_refund_minor(payments) payment_fee_rule(jsonb,text,text) plan_refund_rules(boolean) processing_fee_refund_part(payments,integer) refund_figures(payments,integer,text) refund_request_figures(refund_requests) refund_words(integer,integer,integer) two_part_fee_refund_part(payments,integer)'),
  ('547', 'quiet_hours_for(uuid)'),
  ('548', 'admin_save_club_hub(text,text) club_hub_name()'),
  ('549', 'admin_export_interest(integer,boolean) admin_export_interest_access() admin_export_open_notice(integer) admin_set_export_interest_access(uuid,boolean,text) club_export_to_tell() staff_has_permission(text)'),
  ('550', 'admin_export_interest(integer,boolean,boolean) club_export_needs_plan() export_allowed(uuid) export_plan_active(uuid) export_plan_words(uuid,boolean) export_rule_on()'),
  ('551', 'club_export_showcase(integer) club_export_watch(boolean) club_item_caller(text) club_public(text) club_public_file(text) club_public_on(text) club_public_pictures(uuid,uuid) club_public_shows(club_products,club_batches) club_showcase_on()'),
  ('552', 'admin_export_open_buyer_notice(integer) admin_review_vendor_change(uuid,timestamptz) admin_vendor_changes(uuid) club_export_buyers_to_tell() vendor_area_limit() vendor_profile_change_note()'),
  ('553', 'admin_audit_noise() admin_audit_noise_clean(uuid,text) admin_reset_load_settings(text) audit_noise_delete(integer) audit_noise_ids(integer) watchdog_wave_note(uuid,text)'),
  ('554', 'admin_audit_page(jsonb)')
), live as (
  select e.*, p.oid, replace(p.prosrc, chr(13), '') as src,
         case when p.oid is not null and e.kind = 'part' then pg_get_functiondef(p.oid) end as def
    from (select * from expected union all select 'new', f.first_migration, 'public.' || x, null, null from fresh f, unnest(string_to_array(f.fns, ' ')) x) e
    left join pg_proc p on p.oid = to_regprocedure(e.fn)
), checked as (
  select kind, first_migration, fn,
         case kind
           when 'new' then oid is null
           when 'whole' then oid is not null and md5(regexp_replace(src, '\s+', '', 'g')) like src_md5 || '%'
           else oid is not null and not exists (
             select 1 from unnest(needles) n
              where def !~ regexp_replace(regexp_replace(btrim(n, E' \t\r\n'), '([^\w\s])', '\\\1', 'g'), '\s+', '\\s+', 'g'))
         end as ok,
         case when kind <> 'new' then coalesce(md5(regexp_replace(src, '\s+', '', 'g')) like src_md5 || '%', false) end as same
    from live
)
select function_name, matches, same_as_test_copy, kind, first_migration from (
  select 0 as o, 'TOTAL: ' || count(*) filter (where ok) || ' yes, ' || count(*) filter (where not ok) || ' no' as function_name,
         case when bool_and(ok) then 'yes' else 'no' end as matches, count(*) filter (where not same) || ' differ' as same_as_test_copy, null as kind, null as first_migration
    from checked
  union all
  select case when not ok then 1 when not same then 2 else 3 end, fn, case when ok then 'yes' else 'no' end,
         case same when true then 'yes' when false then 'no' end, kind, first_migration
    from checked
) r order by o, first_migration, function_name;
