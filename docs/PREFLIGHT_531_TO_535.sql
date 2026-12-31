-- PREFLIGHT for the pending migrations 531 to 535. READ-ONLY: one SELECT, it changes nothing.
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
-- Made from the migrations by comparing a test database at 530 with one at 535. Valid only while production is at migration 530 (docs/DEPLOY_MANIFEST.md, "ROUND 5").
with expected (kind, first_migration, fn, src_md5, needles) as (values
  ('part', '531', 'public.chat_media_template(uuid,text,text,text,text,uuid)', 'a08fba6f8856a44f23453c3a4bffee2e', array[$q$AS $function$
begin$q$, $q$where t.name = 'askalert_chat_media' and$q$, $q$public.wa_live_template('askalert_chat_media', 'en')$q$, $q$'notificationEvent', 'chat_media', 'templateName', 'askalert_chat_media', 'templateValues',$q$, $q$'kind', p_kind, 'chat_url', 'https://www.askalert.com' || p_url)$q$]),
  ('part', '534', 'public.my_plug_track(text)', '17cb4122a6852800b236a1a88f190a31', array[$q$w.status, w.vests_at, w.expires_at,$q$, $q$r.kind, r.amount, r.vests_at, r.expires_at,$q$, $q$'status', status, 'date', case status when 'waiting' then vests_at when 'earned' then expires_at end, 'new', fresh)$q$, $q$jsonb_build_object('n', f.n, 'status', f.status, 'name', f.name)$q$, $q$select row_number() over (order by g.joined_at, g.id) as n,$q$, $q$'paused', not public.feature_on('plug_referral_code_field'),$q$]),
  ('whole', '532', 'public.my_whatsapp_window(text)', '2f816b5dec1eba77661fa52d01d55d70', null::text[]),
  ('part', '531', 'public.plan_tell_whatsapp(uuid,text,text,text,text,text,boolean)', '82bb41d95792df8d45670b925e8f403d', array[$q$where name = case when p_ended then 'askalert_plan_ended' else 'askalert_plan_ending' end and status$q$, $q$'templateName', case when p_ended then 'askalert_plan_ended' else 'askalert_plan_ending' end,$q$, $q$'notificationEvent', case when p_ended then 'plan_ended' else 'plan_ending' end,$q$, $q$'end_date', p_date, 'plan_url', v_url)$q$, $q$else '/app/plan/' end;$q$]),
  ('part', '531', 'public.request_enqueue_vendor_lead_whatsapp_pre110(uuid,uuid,text,text,text,text,integer)', 'df932f290e72d6dda230db5f918b22e8', array[$q$where t.name = 'askalert_vendor_lead'$q$]),
  ('part', '532', 'public.vendor_status_notify()', '1f0ddb0f389f9b19dbc218cddb88b6ed', array[$q$'Leads are open. You can reply to them now.';$q$]),
  ('part', '531', 'public.whatsapp_run_account_reminders(timestamp with time zone,integer)', '5bfbb03d3cd167b804df7e9087114f23', array[$q$v_url := 'https://www.askalert.com/auth/claim/?token=' || (public.create_whatsapp_claim_token(r.id, 'buyer_claim')->>'token');$q$, $q$  v_url text;$q$, $q$jsonb_build_object('request_ref', r.request_ref, 'claim_url', v_url)$q$]),
  ('new', '533', 'public.admin_channel_numbers(date,date)', null, null),
  ('new', '532', 'public.admin_channel_settings()', null, null),
  ('new', '534', 'public.admin_plug_share_text()', null, null),
  ('new', '532', 'public.admin_save_channel_setting(text,text,text)', null, null),
  ('new', '534', 'public.admin_save_plug_share_text(text,text)', null, null),
  ('new', '532', 'public.channel_approval_line(uuid)', null, null),
  ('new', '532', 'public.channel_card_close(text)', null, null),
  ('new', '532', 'public.channel_card_for(uuid,text)', null, null),
  ('new', '532', 'public.channel_click(text)', null, null),
  ('new', '532', 'public.channel_on()', null, null),
  ('new', '532', 'public.channel_public()', null, null),
  ('new', '532', 'public.channel_switch_guard()', null, null),
  ('new', '532', 'public.channel_whatsapp_invite(uuid)', null, null),
  ('new', '535', 'public.my_prize_page(text)', null, null),
  ('new', '532', 'public.my_whatsapp_window_pre532(text)', null, null),
  ('new', '534', 'public.plug_share_text()', null, null)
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
