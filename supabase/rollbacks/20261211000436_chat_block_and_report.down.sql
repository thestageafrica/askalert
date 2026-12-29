-- Rollback for 20261211000436_chat_block_and_report.sql
-- Blocks and chat pauses are deleted. Automatic entries and reports from numbers with no account are deleted too: the old table cannot store them.

drop trigger if exists messages_people_block on public.messages;
drop function if exists public.messages_people_block();
drop function if exists public.admin_chat_report_action(uuid, text, text, integer);
drop function if exists public.whatsapp_chat_word(uuid, text, text);
drop function if exists public.chat_block_remove(uuid);
drop function if exists public.chat_blocked_list();
drop function if exists public.chat_block_set(uuid, boolean);
drop function if exists public.chat_talk_state(uuid);
drop function if exists public.chat_my_role(uuid);
drop function if exists public.chat_block_apply(uuid, text, boolean, text);

CREATE OR REPLACE FUNCTION public.conversation_chat_block(p_conversation_id uuid, p_role text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  c public.conversations;
  v_booking uuid;
  v_rule text;
begin
  if coalesce(p_role, '') not in ('buyer', 'vendor', 'agent', 'bot') then return null; end if;
  select * into c from public.conversations where id = p_conversation_id;
  if not found or c.kind <> 'buyer_vendor' or c.request_id is null then return null; end if;
  select bk.id into v_booking
    from public.bookings bk join public.missions m on m.id = bk.mission_id
   where m.request_id = c.request_id
     and exists (select 1 from public.conversation_participants cp
                  where cp.conversation_id = c.id and cp.vendor_profile_id = bk.vendor_profile_id and cp.role = 'vendor')
   order by bk.created_at desc limit 1;
  if v_booking is null then return null; end if;
  -- The assistant writes for the buyer.
  v_rule := public.booking_chat_rule(v_booking, case when p_role = 'vendor' then 'vendor' else 'buyer' end);
  return case v_rule when 'locked' then 'chat_locked' when 'read_only' then 'chat_closed' when 'templated' then 'chat_restricted' end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.conversation_report_abuse(p_conversation_id uuid, p_reason text, p_message_id uuid DEFAULT NULL::uuid, p_category text DEFAULT 'other'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_role text;
  v_category text := coalesce(nullif(btrim(p_category), ''), 'other');
  v_ref text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.conversation_user_is_participant(p_conversation_id) then
    raise exception 'not_participant';
  end if;
  if char_length(trim(coalesce(p_reason, ''))) < 1 then
    raise exception 'empty_reason';
  end if;
  if v_category not in ('harassment', 'spam', 'scam', 'contact_sharing', 'inappropriate', 'other') then
    v_category := 'other';
  end if;
  if (select count(*) from public.conversation_abuse_reports r
       where r.reporter_user_id = v_uid and r.created_at > timezone('utc', now()) - interval '1 hour') >= public.usage_setting('chat_reports_per_hour', 5) then
    raise exception 'rate_limited';
  end if;
  if p_message_id is not null and not exists (
    select 1 from public.messages m where m.id = p_message_id and m.conversation_id = p_conversation_id
  ) then
    p_message_id := null;
  end if;

  select cp.role into v_role
    from public.conversation_participants cp
    left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
   where cp.conversation_id = p_conversation_id and (cp.user_id = v_uid or vp.user_id = v_uid)
   limit 1;

  insert into public.conversation_abuse_reports (
    conversation_id, message_id, reporter_user_id, reason, category, reporter_role
  ) values (
    p_conversation_id, p_message_id, v_uid, left(trim(p_reason), 280), v_category, v_role
  )
  returning id into v_id;

  select r.request_ref into v_ref
    from public.conversations c join public.requests r on r.id = c.request_id
   where c.id = p_conversation_id;

  perform public.notify_admins(
    'system', 'Chat report: ' || replace(v_category, '_', ' '),
    'A ' || coalesce(v_role, 'chat participant') || ' reported a chat' ||
      case when v_ref is null then '' else ' on request ' || v_ref end || '.',
    'conversation', p_conversation_id::text, '/disputes/?tab=chat-reports',
    'abuse:' || v_id::text, 'all', 'warn'
  );

  return jsonb_build_object('ok', true, 'report_id', v_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.whatsapp_relay_inbound(p_identity_id uuid, p_body text, p_context_wamid text DEFAULT NULL::text, p_conversation_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user uuid;
  v_is_vendor boolean;
  v_conv uuid := p_conversation_id;
  v_source text := 'reply_tap';
  v_lead public.vendor_leads;
  v_ptr public.whatsapp_active_chat;
  v_opts jsonb;
  v_role text;
  v_sent jsonb;
  v_status text;
  v_delivery text;
  v_msg uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  select wi.user_id into v_user from public.whatsapp_identities wi where wi.id = p_identity_id;
  v_is_vendor := exists (select 1 from public.vendor_whatsapp_links l where l.identity_id = p_identity_id)
              or exists (select 1 from public.vendor_profiles vp where v_user is not null and vp.user_id = v_user);

  -- An explicit target always wins: the message they swiped to reply to.
  if v_conv is null and p_context_wamid is not null then
    select (o.payload->>'conversationId')::uuid into v_conv
      from public.whatsapp_outbox o
     where o.identity_id = p_identity_id and o.provider_wamid = p_context_wamid and o.idempotency_key like 'relay:%';
    if v_conv is not null then
      v_source := 'swipe';
    else
      -- Or a new-lead alert: that lead's chat, or a request for the caller to open one.
      select l.* into v_lead
        from public.whatsapp_outbox o
        join public.vendor_leads l on o.idempotency_key = 'vendor-lead:' || l.id::text
       where o.identity_id = p_identity_id and o.provider_wamid = p_context_wamid;
      if found then
        select c.id into v_conv
          from public.conversations c
          join public.conversation_participants cp
            on cp.conversation_id = c.id and cp.role = 'vendor' and cp.vendor_profile_id = v_lead.vendor_profile_id
         where c.request_id = v_lead.request_id and c.kind = 'buyer_vendor'
         limit 1;
        if v_conv is null then
          return jsonb_build_object('status', 'lead', 'role', 'vendor', 'is_vendor', true, 'lead_id', v_lead.id);
        end if;
        v_source := 'swipe';
      end if;
    end if;
  end if;

  -- A chat message between a buyer and a vendor is human to human: a thread a team member holds does not stop it.

  -- No explicit target. A buyer with more than one open vendor chat is always asked which one, never guessed.
  -- A chat is open on this phone while a message of it reached the phone, or it was chosen, in the last 72 hours.
  if v_conv is null then
    select coalesce(jsonb_agg(jsonb_build_object(
             'conversation_id', d.cid, 'role', public.whatsapp_chat_role(p_identity_id, d.cid),
             'title', public.whatsapp_chat_title(d.cid, public.whatsapp_chat_role(p_identity_id, d.cid))) order by d.at desc), '[]'::jsonb)
      into v_opts
      from (
        select x.cid, max(x.at) as at
          from (
            select (o.payload->>'conversationId')::uuid as cid, o.created_at as at
              from public.whatsapp_outbox o
             where o.identity_id = p_identity_id and o.idempotency_key like 'relay:%'
               and o.payload->>'conversationId' is not null
               and o.status not in ('failed', 'skipped')
               and o.created_at > timezone('utc', now()) - interval '72 hours'
            union all
            select a.conversation_id, a.counterpart_at
              from public.whatsapp_active_chat a
             where a.identity_id = p_identity_id
               and a.counterpart_at > timezone('utc', now()) - interval '72 hours'
          ) x
         group by x.cid
      ) d
     where public.whatsapp_chat_role(p_identity_id, d.cid) is not null;

    if exists (select 1 from jsonb_array_elements(v_opts) e where e->>'role' = 'buyer') then
      if jsonb_array_length(v_opts) > 1 then
        return jsonb_build_object('status', 'ask', 'is_vendor', v_is_vendor,
          'options', (select jsonb_agg(e - 'role') from (select e from jsonb_array_elements(v_opts) e limit 10) y));
      end if;
      v_conv := (v_opts->0->>'conversation_id')::uuid;
    end if;
  end if;

  -- A vendor's side keeps the active chat, and is asked only when two buyers wrote within 30 minutes.
  if v_conv is null then
    select * into v_ptr from public.whatsapp_active_chat a where a.identity_id = p_identity_id;
    if found and v_ptr.counterpart_at > timezone('utc', now()) - interval '72 hours'
       and public.whatsapp_chat_role(p_identity_id, v_ptr.conversation_id) is not null then
      v_conv := v_ptr.conversation_id;
      if v_ptr.source = 'delivered' then
        select coalesce(jsonb_agg(e - 'role'), '[]'::jsonb)
          into v_opts
          from jsonb_array_elements(v_opts) e
         where exists (
           select 1 from public.whatsapp_outbox o
            where o.identity_id = p_identity_id and o.idempotency_key like 'relay:%'
              and o.payload->>'conversationId' = e->>'conversation_id'
              and abs(extract(epoch from (o.created_at - v_ptr.counterpart_at))) <= 1800);
        if jsonb_array_length(v_opts) > 1 then
          return jsonb_build_object('status', 'ask', 'is_vendor', v_is_vendor,
            'options', (select jsonb_agg(e) from (select e from jsonb_array_elements(v_opts) e limit 10) y));
        end if;
      end if;
    end if;
  end if;

  if v_conv is null then
    return jsonb_build_object('status', 'none', 'is_vendor', v_is_vendor);
  end if;

  v_role := public.whatsapp_chat_role(p_identity_id, v_conv);
  if v_role is null then
    return jsonb_build_object('status', 'closed');
  end if;

  if coalesce(current_setting('askalert.route_only', true), '') = 'on' then
    return jsonb_build_object('status', 'target', 'role', v_role, 'is_vendor', v_is_vendor, 'conversation_id', v_conv);
  end if;
  -- A reply typed on WhatsApp is inside the sender's open 24-hour window and is not metered for a vendor (Vendor Free
  -- included), on the sending leg or the delivery leg. A plan can still refuse a buyer; the processor says so plainly.
  perform set_config('askalert.wa_reply_unmetered', 'on', true);
  begin
    v_sent := public.conversation_send(v_conv, p_body, 'whatsapp', v_role);
  exception when others then
    return jsonb_build_object('status', 'failed', 'role', v_role, 'conversation_id', v_conv, 'error', case
      when sqlerrm like '%plan_limit_reached%' then 'plan_limit_reached'
      when sqlerrm like '%rate_limited%' then 'rate_limited'
      else 'send_failed' end);
  end;
  if coalesce((v_sent->>'ok')::boolean, true) is not true then
    return jsonb_build_object('status', case when v_sent->>'error' = 'moderator_blocked' then 'refused' else 'failed' end,
      'role', v_role, 'conversation_id', v_conv, 'error', v_sent->>'error');
  end if;

  -- An explicit choice becomes the active chat.
  if p_conversation_id is not null or v_source = 'swipe' then
    perform public.whatsapp_set_active_chat(p_identity_id, v_conv, case when p_conversation_id is not null then 'pick' else 'swipe' end);
  end if;

  -- How it was delivered: on the counterpart's WhatsApp, in the app only (no open window), or still being checked.
  v_msg := nullif(v_sent->>'message_id', '')::uuid;
  select m.status into v_status from public.messages m where m.id = v_msg;
  v_delivery := case
    when v_status in ('under_review') then 'review'
    when coalesce((v_sent->'notify'->'whatsapp'->>'ok')::boolean, false) then 'whatsapp'
    else 'app' end;
  return jsonb_build_object('status', 'sent', 'role', v_role, 'conversation_id', v_conv, 'message_id', v_msg, 'delivery', v_delivery,
    'title', public.whatsapp_chat_title(v_conv, v_role),
    'filtered', coalesce((v_sent->>'filtered')::boolean, false));
end;
$function$;

CREATE OR REPLACE FUNCTION public.whatsapp_media_check(p_identity_id uuid, p_kind text, p_ref text, p_context_wamid text DEFAULT NULL::text, p_conversation_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_to jsonb; v_role text; v_conv uuid; v_user uuid; v_quote jsonb; v_reason text; v_block text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('image', 'voice') then raise exception 'invalid_kind' using errcode = '22023'; end if;
  if exists (select 1 from public.chat_attachments a where a.source_ref = p_ref) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  perform set_config('askalert.route_only', 'on', true);
  v_to := public.whatsapp_relay_inbound(p_identity_id, 'x', p_context_wamid, p_conversation_id);
  perform set_config('askalert.route_only', '', true);
  if v_to ->> 'status' <> 'target' then
    -- Not for a chat: a voice note for a request comes with a paid buyer plan too.
    if p_kind = 'voice' then
      v_to := v_to || jsonb_build_object('voice_allowed', public.chat_media_quote((select wi.user_id from public.whatsapp_identities wi where wi.id = p_identity_id), 'buyer', 'voice') -> 'voice_allowed');
    end if;
    return v_to;
  end if;
  v_role := v_to ->> 'role';
  v_conv := (v_to ->> 'conversation_id')::uuid;
  v_user := public.chat_side_user(v_conv, v_role);
  v_quote := public.chat_media_quote(v_user, v_role, p_kind);
  v_block := public.conversation_chat_block(v_conv, v_role);
  v_reason := case
    when v_block is not null then 'chat_closed'
    when not public.feature_on('chat_photos_' || v_role) and p_kind = 'image' then 'photos_off'
    when p_kind = 'voice' and not (v_quote ->> 'voice_allowed')::boolean then 'voice_not_in_plan'
    when p_kind = 'image' and public.chat_photos_today(v_user, p_identity_id) >= public.usage_setting('chat_photos_per_day', 30) then 'photo_day_limit'
    when not (v_quote ->> 'affordable')::boolean then 'no_allowance' end;
  return v_to || jsonb_build_object('allowed', v_reason is null, 'reason', v_reason, 'units', v_quote -> 'units',
    'max_seconds', public.usage_setting('voice_note_seconds', 60));
end;
$function$;

CREATE OR REPLACE FUNCTION public.whatsapp_media_store(p_identity_id uuid, p_conversation_id uuid, p_kind text, p_ref text, p_id uuid, p_path text, p_mime text, p_caption text DEFAULT NULL::text, p_seconds integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_role text; v_user uuid; v_quote jsonb; v_sent jsonb; v_message uuid; v_scanner boolean := public.vendor_scanner_configured();
  v_caption text := case when p_kind = 'image' then nullif(btrim(coalesce(p_caption, '')), '') end;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('image', 'voice') or p_path is distinct from p_conversation_id::text || '/' || split_part(p_path, '/', 2) or position(p_id::text in p_path) = 0 then
    raise exception 'invalid_media' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('wa_media:' || p_ref, 0));
  if exists (select 1 from public.chat_attachments a where a.source_ref = p_ref) then
    return jsonb_build_object('status', 'duplicate');
  end if;
  v_role := public.whatsapp_chat_role(p_identity_id, p_conversation_id);
  if v_role is null then return jsonb_build_object('status', 'refused', 'reason', 'chat_closed'); end if;
  v_user := public.chat_side_user(p_conversation_id, v_role);
  -- Asked again here: the plan or the balance can change while the file downloads.
  v_quote := public.chat_media_quote(v_user, v_role, p_kind);
  if p_kind = 'voice' and not (v_quote ->> 'voice_allowed')::boolean then return jsonb_build_object('status', 'refused', 'reason', 'voice_not_in_plan'); end if;
  begin
    perform set_config('askalert.message_kind', p_kind, true);
    perform set_config('askalert.media_quiet', case when v_caption is null then 'on' else '' end, true);
    v_sent := public.conversation_send(p_conversation_id, coalesce(v_caption, case p_kind when 'image' then 'Photo' else 'Voice note' end), 'whatsapp', v_role);
    v_message := nullif(v_sent ->> 'message_id', '')::uuid;
    if v_message is null then raise exception 'moderator_blocked'; end if;
    insert into public.chat_attachments (id, conversation_id, message_id, uploader_user_id, identity_id, sender_role, storage_path, status, kind, source, source_ref, mime_type, duration_seconds)
    values (p_id, p_conversation_id, v_message, v_user, p_identity_id, v_role, p_path, case when v_scanner then 'scanning' else 'not_scanned' end,
      p_kind, 'whatsapp', p_ref, p_mime, p_seconds);
  exception when others then
    perform set_config('askalert.message_kind', '', true);
    perform set_config('askalert.media_quiet', '', true);
    return jsonb_build_object('status', 'refused', 'reason', case
      when sqlerrm like '%plan_limit_reached%' then 'no_allowance'
      when sqlerrm like '%rate_limited%' then 'too_fast'
      when sqlerrm like '%moderator_blocked%' then 'caption_refused'
      when sqlerrm like '%chat_%' then 'chat_closed'
      else 'failed' end);
  end;
  perform set_config('askalert.message_kind', '', true);
  perform set_config('askalert.media_quiet', '', true);
  if v_scanner then perform public.enqueue_job(jsonb_build_object('type', 'scan_case_photo', 'photo_id', p_id)); end if;
  perform public.whatsapp_set_active_chat(p_identity_id, p_conversation_id, 'swipe');
  return jsonb_build_object('status', 'stored', 'role', v_role, 'units', case when v_user is null then 0 else (v_quote ->> 'units')::integer end,
    'filtered', coalesce((v_sent ->> 'filtered')::boolean, false));
end;
$function$;

CREATE OR REPLACE FUNCTION public.chat_report_notify(p_report conversation_abuse_reports, p_status text, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_mode text := case when p_report.reporter_role = 'vendor' then 'vendor' else 'buyer' end;
  v_title text;
  v_body text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if p_status = 'reviewing' then
    v_title := 'We are reviewing your report';
    v_body := 'Our team has started looking at the chat you reported. We will tell you what we decide.';
  elsif p_status = 'resolved' then
    v_title := 'Your report was resolved';
    v_body := 'Our team looked into the chat you reported and acted on it.';
  elsif p_status = 'dismissed' then
    v_title := 'Your report was reviewed';
    v_body := 'Our team looked at the chat you reported and found no breach of the rules.';
  else
    return;
  end if;
  if v_note is not null and p_status in ('resolved', 'dismissed') then
    v_body := v_body || ' Note from the team: ' || left(v_note, 300);
  end if;
  perform public.notify(
    p_report.reporter_user_id::text, v_mode, 'chat_report_update',
    jsonb_build_object('title', v_title, 'body', v_body),
    case when v_mode = 'vendor' then '/vendor/chat/open/?id=' else '/app/chat/open/?id=' end || p_report.conversation_id::text,
    'chat_report:' || p_report.id::text || ':' || p_status, p_report.id::text, null
  );
exception when others then
  perform public.ops_alert('chat_report_notify', sqlstate);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_chat_reports(p_status text DEFAULT 'open'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_out jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.created_at desc), '[]'::jsonb) into v_out
  from (
    select
      r.id, r.status, r.category, public.mask_contact_text(r.reason) as reason, r.created_at, r.reporter_role,
      r.resolution_note, r.resolved_at, r.conversation_id, r.message_id,
      c.kind as conversation_kind, c.request_id, rq.request_ref,
      r.reporter_user_id,
      nullif(btrim(coalesce(p.display_name, '')), '') as reporter_name,
      p.created_at as reporter_joined_at,
      (select nullif(btrim(coalesce(vp.display_name, vp.business_name, '')), '')
         from public.vendor_profiles vp where vp.user_id = r.reporter_user_id limit 1) as reporter_business,
      (select count(*) from public.conversation_abuse_reports r2 where r2.reporter_user_id = r.reporter_user_id) as reporter_report_count
    from public.conversation_abuse_reports r
    join public.conversations c on c.id = r.conversation_id
    left join public.requests rq on rq.id = c.request_id
    left join public.profiles p on p.id = r.reporter_user_id
    where case p_status
            when 'open' then r.status in ('open', 'reviewing')
            when 'done' then r.status in ('resolved', 'dismissed')
            else true end
    order by r.created_at desc
    limit 200
  ) t;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'chat_report_reporters_viewed', 'conversation_abuse_reports', null,
          jsonb_build_object('count', jsonb_array_length(v_out)));
  return v_out;
end;
$function$;

drop function if exists public.chat_report_add(uuid, text, text, text, uuid, text);
drop function if exists public.chat_person_flag(text, text, uuid);
drop function if exists public.chat_people_block(uuid, text);
drop function if exists public.chat_side_keys(uuid, text);
drop table if exists public.chat_restrictions;
drop table if exists public.chat_blocks;
delete from public.conversation_abuse_reports where reporter_user_id is null;
drop index if exists public.conversation_abuse_reports_one_flag;
drop index if exists public.conversation_abuse_reports_reported;
alter table public.conversation_abuse_reports
  drop column if exists reporter_key, drop column if exists reported_key, drop column if exists reported_role, drop column if exists source,
  alter column reporter_user_id set not null;
create policy conversation_abuse_reports_insert on public.conversation_abuse_reports for insert to authenticated
  with check (reporter_user_id = auth.uid() and public.conversation_user_is_participant(conversation_id));
grant insert, update, delete on public.conversation_abuse_reports to authenticated;
delete from public.notifications where event_type in ('chat_warning', 'chat_restricted');
delete from public.notification_templates where event_key in ('chat_warning', 'chat_restricted');
delete from public.price_settings where key in ('chat_blocks_per_day', 'chat_reports_per_day', 'chat_flag_people', 'chat_flag_days', 'chat_restrict_days');
