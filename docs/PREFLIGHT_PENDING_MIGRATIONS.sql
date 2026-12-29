-- PREFLIGHT for the pending migrations 481 to 504. READ-ONLY: one SELECT, it changes nothing.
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
-- Made from the migrations by comparing a test database at 480 with one at 504. Valid only while production is at migration 480 (docs/DEPLOY_MANIFEST.md, step 1).
with expected (kind, first_migration, fn, src_md5, needles) as (values
  ('whole', '498', 'public.admin_get_staged_payout()', '4f9349891fb31ade80fcf3c44a168c73', null::text[]),
  ('part', '498', 'public.admin_make_part_due(uuid,text)', '42e48861215d850493bf02015bbd331a', array[$q$o.stage_count = 1$q$]),
  ('part', '500', 'public.admin_refund_queue()', 'e3fb484b5c543e231e99f44a6c500b87', array[$q$filter (where r.covers = 'processing_fee'), 0)::integer as fee_minor,$q$]),
  ('part', '498', 'public.admin_vat_report(text,timestamp with time zone,timestamp with time zone)', '7d21b6f7e4a7cccf74e4cedd65ef8c23', array[$q$sum(coalesce(vat_minor, 0)) filter (where status = 'paid')$q$, $q$        'staged_fee', (
          select coalesce(sum(coalesce(py.vat_minor, 0)), 0)
          from public.payments py
          where py.paid_at between v_from and v_to
            and py.status = 'paid'
            and py.purpose = 'staged_fee'$q$, $q$            coalesce(py.vat_minor, 0) as vat_minor,$q$, $q$            and coalesce(py.vat_minor, 0) > 0$q$]),
  ('part', '498', 'public.booking_apply_payment(uuid)', 'ea2c0c53c406a289aa14747c1a3ddc2e', array[$q$        v_b.id, v_b.state_version, v_purpose, v_pay.amount_minor,$q$, $q$jsonb_build_object('amount', public.format_naira_minor(v_pay.amount_minor)),
        p_deep_link  := '/vendor/bookings/',$q$]),
  ('part', '498', 'public.booking_payout_parts(uuid)', '598ad659bbe0a5b7fec78193c9d4792b', array[$q$'state', public.payout_part_state(o), 'due_at', o.eligible_at,$q$, $q$where o.booking_id = b.id and o.stage_count > 1)$q$]),
  ('part', '500', 'public.booking_refund_amount(payments,text,integer)', '7f9a94e2e9c353381581a81567acf994', array[$q$  v_left := p_pay.amount_minor - v_done;$q$]),
  ('whole', '491', 'public.booking_split_settings(jsonb,uuid)', 'cb098479bc39da302fccbd6d7ae7032a', null::text[]),
  ('whole', '498', 'public.bookings_payout_plan()', 'a470d4c32fe51b9bd63cd79982df8f7f', null::text[]),
  ('whole', '498', 'public.buyer_checkout_quote(uuid,text,text)', '5c49b4aec6c5b53a105b7ad1b70cf8b9', null::text[]),
  ('whole', '498', 'public.buyer_payment_check(uuid,uuid)', '459548c6b2d2620704a524ad8124541d', null::text[]),
  ('part', '491', 'public.buyer_reopen_after_close(uuid,boolean)', 'c05e61b3ae240e2bf5affdad178e151f', array[$q$    v_search := public.request_run_matching(v_req.id);
$q$]),
  ('part', '491', 'public.buyer_request_more_vendors(uuid)', '8d7cdaa26b70f5fd780a98b32e3f84bd', array[$q$  v_res := public.request_run_matching(p_request_id);
$q$]),
  ('part', '493', 'public.club_image_owner(text,uuid)', 'd64071ba8f960087be510bc62cdfb519', array[$q$    when 'request' then public.club_visible(auth.uid())$q$]),
  ('part', '493', 'public.club_image_visible(club_images)', 'd3982353f93271d5eebc9b44248de2bb', array[$q$  return i.status = 'clean' and public.club_visible(auth.uid()) and case i.owner_kind$q$]),
  ('part', '498', 'public.create_booking_payment(uuid,text,text)', '101cdf203dbc77c7867190ae45e61792', array[$q$  v_plan     jsonb;
begin$q$, $q$    v_plan := v_b.payout_plan;
  end if;$q$, $q$       and (v_plan is null or v_plan = nullif(v_existing.breakdown_snapshot->'payout_plan', 'null'::jsonb)) then$q$, $q$  v_gross := v_amount + case when v_on_top then v_vat else 0 end;$q$, $q$    'staged_fee_minor', 0,$q$, $q$  update public.payments set base_minor = v_amount where id = v_id;$q$]),
  ('part', '486', 'public.create_payment_invoice(text,jsonb,text)', '2697c9ae3eebde68933c245b4fb685b2', array[$q$'upgrade_credit_minor', q -> 'credit_minor',$q$]),
  ('part', '500', 'public.dispute_apply(uuid,text,integer,timestamp with time zone,text,uuid)', 'f592bf557689ca9bf6b865bb0cf74fdd', array[$q$select py.id, py.amount_minor from public.payments py$q$]),
  ('part', '500', 'public.dispute_money(uuid)', 'afff4aabbc5a7ee7942a0d40013275f6', array[$q$select py.id, py.amount_minor from public.payments py$q$, $q$'left_minor', (select coalesce(sum(amount_minor), 0)$q$, $q$sum(least(pay.amount_minor - coalesce($q$, $q$staged_refund_cap(pay.id), pay.amount_minor)$q$]),
  ('part', '500', 'public.dispute_words(uuid,text)', '2670ec29d7bf7e67483b70c66da6a328', array[$q$  v_amount := public.format_naira_minor(coalesce(c.decision_amount_minor, 0));$q$]),
  ('part', '501', 'public.get_buyer_invoice(uuid)', 'abbd901345dbf1a3f861ae65cb5d7b22', array[$q$, u.phone as buyer_phone$q$, $q$coalesce(v_pay.vat_pct_snapshot, v_rs$q$, $q$    'rates_snapshot',   v_rs,
    'created_at',       v_pay.created_at
  );$q$]),
  ('part', '501', 'public.get_payment_receipt_full(uuid)', '0909b0c71db9e93269a5bce7850ca2ac', array[$q$    'commission_minor',  coalesce(v_pay.commission_minor, 0),$q$, $q$    'vendor_amount_minor', coalesce(v_pay.vendor_amount_minor, 0),$q$, $q$    'provider',          v_pay.provider
  );$q$]),
  ('part', '499', 'public.health_rows()', '6649928edafb95617642edd76df66cf5', array[$q$  -- Payments.
  select max(received_at)$q$]),
  ('part', '500', 'public.payment_margin_for_ids(uuid[])', '0852ab2f7fa2722c4e452ba88325dee3', array[$q$greatest(b.amount_minor - coalesce((select sum(r.amount_minor) from public.refunds r
          where r.payment_id = b.id and r.covers = 'price' and r.status <> 'failed'), 0), 0) / greatest(b.amount_minor, 1))::bigint
        + coalesce(b.staged_payment_fee_minor, 0) else 0 end as kept,$q$]),
  ('part', '498', 'public.payouts_cut_into_parts()', '02958cf3938c7f41f8415a845fa7e2d8', array[$q$declare v_stages jsonb;$q$, $q$  select p.breakdown_snapshot->'payout_plan'->'stages' into v_stages from$q$, $q$  if v_n < 2 then return null; end if;$q$, $q$  end loop;
  return null;$q$]),
  ('part', '498', 'public.payouts_part_guard()', 'b868cae58fb22465eb6b1c762b7ff166', array[$q$new.stage_count > 1$q$]),
  ('part', '486', 'public.plan_apply(uuid,text,integer,jsonb,uuid)', '6fdebb7315cc2968690d40fd8dea2978', array[$q$return jsonb_build_object('ok', true, 'subscription_id', v_id,$q$]),
  ('part', '486', 'public.plan_quote(uuid,text,integer)', '7c7093815386d9aff63e320eed51c9ba', array[$q$v_extra integer := 0; v_payable integer;$q$, $q$v_payable := v_term - v_credit;$q$, $q$'credit_minor', v_credit, 'payable_minor'$q$, $q$'term_value_minor', v_term + case$q$]),
  ('part', '501', 'public.record_collection_fee(uuid,integer,text)', '37a1708ffc281729b57c96888b5619aa', array[$q$    where payment_id = p_payment_id and kind = 'collection' limit 1;
    return v_id;$q$]),
  ('part', '500', 'public.refund_attempt_confirm(uuid,text)', 'e813574e0ad0c11295c91cb826aba99f', array[$q$if r.covers = 'price' then v_price$q$]),
  ('part', '500', 'public.refund_booking_payment_now(uuid,text,text,integer)', 'd6b3553f3e4ca904acc2cb5e2ff0c8db', array[$q$case when v_amount >= v_pay.amount_minor then$q$, $q$    v_done := public.service_complete_refund(v_refund, 'sandbox_refund_' || v_refund::text);$q$]),
  ('part', '500', 'public.refunds_apply_processing_policy()', '7e3a88a5e287faa9d7e439914e36dc8d', array[$q$  v_policy text;
begin$q$, $q$  if new.covers = 'price' and new.status <> 'failed' then$q$, $q$(new.payment_id, new.amount_minor, new.reason_code, new.created_by)$q$]),
  ('part', '491', 'public.request_create(text,uuid,uuid,uuid,jsonb,text)', '3555a5f207e8061dee6c43e8bdb66c2c', array[$q$    'items', v_items_sorted
  )::text);$q$, $q$  perform public.request_schedule_timers(v_request_id, v_mission_id);
$q$]),
  ('part', '491', 'public.request_run_matching(uuid)', '6c804053646aec797a870e9123e3eb96', array[$q$       and public.vendor_covers_request_area(vp.area_slugs, v_r.area_slug)
$q$, $q$          where l.vendor_profile_id = vp.id
            and l.status = 'declined'
$q$, $q$  v_min_required := case when v_top >= 2 then least(3, v_top) else 2 end;
$q$]),
  ('part', '499', 'public.request_waiting_message(uuid,text,text,text,text,jsonb)', '09fb71ec82c4fde0cdf14217763e1f22', array[$q$'request_ref', v_r.request_ref)$q$]),
  ('part', '501', 'public.service_apply_flutterwave_charge(text,text,text,integer,text,text,bigint,integer,integer,integer,uuid,text,text,boolean,integer)', 'bc8ef1b72971be5ad348bacbe494c229', array[$q$p_currency text, p_flw_status text, p_flw_tx_id bigint,$q$]),
  ('part', '500', 'public.service_complete_refund(uuid,text)', '7c3952b8f01612ce780809f192176830', array[$q$set status = 'succeeded', provider_ref = coalesce(p_provider_ref, provider_ref) where id = r.id;$q$, $q$  values (v_group, p.id, r.id, 'processing_fee_income', 'debit', r.amount_minor, r.amount_minor, 0, 'NGN', 'proc_refund', 'Processing fee or shortfall refund');$q$, $q$'NGN', 'proc_refund_out', 'Returned to the buyer');$q$]),
  ('part', '500', 'public.service_complete_refund_pre272(uuid,text)', '49e1d8aab82aa5955faad134ffdd8080', array[$q$case when v_total >= amount_minor then$q$]),
  ('part', '498', 'public.staged_refund_cap(uuid)', 'f55929eac1ebc4f3ebe9f142ba8821f4', array[$q$where payment_id = p_payment_id and stage_count > 1;$q$, $q$coalesce(sum(credit_minor) filter (where account = 'vat_payable'), 0)$q$]),
  ('part', '486', 'public.usage_rows(uuid,text)', '0f768873ae6d5965067ee59dd4c6888a', array[$q$p.amount_minor, l.balance_after,$q$, $q$0, v.price_minor, null, 'purchase', null
    from public.subscriptions s
    left join$q$, $q$v.price_minor > 0 and s.ends_at <= timezone('utc', now())$q$]),
  ('part', '498', 'public.vendor_list_earnings()', 'e00f98c5316e8fdbd761f7c6d54c0304', array[$q$case when p.stage_count = 1 then '{}'::jsonb else jsonb_build_object('part_no', p.stage_no,$q$]),
  ('whole', '498', 'public.vendor_payout_plan_preview(text,integer,uuid)', '334f79e5a1133c39540fa5437e026910', null::text[]),
  ('part', '499', 'public.whatsapp_run_account_reminders(timestamp with time zone,integer)', 'b756892c2379c4bace40e82d66afe434', array[$q$'templateName', 'askalert_account_link_reminder'$q$, $q$jsonb_build_object('name', coalesce(nullif(r.wa_profile_name, ''), 'there'), 'request_ref', r.request_ref, 'claim_url', v_url)$q$]),
  ('part', '498', 'public.write_booking_refund_ledger_group(uuid)', '180bfc280f3d07b700323fbbfbded40a', array[$q$  v_cn       text;$q$, $q$    coalesce(sum(credit_minor) filter (where account = 'vat_payable'), 0),$q$, $q$    coalesce(sum(credit_minor) filter (where account = 'processor_fees'), 0)
  into v_vendor, v_vat, v_comm, v_proc$q$, $q$  v_base_r    := least(v_ref.amount_minor, v_base);
  v_from_proc := v_ref.amount_minor - v_base_r;$q$, $q$         vat_refund_minor   = v_vat_r,
         net_refund_minor   = amount_minor - v_vat_r,$q$]),
  ('part', '498', 'public.write_payment_ledger_group(uuid,integer,integer)', '23efb0fa1537186886d0c0d58efc3317', array[$q$  perform public.assert_ledger_group_balanced(v_group_id);$q$]),
  ('new', '500', 'public.add_two_part_fee_refund(uuid)', null, null),
  ('new', '499', 'public.admin_live_templates()', null, null),
  ('new', '487', 'public.admin_plug_change_referrer(uuid,text,text)', null, null),
  ('new', '502', 'public.admin_plug_checklist()', null, null),
  ('new', '502', 'public.admin_plug_confirm_privacy(text,text)', null, null),
  ('new', '492', 'public.admin_plug_end_referral(uuid,text)', null, null),
  ('new', '492', 'public.admin_plug_export(text,date,date)', null, null),
  ('new', '492', 'public.admin_plug_find_code(text)', null, null),
  ('new', '492', 'public.admin_plug_referrals(text,text,text,date,date,integer,integer)', null, null),
  ('new', '492', 'public.admin_plug_report(date,date)', null, null),
  ('new', '490', 'public.admin_plug_review(uuid,boolean,text)', null, null),
  ('new', '492', 'public.admin_plug_reviews(text,integer)', null, null),
  ('new', '492', 'public.admin_plug_revoke_code(uuid,text)', null, null),
  ('new', '492', 'public.admin_plug_rewards(text,text,date,date,integer,integer)', null, null),
  ('new', '496', 'public.admin_prize_ask_draw(uuid)', null, null),
  ('new', '494', 'public.admin_prize_campaigns()', null, null),
  ('new', '494', 'public.admin_prize_cancel(uuid,text)', null, null),
  ('new', '496', 'public.admin_prize_confirm_draw(uuid)', null, null),
  ('new', '496', 'public.admin_prize_details(uuid,text)', null, null),
  ('new', '496', 'public.admin_prize_draw_without(uuid,text)', null, null),
  ('new', '496', 'public.admin_prize_draws()', null, null),
  ('new', '496', 'public.admin_prize_forfeit(uuid,text)', null, null),
  ('new', '496', 'public.admin_prize_fulfil(uuid,text,text,text)', null, null),
  ('new', '494', 'public.admin_prize_go_live(uuid,text)', null, null),
  ('new', '494', 'public.admin_prize_image_alt(uuid,text)', null, null),
  ('new', '494', 'public.admin_prize_make_seed(uuid)', null, null),
  ('new', '494', 'public.admin_record_legal_signoff(text,text)', null, null),
  ('new', '494', 'public.admin_save_prize_campaign(uuid,jsonb)', null, null),
  ('new', '498', 'public.announce_split(uuid,integer)', null, null),
  ('new', '498', 'public.buyer_checkout_quote(uuid,text,text,integer)', null, null),
  ('new', '498', 'public.buyer_choose_split(uuid,integer)', null, null),
  ('new', '498', 'public.buyer_payment_check(uuid,uuid,integer)', null, null),
  ('new', '501', 'public.category_version_hide_commission()', null, null),
  ('new', '491', 'public.direct_vendor_open(uuid,uuid)', null, null),
  ('new', '504', 'public.media_ten_minutes()', null, null),
  ('new', '491', 'public.my_book_me()', null, null),
  ('new', '491', 'public.my_direct_vendor(uuid)', null, null),
  ('new', '489', 'public.my_plug_banner(text)', null, null),
  ('new', '487', 'public.my_plug_claim(uuid)', null, null),
  ('new', '482', 'public.my_plug_code(text)', null, null),
  ('new', '487', 'public.my_plug_entry()', null, null),
  ('new', '489', 'public.my_plug_track(text)', null, null),
  ('new', '496', 'public.my_prize(text)', null, null),
  ('new', '495', 'public.my_prize_claim(uuid,boolean,integer)', null, null),
  ('new', '496', 'public.my_prize_confirm(uuid,boolean,jsonb)', null, null),
  ('new', '494', 'public.my_prize_free_entry(uuid,boolean,integer)', null, null),
  ('new', '482', 'public.plug_account_deleted()', null, null),
  ('new', '483', 'public.plug_attach(uuid,plug_codes,text,text,uuid)', null, null),
  ('new', '492', 'public.plug_budget_state()', null, null),
  ('new', '492', 'public.plug_budget_warn()', null, null),
  ('new', '482', 'public.plug_caller(text)', null, null),
  ('new', '485', 'public.plug_check(uuid)', null, null),
  ('new', '487', 'public.plug_claim(uuid,uuid)', null, null),
  ('new', '482', 'public.plug_code_clean(text)', null, null),
  ('new', '482', 'public.plug_code_find(text)', null, null),
  ('new', '482', 'public.plug_code_json(plug_codes)', null, null),
  ('new', '482', 'public.plug_code_make(uuid,text)', null, null),
  ('new', '482', 'public.plug_code_text(uuid)', null, null),
  ('new', '492', 'public.plug_day(date,boolean)', null, null),
  ('new', '486', 'public.plug_discount_used(uuid,text,uuid,integer)', null, null),
  ('new', '487', 'public.plug_field_on()', null, null),
  ('new', '485', 'public.plug_has_activity(uuid)', null, null),
  ('new', '483', 'public.plug_has_paid(uuid)', null, null),
  ('new', '481', 'public.plug_hash(text,text)', null, null),
  ('new', '489', 'public.plug_hide_banner()', null, null),
  ('new', '483', 'public.plug_identity_is_new(uuid)', null, null),
  ('new', '489', 'public.plug_invite_card(text)', null, null),
  ('new', '485', 'public.plug_job(uuid,uuid)', null, null),
  ('new', '488', 'public.plug_join_from_whatsapp(uuid,text)', null, null),
  ('new', '487', 'public.plug_late_entry(uuid,text)', null, null),
  ('new', '487', 'public.plug_link_code(uuid)', null, null),
  ('new', '487', 'public.plug_link_open(text,uuid)', null, null),
  ('new', '490', 'public.plug_marks(uuid)', null, null),
  ('new', '490', 'public.plug_note_card(text,text)', null, null),
  ('new', '487', 'public.plug_offer()', null, null),
  ('new', '485', 'public.plug_person_active(uuid)', null, null),
  ('new', '486', 'public.plug_plan_discount(uuid,text)', null, null),
  ('new', '485', 'public.plug_refresh(uuid,text)', null, null),
  ('new', '482', 'public.plug_regenerate_code(text)', null, null),
  ('new', '481', 'public.plug_remember_verified()', null, null),
  ('new', '485', 'public.plug_reverse(uuid,text,text)', null, null),
  ('new', '485', 'public.plug_reward_expire(uuid)', null, null),
  ('new', '485', 'public.plug_reward_open(uuid,text,integer,text,integer,integer,uuid,timestamp with time zone)', null, null),
  ('new', '485', 'public.plug_reward_spend()', null, null),
  ('new', '485', 'public.plug_reward_take_back(uuid)', null, null),
  ('new', '485', 'public.plug_reward_text(text,text,integer)', null, null),
  ('new', '485', 'public.plug_reward_vest(uuid)', null, null),
  ('new', '485', 'public.plug_run(integer)', null, null),
  ('new', '481', 'public.plug_seen_add(text,text,uuid,timestamp with time zone)', null, null),
  ('new', '489', 'public.plug_seen_reward(text)', null, null),
  ('new', '487', 'public.plug_service_only()', null, null),
  ('new', '482', 'public.plug_set_track(text)', null, null),
  ('new', '489', 'public.plug_share_name(boolean)', null, null),
  ('new', '487', 'public.plug_sign_up()', null, null),
  ('new', '483', 'public.plug_source_rank(text)', null, null),
  ('new', '492', 'public.plug_staff(boolean)', null, null),
  ('new', '489', 'public.plug_steps(uuid,text)', null, null),
  ('new', '502', 'public.plug_switch_guard()', null, null),
  ('new', '488', 'public.plug_take_join()', null, null),
  ('new', '485', 'public.plug_tell(uuid,text,text,text,text)', null, null),
  ('new', '487', 'public.plug_ticket(text,uuid,text,text)', null, null),
  ('new', '487', 'public.plug_try(text[],text)', null, null),
  ('new', '490', 'public.plug_watch(uuid)', null, null),
  ('new', '494', 'public.prize_agree(uuid,prize_campaigns,boolean,integer)', null, null),
  ('new', '494', 'public.prize_audit(text,uuid,jsonb)', null, null),
  ('new', '494', 'public.prize_checks(prize_campaigns)', null, null),
  ('new', '494', 'public.prize_closes_at(prize_campaigns)', null, null),
  ('new', '494', 'public.prize_eligible(uuid,prize_campaigns)', null, null),
  ('new', '494', 'public.prize_entry_add(uuid,uuid,text,integer)', null, null),
  ('new', '496', 'public.prize_finish(uuid,text)', null, null),
  ('new', '495', 'public.prize_freeze(uuid)', null, null),
  ('new', '496', 'public.prize_givers(text)', null, null),
  ('new', '496', 'public.prize_index(text,text,text,integer)', null, null),
  ('new', '495', 'public.prize_job_ok(plug_referrals,bigint)', null, null),
  ('new', '493', 'public.prize_keep()', null, null),
  ('new', '503', 'public.prize_key_ready()', null, null),
  ('new', '496', 'public.prize_mode(prize_campaigns)', null, null),
  ('new', '494', 'public.prize_open(prize_campaigns)', null, null),
  ('new', '496', 'public.prize_pass_on(uuid,text,text)', null, null),
  ('new', '494', 'public.prize_picture(uuid)', null, null),
  ('new', '496', 'public.prize_public(uuid)', null, null),
  ('new', '494', 'public.prize_reason(text)', null, null),
  ('new', '495', 'public.prize_refresh(uuid,uuid,boolean)', null, null),
  ('new', '495', 'public.prize_round_at(timestamp with time zone)', null, null),
  ('new', '496', 'public.prize_run()', null, null),
  ('new', '495', 'public.prize_sha(text)', null, null),
  ('new', '493', 'public.prize_switch_guard()', null, null),
  ('new', '495', 'public.prize_tickets(uuid)', null, null),
  ('new', '495', 'public.prize_touch()', null, null),
  ('new', '496', 'public.prize_winner_add(uuid)', null, null),
  ('new', '499', 'public.record_live_templates(jsonb,boolean)', null, null),
  ('new', '491', 'public.request_set_direct_vendor(uuid,text)', null, null),
  ('new', '503', 'public.service_prize_asked(uuid,uuid)', null, null),
  ('new', '503', 'public.service_prize_confirm(uuid,uuid,boolean,text,text)', null, null),
  ('new', '496', 'public.service_prize_draw(uuid,bigint,text)', null, null),
  ('new', '503', 'public.service_prize_key_seen(text,integer)', null, null),
  ('new', '496', 'public.service_prize_mailed(uuid,boolean)', null, null),
  ('new', '496', 'public.service_prize_missed(uuid)', null, null),
  ('new', '503', 'public.service_prize_old_details(text)', null, null),
  ('new', '503', 'public.service_prize_rewrite(uuid,text,text,text)', null, null),
  ('new', '496', 'public.service_prize_work()', null, null),
  ('new', '504', 'public.tell_staff_media_waiting()', null, null),
  ('new', '504', 'public.tell_vendor_photo_decided()', null, null),
  ('new', '500', 'public.two_part_fee_total(payments)', null, null),
  ('new', '498', 'public.two_part_plan(integer,integer,rate_settings)', null, null),
  ('new', '499', 'public.wa_live_template(text,text)', null, null),
  ('new', '499', 'public.wa_numbered_body(text,text[])', null, null),
  ('new', '499', 'public.whatsapp_template_guard()', null, null)
), live as (
  select e.*, p.oid, replace(p.prosrc, chr(13), '') as src,
         case when p.oid is not null and e.kind = 'part' then pg_get_functiondef(p.oid) end as def
    from expected e left join pg_proc p on p.oid = to_regprocedure(e.fn)
), checked as (
  select kind, first_migration, fn,
         case kind
           when 'new' then oid is null
           when 'whole' then oid is not null and md5(regexp_replace(src, '\s+', '', 'g')) = src_md5
           else oid is not null and not exists (
             select 1 from unnest(needles) n
              where def !~ regexp_replace(regexp_replace(btrim(n, E' \t\r\n'), '([^\w\s])', '\\\1', 'g'), '\s+', '\\s+', 'g'))
         end as ok,
         case when kind <> 'new' then coalesce(md5(regexp_replace(src, '\s+', '', 'g')) = src_md5, false) end as same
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
