-- PREFLIGHT for the pending migrations 520 to 535. READ-ONLY: one SELECT, it changes nothing.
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
-- Made from the migrations by comparing a test database at 519 with one at 530, and one at 530 with one at 535. Valid only while production is at migration 519 (docs/DEPLOY_MANIFEST.md, "DEPLOY DAY").
-- It takes the place of PREFLIGHT_520_TO_530.sql and PREFLIGHT_531_TO_535.sql when both rounds go out together.
with expected (kind, first_migration, fn, src_md5, needles) as (values
  ('part', '524', 'public.admin_add_request_vendor(uuid,uuid,text)', 'e65141b346eed43b14e313c8e80c2f7e', array[$q$  if public.request_people_blocked(p_request_id, p_vendor_profile_id) then$q$]),
  ('whole', '527', 'public.admin_list_notifications(integer,integer,boolean,text,text)', '4734d9cb9906abcb0f71841f20a35f20', null::text[]),
  ('part', '522', 'public.admin_person_cards(uuid)', 'a72d84f02a6177f934540a6a19a73383', array[$q$'user_code', p.user_code, 'old_code'$q$]),
  ('whole', '527', 'public.admin_whatsapp_undelivered(integer)', '84414eda0c0bb69284a53235c4da4fad', null::text[]),
  ('part', '523', 'public.buyer_accept_quote_as_pre109(uuid,uuid,text)', '5f05f3ac0100322433ee585ea033444d', array[$q$  if exists (select 1 from public.request_vendor_exclusions x$q$]),
  ('part', '524', 'public.buyer_request_more_vendors(uuid)', '88006024c580be9684ea998c40391f79', array[$q$  v_res := public.request_run_matching(p_request_id);
$q$]),
  ('part', '524', 'public.buyer_request_vendors(uuid)', 'cb5a162939caf6b3eaee3467594f9657', array[$q$    || jsonb_build_object('lifecycle', r.lifecycle::text,$q$]),
  ('whole', '524', 'public.buyer_saved_vendors()', 'f783a6818acfbdb08e24f13c01792010', null::text[]),
  ('part', '531', 'public.chat_media_template(uuid,text,text,text,text,uuid)', 'a08fba6f8856a44f23453c3a4bffee2e', array[$q$AS $function$
begin$q$, $q$where t.name = 'askalert_chat_media' and$q$, $q$public.wa_live_template('askalert_chat_media', 'en')$q$, $q$'notificationEvent', 'chat_media', 'templateName', 'askalert_chat_media', 'templateValues',$q$, $q$'kind', p_kind, 'chat_url', 'https://www.askalert.com' || p_url)$q$]),
  ('part', '524', 'public.create_vendor_lead(uuid,uuid,text,jsonb,uuid,uuid,timestamp with time zone)', '2e4276abecef5e6dd350f3b8636ded15', array[$q$  if p_request_id is not null and public.request_people_blocked(p_request_id, p_vendor_profile_id) then$q$]),
  ('whole', '527', 'public.health_rows()', 'd20ab21230087a05648484ce97eb7672', null::text[]),
  ('part', '527', 'public.health_tick()', 'bdac30529e3f60991bb3bc1a246e791d', array[$q$  select * into s from public.health_settings where id = 'default';$q$]),
  ('part', '534', 'public.my_plug_track(text)', '17cb4122a6852800b236a1a88f190a31', array[$q$w.status, w.vests_at, w.expires_at,$q$, $q$r.kind, r.amount, r.vests_at, r.expires_at,$q$, $q$'status', status, 'date', case status when 'waiting' then vests_at when 'earned' then expires_at end, 'new', fresh)$q$, $q$jsonb_build_object('n', f.n, 'status', f.status, 'name', f.name)$q$, $q$select row_number() over (order by g.joined_at, g.id) as n,$q$, $q$'paused', not public.feature_on('plug_referral_code_field'),$q$]),
  ('whole', '532', 'public.my_whatsapp_window(text)', '2f816b5dec1eba77661fa52d01d55d70', null::text[]),
  ('whole', '527', 'public.ops_alert(text,text)', 'd3a309cb069f4d0debef6c59b5a3d642', null::text[]),
  ('whole', '527', 'public.ops_raise_job_alert(text,text)', 'f7e0782a60561558fa3c7eaa870f4c5b', null::text[]),
  ('part', '531', 'public.plan_tell_whatsapp(uuid,text,text,text,text,text,boolean)', '82bb41d95792df8d45670b925e8f403d', array[$q$where name = case when p_ended then 'askalert_plan_ended' else 'askalert_plan_ending' end and status$q$, $q$'templateName', case when p_ended then 'askalert_plan_ended' else 'askalert_plan_ending' end,$q$, $q$'notificationEvent', case when p_ended then 'plan_ended' else 'plan_ending' end,$q$, $q$'end_date', p_date, 'plan_url', v_url)$q$, $q$else '/app/plan/' end;$q$]),
  ('part', '520', 'public.plug_refresh(uuid,text)', 'fa635f4a3adc5ca178f609d3018b3970', array[$q$x(step, kind, value, needs, friends) order by 1, 2 desc$q$]),
  ('part', '520', 'public.plug_reward_spend()', '30941ae5c7c57a2106a2259c3c508fb7', array[$q$order by vested_at, id for update loop$q$]),
  ('part', '520', 'public.plug_run(integer)', 'faed7bf0645d3e954e722e0c3eaae73b', array[$q$order by expires_at limit greatest(p_limit, 1)$q$]),
  ('part', '524', 'public.request_create(text,uuid,uuid,uuid,jsonb,text)', '25036519bc73de5867c94ddc9c891b2e', array[$q$    'for', coalesce(v_payload->>'forVendor', '')$q$, $q$  perform public.request_set_direct_vendor(v_request_id, v_payload->>'forVendor');$q$]),
  ('part', '531', 'public.request_enqueue_vendor_lead_whatsapp_pre110(uuid,uuid,text,text,text,text,integer)', 'df932f290e72d6dda230db5f918b22e8', array[$q$where t.name = 'askalert_vendor_lead'$q$]),
  ('part', '523', 'public.service_buyer_accept_quote_choice(uuid,integer,uuid,uuid,bigint)', '4f9c99e069d49efcde0b95470cb7b1d0', array[$q$'COMPLETED', 'CLOSED', 'CANCELLED') then 'request_closed'$q$]),
  ('part', '524', 'public.supply_hard_stops(uuid,uuid)', 'ad9ebbdbae6892febdf5cafe3cd43b12', array[$q$    case when public.request_people_blocked(p_request, p_vendor) then 'blocked' end,$q$]),
  ('part', '524', 'public.vendor_public_page(uuid,timestamp with time zone)', 'a88093cc5091324179baa0af09b83283', array[$q$    'services', (select$q$]),
  ('part', '532', 'public.vendor_status_notify()', '1f0ddb0f389f9b19dbc218cddb88b6ed', array[$q$'Leads are open. You can reply to them now.';$q$]),
  ('part', '529', 'public.watchdog_run_detectors()', '2f9c041d9096d4bf48047bd77fdadbde', array[$q$    if v_settings.auto_remedies_enabled and r.lifecycle in ('MATCHING', 'OUTREACH') then
      begin
        perform public.request_run_second_wave(r.id);
        perform public.watchdog_audit(
          'watchdog_second_wave', 'requests', r.id::text,
          'auto_remedy_lifecycle_sla', jsonb_build_object('lifecycle', r.lifecycle)
        );
        v_remedied := v_remedied + 1;$q$]),
  ('part', '521', 'public.whatsapp_relay_cancel(uuid,uuid)', '5e0c93f2de6c7bfaab6a537bff22693b', array[$q$  v_out public.whatsapp_outbox;
begin$q$, $q$    update public.whatsapp_outbox set status = 'skipped', error_code = 'sender_cancelled' where id = v_out.id;
  end if;$q$, $q$  return 'cancelled';$q$]),
  ('part', '531', 'public.whatsapp_run_account_reminders(timestamp with time zone,integer)', '5bfbb03d3cd167b804df7e9087114f23', array[$q$v_url := 'https://www.askalert.com/auth/claim/?token=' || (public.create_whatsapp_claim_token(r.id, 'buyer_claim')->>'token');$q$, $q$  v_url text;$q$, $q$jsonb_build_object('request_ref', r.request_ref, 'claim_url', v_url)$q$]),
  ('part', '521', 'public.whatsapp_takeover_class(text,jsonb)', 'c63e9a79eeea65c011ce6a5b48170d2e', array[$q$when p_key like 'booking:%'$q$]),
  ('new', '525', 'public.admin_add_vendor_note(uuid,text)', null, null),
  ('new', '533', 'public.admin_channel_numbers(date,date)', null, null),
  ('new', '532', 'public.admin_channel_settings()', null, null),
  ('new', '526', 'public.admin_dashboard(date,date)', null, null),
  ('new', '534', 'public.admin_plug_share_text()', null, null),
  ('new', '532', 'public.admin_save_channel_setting(text,text,text)', null, null),
  ('new', '534', 'public.admin_save_plug_share_text(text,text)', null, null),
  ('new', '525', 'public.admin_vendor_desk(jsonb)', null, null),
  ('new', '525', 'public.admin_vendor_line(vendor_profiles,boolean)', null, null),
  ('new', '525', 'public.admin_vendor_notes(uuid)', null, null),
  ('new', '525', 'public.admin_vendor_records(uuid,text,integer,integer)', null, null),
  ('new', '525', 'public.admin_vendor_summary(uuid)', null, null),
  ('new', '527', 'public.admin_whatsapp_undelivered_rows(text,integer)', null, null),
  ('new', '524', 'public.ask_vendor_open(uuid,uuid)', null, null),
  ('new', '524', 'public.buyer_open_request(uuid)', null, null),
  ('new', '532', 'public.channel_approval_line(uuid)', null, null),
  ('new', '532', 'public.channel_card_close(text)', null, null),
  ('new', '532', 'public.channel_card_for(uuid,text)', null, null),
  ('new', '532', 'public.channel_click(text)', null, null),
  ('new', '532', 'public.channel_on()', null, null),
  ('new', '532', 'public.channel_public()', null, null),
  ('new', '532', 'public.channel_switch_guard()', null, null),
  ('new', '532', 'public.channel_whatsapp_invite(uuid)', null, null),
  ('new', '526', 'public.dashboard_count_days(date,date)', null, null),
  ('new', '526', 'public.dashboard_refresh(text)', null, null),
  ('new', '524', 'public.direct_request_prompts()', null, null),
  ('new', '530', 'public.escrow_on()', null, null),
  ('new', '527', 'public.health_part(text)', null, null),
  ('new', '524', 'public.my_ask_vendor(uuid)', null, null),
  ('new', '535', 'public.my_prize_page(text)', null, null),
  ('new', '532', 'public.my_whatsapp_window_pre532(text)', null, null),
  ('new', '527', 'public.ops_alert_body(integer,timestamp with time zone,timestamp with time zone,text,text,text)', null, null),
  ('new', '527', 'public.ops_alert_note(text,text)', null, null),
  ('new', '527', 'public.ops_alert_words(text,text)', null, null),
  ('new', '534', 'public.plug_share_text()', null, null),
  ('new', '530', 'public.refund_job_run()', null, null),
  ('new', '524', 'public.request_direct_state(uuid)', null, null),
  ('new', '524', 'public.request_set_ask_vendor(uuid,text)', null, null),
  ('new', '528', 'public.run_history_cleanup(integer)', null, null),
  ('new', '527', 'public.schedule_list()', null, null),
  ('new', '530', 'public.schedule_off_list()', null, null),
  ('new', '527', 'public.schedule_runs_note()', null, null),
  ('new', '525', 'public.vendor_documents_state(uuid)', null, null),
  ('new', '524', 'public.vendor_offers(uuid)', null, null),
  ('new', '527', 'public.wa_failure_words(text)', null, null),
  ('new', '527', 'public.wa_undelivered_reason(text,text)', null, null),
  ('new', '529', 'public.watchdog_wave_due(uuid)', null, null),
  ('new', '521', 'public.whatsapp_relay_hold(uuid)', null, null),
  ('new', '521', 'public.whatsapp_relay_next_due()', null, null),
  ('new', '521', 'public.whatsapp_relay_undo_clock()', null, null),
  ('new', '521', 'public.whatsapp_relay_undo_note()', null, null),
  ('new', '521', 'public.whatsapp_relay_with_undo(text,jsonb)', null, null),
  ('new', '521', 'public.whatsapp_window_code(text)', null, null),
  ('new', '521', 'public.whatsapp_window_code_use(uuid,text,text)', null, null)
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
