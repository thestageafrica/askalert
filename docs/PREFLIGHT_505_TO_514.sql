-- PREFLIGHT for the pending migrations 505 to 514. READ-ONLY: one SELECT, it changes nothing.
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
-- Made from the migrations by comparing a test database at 504 with one at 514. Valid only while production is at migration 504 (docs/DEPLOY_MANIFEST.md, "SECOND ROUND").
with expected (kind, first_migration, fn, src_md5, needles) as (values
  ('part', '511', 'public.admin_catalog_health()', 'd06b662eaf04f35da2fa5610968560e5', array[$q$  v_gate constant integer := 15;$q$]),
  ('part', '506', 'public.admin_live_templates()', '3249c506db1f2e90a2250bfafc572e86', array[$q$'status', l.status, 'body', l.body)$q$]),
  ('whole', '505', 'public.bookings_stamp_completed_at()', 'c3df965be71273be44216b78e221dddf', null::text[]),
  ('part', '505', 'public.buyer_confirm_job_done(uuid)', '7e3cf43b34381d5d19332d16a42a6fed', array[$q$    raise exception 'booking_not_paid' using errcode = '22023';
  end if;$q$]),
  ('part', '505', 'public.buyer_get_request_base(uuid)', '6e76c168cbe163f414bc16466a81d09e', array[$q$'buyer_confirmed_at', b.buyer_confirmed_at,$q$]),
  ('part', '505', 'public.buyer_list_requests_base()', '6c1d991301dd933f68fcb3c7d3ab35fb', array[$q$'total_minor', b.total_minor,$q$]),
  ('part', '508', 'public.chat_media_deliver(uuid)', '27d7d391736b166ae5dde436838195ea', array[$q$v_identity uuid; v_res jsonb; v_what text;$q$, $q$    perform set_config('askalert.media_notice', coalesce(v_what, ''), true);$q$, $q$    perform set_config('askalert.media_notice', '', true);$q$, $q$    -- The picture itself on WhatsApp: a switch, off, and for senders on a paid plan. WhatsApp shows no WebP.
    if a.kind = 'image' and a.mime_type in ('image/jpeg', 'image/png') and public.feature_on('chat_media_into_whatsapp')
       and coalesce((v_res -> 'whatsapp' ->> 'ok')::boolean, false) and v_res -> 'whatsapp' ->> 'reason' = 'queued'
       and coalesce((public.chat_media_quote(public.chat_side_user(a.conversation_id, v_role), v_role, 'image') ->> 'paid_plan')::boolean, false) then
      select o.identity_id into v_identity from public.whatsapp_outbox o where o.idempotency_key = 'relay:media:' || m.id::text;
      insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
      values (v_identity, 'relay:file:' || a.id::text, jsonb_build_object('channel', 'whatsapp', 'kind', 'image', 'storageBucket', 'chat-media',
        'storagePath', a.storage_path, 'mimeType', a.mime_type, 'safeFilename', 'photo', 'serviceWindowOnly', true), 'queued')
      on conflict (idempotency_key) do nothing;
    end if;$q$]),
  ('part', '508', 'public.chat_media_tell_sender(chat_attachments,text)', '4d91b784e398b0cf6c0430e9660d2c51', array[$q$v_body text;
begin
  if a.source <> 'whatsapp' or a.identity_id is null then return; end if;$q$, $q$  insert into public.whatsapp_outbox$q$]),
  ('part', '508', 'public.chat_media_template(uuid,text,text,text,text,uuid)', '7a41af8b3ff7997afebea92f44ddc366', array[$q$t.language_code = 'en' and t.status = 'approved')$q$]),
  ('part', '508', 'public.chat_submit_photo(uuid,text)', '3b357127c3da15a8c88538976bc5392b', array[$q$  v_sent := public.conversation_send($q$, $q$  perform set_config('askalert.media_quiet', '', true);
$q$]),
  ('part', '508', 'public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)', 'ce7f4bdf5c9e5aa58ecd494321a0fdf2', array[$q$|| p_message_id::text;
begin$q$, $q$|| coalesce(p_body, '')
                  || E'\n\nReply here$q$, $q$|| coalesce(p_body, '')
                  || E'\n\nOpen chat$q$, $q$  if v_wa_identity is not null then
    select wi.last_inbound_at is not null$q$]),
  ('part', '505', 'public.get_booking_plan_base(uuid)', '7f95a83b74babef04ede3ef51917c395', array[$q$when v_booking.vendor_marked_done_at is not null then
        case v_caller_role$q$]),
  ('part', '513', 'public.notification_group_for_pre374(text)', '456957c57194b4a61775c744fac94022', array[$q$    when 'vendor_offer' then 'quotes' when 'updated_quote' then 'quotes'$q$]),
  ('part', '509', 'public.notifications_set_mode()', '240bd6bca96bfda07c84ef83e3626f56', array[$q$  if new.mode is null then
$q$]),
  ('part', '513', 'public.push_event_enqueue()', 'f98acdf8e1fe95c235f3ee4f8b7b1aad', array[$q$  v_ref := case when new.dedupe_key like$q$]),
  ('part', '513', 'public.request_deliver_match_lead_pre41(uuid)', 'bb52186e38efa849de7eb8cecfee7556', array[$q$   where l.vendor_profile_id = v_match.vendor_profile_id
     and l.created_at >= date_trunc('day', timezone('utc', now()));
  if v_sent_today >= v_daily_cap then$q$, $q$    'vendor_lead',
    'New lead',$q$, $q$      'lead_id', v_lead_id,
      'channel', 'in_app'
    )
  );$q$, $q$  if v_wa_live and v_identity is not null and v_match.vendor_user_id is not null then
    v_ent := public.consume_entitlement($q$]),
  ('part', '513', 'public.vendor_get_lead_pre84(uuid)', '3e14486b51621d1b1d35cedb8ab5426d', array[$q$  return v_row || jsonb_build_object('buyer_brief', v_brief);$q$]),
  ('part', '513', 'public.vendor_list_leads_pre84()', '0bcaf329ce9578de8c23bc44f7788f3d', array[$q$        'lead_ref', l.lead_ref,$q$]),
  ('part', '513', 'public.watchdog_run_detectors()', 'a832e03c56bb8c10fa0d72cff658f73d', array[$q$  v_counts := v_counts || jsonb_build_object('lifecycle_stuck', v_n);$q$]),
  ('part', '507', 'public.whatsapp_identity_ensure(text,text,text,timestamp with time zone,text,text,text)', 'cb84083989bc16361feaecb4e656bf9c', array[$q$last_inbound_at = p_inbound_at,$q$]),
  ('part', '508', 'public.whatsapp_media_store(uuid,uuid,text,text,uuid,text,text,text,integer)', 'abce3ad3d75b968cf4b0eee712af3790', array[$q$    v_sent := public.conversation_send($q$, $q$  perform set_config('askalert.media_quiet', '', true);
  if v_scanner$q$]),
  ('part', '508', 'public.whatsapp_outbox_shape()', '9aad170b0748eaa2e06e99789919fac2', array[$q$'relay:%' and new.payload->>'conversationId' is not null then$q$]),
  ('new', '511', 'public.admin_act_recruit_task(uuid,text,text)', null, null),
  ('new', '510', 'public.admin_delete_prospect(uuid,text,boolean)', null, null),
  ('new', '511', 'public.admin_demand_board(integer,text,text)', null, null),
  ('new', '510', 'public.admin_get_prospect(uuid)', null, null),
  ('new', '510', 'public.admin_list_prospects(text,text,text,text,boolean,integer,integer)', null, null),
  ('new', '510', 'public.admin_list_recruit_invites()', null, null),
  ('new', '510', 'public.admin_list_recruit_sources()', null, null),
  ('new', '511', 'public.admin_list_recruit_tasks(boolean)', null, null),
  ('new', '510', 'public.admin_make_recruit_invite(text,uuid,text)', null, null),
  ('new', '513', 'public.admin_match_candidates(uuid,text)', null, null),
  ('new', '513', 'public.admin_match_queue()', null, null),
  ('new', '513', 'public.admin_match_stats(integer)', null, null),
  ('new', '509', 'public.admin_menu_counts()', null, null),
  ('new', '509', 'public.admin_page_opened(text)', null, null),
  ('new', '512', 'public.admin_places_usage()', null, null),
  ('new', '514', 'public.admin_recruiter_books()', null, null),
  ('new', '514', 'public.admin_recruiter_pay(uuid,text,text)', null, null),
  ('new', '514', 'public.admin_recruiter_review(uuid,text,text)', null, null),
  ('new', '514', 'public.admin_recruiter_rewards(text)', null, null),
  ('new', '514', 'public.admin_recruiter_setup()', null, null),
  ('new', '513', 'public.admin_reserve_lead(uuid,text,text)', null, null),
  ('new', '510', 'public.admin_revoke_recruit_invite(uuid,text)', null, null),
  ('new', '512', 'public.admin_save_found_place(text,text,text,text,text)', null, null),
  ('new', '510', 'public.admin_save_prospect(uuid,jsonb,jsonb,boolean)', null, null),
  ('new', '510', 'public.admin_save_recruit_source(text,text,boolean)', null, null),
  ('new', '514', 'public.admin_save_recruiter_amount(text,integer,text)', null, null),
  ('new', '514', 'public.admin_save_recruiter_terms(text,text)', null, null),
  ('new', '513', 'public.admin_send_match(uuid,uuid[],text,boolean,text)', null, null),
  ('new', '510', 'public.admin_set_prospect_stage(uuid,text)', null, null),
  ('new', '514', 'public.admin_stop_recruiter(uuid,text)', null, null),
  ('new', '510', 'public.admin_supply_report(text,date,date)', null, null),
  ('new', '507', 'public.admin_whatsapp_window_stats(integer)', null, null),
  ('new', '505', 'public.booking_can_confirm(uuid)', null, null),
  ('new', '505', 'public.booking_close_confirm_notice()', null, null),
  ('new', '511', 'public.budget_band(bigint)', null, null),
  ('new', '513', 'public.buyer_ask_match(uuid,text)', null, null),
  ('new', '513', 'public.buyer_match_state(uuid)', null, null),
  ('new', '508', 'public.chat_photo_goes_as_picture(text,text,text,uuid,text)', null, null),
  ('new', '508', 'public.chat_photo_words(text)', null, null),
  ('new', '513', 'public.lead_reservations_run()', null, null),
  ('new', '513', 'public.manual_match_tell_staff(text,text,text,uuid)', null, null),
  ('new', '513', 'public.manual_match_watch()', null, null),
  ('new', '514', 'public.my_recruiter()', null, null),
  ('new', '509', 'public.my_request_news()', null, null),
  ('new', '509', 'public.my_request_opened(uuid)', null, null),
  ('new', '510', 'public.my_vendor_invites()', null, null),
  ('new', '507', 'public.my_whatsapp_window(text)', null, null),
  ('new', '509', 'public.notice_request_id(text)', null, null),
  ('new', '512', 'public.places_check_input(uuid,uuid)', null, null),
  ('new', '512', 'public.places_may(text)', null, null),
  ('new', '512', 'public.places_reserve(text,uuid)', null, null),
  ('new', '512', 'public.places_vendor_pick(uuid,text)', null, null),
  ('new', '510', 'public.prospect_move(uuid,text,uuid)', null, null),
  ('new', '510', 'public.prospect_on_vendor_approved()', null, null),
  ('new', '510', 'public.prospect_phone(text)', null, null),
  ('new', '510', 'public.prospect_rank(text)', null, null),
  ('new', '510', 'public.prospects_run()', null, null),
  ('new', '508', 'public.record_chat_photo_copy(uuid,integer)', null, null),
  ('new', '507', 'public.record_whatsapp_reach(text,text[])', null, null),
  ('new', '510', 'public.recruit_invite_code()', null, null),
  ('new', '514', 'public.recruiter_amount(text)', null, null),
  ('new', '514', 'public.recruiter_audit(text,uuid,jsonb)', null, null),
  ('new', '514', 'public.recruiter_cancel(uuid,text)', null, null),
  ('new', '514', 'public.recruiter_check(uuid)', null, null),
  ('new', '514', 'public.recruiter_join(integer,boolean)', null, null),
  ('new', '514', 'public.recruiter_marks(uuid)', null, null),
  ('new', '514', 'public.recruiter_open()', null, null),
  ('new', '514', 'public.recruiter_run()', null, null),
  ('new', '514', 'public.recruiter_spent()', null, null),
  ('new', '514', 'public.recruiter_switch_guard()', null, null),
  ('new', '514', 'public.recruiter_tell(uuid,text,text,text)', null, null),
  ('new', '510', 'public.supply_audit(text,uuid,jsonb)', null, null),
  ('new', '511', 'public.supply_demand_run()', null, null),
  ('new', '511', 'public.supply_hard_stops(uuid,uuid)', null, null),
  ('new', '511', 'public.supply_offers_service(uuid,uuid)', null, null),
  ('new', '511', 'public.supply_on_vendor_approved()', null, null),
  ('new', '513', 'public.supply_reasons(uuid,uuid)', null, null),
  ('new', '511', 'public.supply_rematch_vendor(uuid)', null, null),
  ('new', '511', 'public.supply_send_lead(uuid,uuid,jsonb)', null, null),
  ('new', '513', 'public.supply_send_team_lead(uuid,uuid)', null, null),
  ('new', '510', 'public.supply_staff(text[])', null, null),
  ('new', '511', 'public.supply_waiting()', null, null),
  ('new', '513', 'public.supply_why(uuid)', null, null),
  ('new', '513', 'public.supply_why_counts(text,text,text,date)', null, null),
  ('new', '510', 'public.vendor_invite_claim(text,timestamp with time zone)', null, null),
  ('new', '510', 'public.vendor_nominate(text)', null, null),
  ('new', '507', 'public.whatsapp_can_reply_to(uuid)', null, null),
  ('new', '507', 'public.whatsapp_hi_opens_window(uuid)', null, null),
  ('new', '507', 'public.whatsapp_window_signal()', null, null),
  ('new', '507', 'public.whatsapp_window_tap(text,text)', null, null)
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
