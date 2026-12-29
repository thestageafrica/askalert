-- PREFLIGHT for the pending migrations 505 to 508. READ-ONLY: one SELECT, it changes nothing.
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
-- Made from the migrations by comparing a test database at 504 with one at 508. Valid only while production is at migration 504 (docs/DEPLOY_MANIFEST.md, "The next deploy").
with expected (kind, first_migration, fn, src_md5, needles) as (values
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
  ('part', '507', 'public.whatsapp_identity_ensure(text,text,text,timestamp with time zone,text,text,text)', 'cb84083989bc16361feaecb4e656bf9c', array[$q$last_inbound_at = p_inbound_at,$q$]),
  ('part', '508', 'public.whatsapp_media_store(uuid,uuid,text,text,uuid,text,text,text,integer)', 'abce3ad3d75b968cf4b0eee712af3790', array[$q$    v_sent := public.conversation_send($q$, $q$  perform set_config('askalert.media_quiet', '', true);
  if v_scanner$q$]),
  ('part', '508', 'public.whatsapp_outbox_shape()', '9aad170b0748eaa2e06e99789919fac2', array[$q$'relay:%' and new.payload->>'conversationId' is not null then$q$]),
  ('new', '507', 'public.admin_whatsapp_window_stats(integer)', null, null),
  ('new', '505', 'public.booking_can_confirm(uuid)', null, null),
  ('new', '505', 'public.booking_close_confirm_notice()', null, null),
  ('new', '508', 'public.chat_photo_goes_as_picture(text,text,text,uuid,text)', null, null),
  ('new', '508', 'public.chat_photo_words(text)', null, null),
  ('new', '507', 'public.my_whatsapp_window(text)', null, null),
  ('new', '508', 'public.record_chat_photo_copy(uuid,integer)', null, null),
  ('new', '507', 'public.record_whatsapp_reach(text,text[])', null, null),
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
