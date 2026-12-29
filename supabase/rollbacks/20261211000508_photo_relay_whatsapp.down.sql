-- Takes back 20261211000508_photo_relay_whatsapp.sql

CREATE OR REPLACE FUNCTION public.conversation_notify_relay_pre41(p_conversation_id uuid, p_message_id uuid, p_sender_role text, p_body text, p_filtered boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_kind text;
  v_request_id uuid;
  v_buyer_user uuid;
  v_vendor_user uuid;
  v_vendor_profile uuid;
  v_recipient_user uuid;
  v_title text;
  v_url text;
  v_peer_label text;
  v_notif_id uuid;
  v_wa_identity uuid;
  v_window_open boolean := false;
  v_window_only boolean := false;
  v_wa_ok boolean := false;
  v_wa_reason text := 'not_attempted';
  v_outbox_id uuid;
  v_quiet boolean := false;
  v_prefs jsonb;
  v_qh_start integer;
  v_qh_end integer;
  v_hour integer;
  v_hold timestamptz;
  -- 'photo' or 'voice note' while chat_media_deliver announces one; empty for a text.
  v_media text := nullif(current_setting('askalert.media_notice', true), '');
  v_key text := 'relay:' || case when nullif(current_setting('askalert.media_notice', true), '') is null then '' else 'media:' end || p_message_id::text;
begin
  select c.kind, c.request_id into v_kind, v_request_id
    from public.conversations c
   where c.id = p_conversation_id;
  if not found or v_kind is distinct from 'buyer_vendor' then
    return jsonb_build_object('ok', false, 'reason', 'not_buyer_vendor');
  end if;

  select cp.user_id into v_buyer_user
    from public.conversation_participants cp
   where cp.conversation_id = p_conversation_id and cp.role = 'buyer'
   limit 1;

  select cp.user_id, cp.vendor_profile_id into v_vendor_user, v_vendor_profile
    from public.conversation_participants cp
   where cp.conversation_id = p_conversation_id and cp.role = 'vendor'
   limit 1;

  if p_sender_role = 'vendor' then
    v_recipient_user := v_buyer_user;
    v_title := 'Vendor question';
    v_url := '/app/chat/open/?id=' || p_conversation_id::text;
    v_peer_label := coalesce(
      (
        select nullif(split_part(coalesce(vp.display_name, vp.business_name, ''), ' ', 1), '')
          from public.vendor_profiles vp where vp.id = v_vendor_profile
      ),
      'Vendor'
    );
  else
    v_recipient_user := v_vendor_user;
    v_title := 'Buyer reply';
    v_url := '/vendor/chat/open/?id=' || p_conversation_id::text;
    v_peer_label := coalesce(
      (
        select case
          when nullif(btrim(p.display_name), '') is null then 'Buyer'
          else 'Buyer · ' || left(split_part(p.display_name, ' ', 1), 24)
        end
          from public.profiles p where p.id = v_buyer_user
      ),
      'Buyer'
    );
  end if;

  -- Contact leakage → admin flag (type system; constrained enum).
  if coalesce(p_filtered, false) then
    insert into public.admin_notifications (
      type, severity, title, body, entity_type, entity_id, deep_link, dedupe_key, audience
    ) values (
      'system',
      'warn',
      'Contact details masked',
      left('A relayed chat message hid contact details.', 180),
      'conversation',
      p_conversation_id::text,
      '/admin/whatsapp/',
      'leak:' || p_message_id::text,
      'all'
    )
    on conflict (dedupe_key) do nothing;
  end if;

  if v_recipient_user is not null then
    select np.quiet_hours into v_prefs
      from public.notification_preferences np
     where np.user_id = v_recipient_user::text;
    if v_prefs is not null then
      v_qh_start := coalesce((v_prefs ->> 'startHour')::integer, 21);
      v_qh_end := coalesce((v_prefs ->> 'endHour')::integer, 7);
      v_hour := extract(hour from now() at time zone 'Africa/Lagos')::integer;
      if v_qh_start = v_qh_end then
        v_quiet := false;
      elsif v_qh_start > v_qh_end then
        v_quiet := v_hour >= v_qh_start or v_hour < v_qh_end;
      else
        v_quiet := v_hour >= v_qh_start and v_hour < v_qh_end;
      end if;
      -- The admin switch: with WhatsApp quiet hours off, nobody is held.
      v_quiet := v_quiet and coalesce((select (s.value #>> '{}')::boolean from public.app_settings s
                                        where s.key = 'quiet_hours_whatsapp' and jsonb_typeof(s.value) = 'boolean'), true);
      if v_quiet then v_hold := public.whatsapp_quiet_end(v_qh_end); end if;
    end if;

    insert into public.notifications (user_id, event_type, title, body, url, data)
    values (
      v_recipient_user::text,
      'chat_message',
      v_title,
      left(v_peer_label || ': ' || coalesce(p_body, ''), 180),
      v_url,
      jsonb_build_object(
        'conversation_id', p_conversation_id,
        'message_id', p_message_id,
        'request_id', v_request_id,
        'sender_role', p_sender_role,
        'filtered', coalesce(p_filtered, false)
      )
    )
    returning id into v_notif_id;
  end if;

  -- Resolve recipient WhatsApp identity (buyer request identity or vendor linked phone).
  if p_sender_role = 'vendor' then
    select r.whatsapp_identity_id into v_wa_identity
      from public.requests r where r.id = v_request_id;
    if v_wa_identity is null and v_buyer_user is not null then
      select wi.id into v_wa_identity
        from public.whatsapp_identities wi
       where wi.user_id = v_buyer_user
       order by wi.last_inbound_at desc nulls last
       limit 1;
    end if;
  else
    select vwl.identity_id into v_wa_identity
      from public.vendor_whatsapp_links vwl
     where vwl.vendor_profile_id = v_vendor_profile
       and not coalesce(vwl.alerts_paused, false)
     limit 1;
    if v_wa_identity is null and v_vendor_user is not null then
      select wi.id into v_wa_identity
        from public.whatsapp_identities wi
       where wi.user_id = v_vendor_user
       order by wi.last_inbound_at desc nulls last
       limit 1;
    end if;
  end if;

  if v_wa_identity is not null then
    select wi.last_inbound_at is not null
       and wi.last_inbound_at > timezone('utc', coalesce(v_hold, now())) - interval '23 hours 55 minutes'
       and wi.opted_out_at is null
       and not coalesce(wi.blocked, false)
       and not coalesce(wi.unreachable, false)
      into v_window_open
      from public.whatsapp_identities wi
     where wi.id = v_wa_identity;

    if coalesce(v_window_open, false) then
      begin
        -- Recipient WA send uses service-role metering against recipient when linked.
        v_window_only := p_sender_role = 'vendor' and v_recipient_user is not null
          and not public.buyer_has_whatsapp_chat(v_recipient_user);
        if v_recipient_user is not null and not v_window_only and v_media is null then
          perform public.consume_entitlement_or_raise(
            v_recipient_user,
            case when p_sender_role = 'vendor' then 'buyer' else 'vendor' end,
            'send_whatsapp_service',
            jsonb_build_object('conversation_id', p_conversation_id, 'relay', true),
            'relay_notify_wa:' || p_message_id::text
          );
        end if;

        insert into public.whatsapp_outbox (identity_id, idempotency_key, not_before, payload, status)
        values (
          v_wa_identity,
          v_key,
          timezone('utc', v_hold),
          jsonb_build_object(
            'channel', 'whatsapp',
            'kind', 'text',
            'body', left(
              case
                when v_media is not null then
                  v_peer_label || ' sent a ' || v_media || '. Open the chat to ' || case v_media when 'photo' then 'view' else 'hear' end
                  || ' it.' || E'\n\nOpen chat: ' || v_url
                when p_sender_role = 'vendor' then
                  'Question from ' || v_peer_label || ':' || E'\n' || coalesce(p_body, '')
                  || E'\n\nReply here or open the app: ' || v_url
                else
                  'Reply from ' || v_peer_label || ':' || E'\n' || coalesce(p_body, '')
                  || E'\n\nOpen chat: ' || v_url
              end,
              900
            ),
            'conversationId', p_conversation_id,
            'messageId', p_message_id,
            'requestId', v_request_id
          ) || case when v_window_only then '{"serviceWindowOnly": true}'::jsonb else '{}'::jsonb end
            || case when v_hold is not null then '{"quietHeld": true}'::jsonb else '{}'::jsonb end,
          'queued'
        )
        on conflict (idempotency_key) do nothing
        returning id into v_outbox_id;

        v_wa_ok := v_outbox_id is not null
          or exists (select 1 from public.whatsapp_outbox o where o.idempotency_key = v_key);
        v_wa_reason := case when v_wa_ok and v_hold is not null then 'held_quiet_hours' when v_wa_ok then 'queued' else 'duplicate_or_failed' end;
      exception when others then
        v_wa_ok := false;
        v_wa_reason := left(SQLERRM, 120);
      end;
    else
      v_wa_reason := 'window_closed_or_unavailable';
      if v_media is not null and public.chat_media_template(v_wa_identity, v_key, v_media, v_peer_label, v_url, p_conversation_id) then
        v_wa_ok := true;
        v_wa_reason := 'template';
        update public.whatsapp_outbox set not_before = timezone('utc', v_hold), payload = payload || '{"quietHeld": true}'::jsonb
         where v_hold is not null and idempotency_key = 'relay:media-template:' || substr(v_key, 13) and status = 'queued';
      end if;
    end if;
  else
    v_wa_reason := 'no_whatsapp_identity';
  end if;

  -- Push is not queued here: the chat_message notice above goes through push_event_allowlist and the shared gate.

  return jsonb_build_object(
    'ok', true,
    'notification_id', v_notif_id,
    'whatsapp', jsonb_build_object('ok', v_wa_ok, 'reason', v_wa_reason, 'outbox_id', v_outbox_id),
    'quiet_hours', v_quiet
  );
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
      when sqlerrm in ('chat_unavailable', 'chat_blocked_by_you', 'chat_sender_paused') then sqlerrm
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

CREATE OR REPLACE FUNCTION public.chat_submit_photo(p_photo_id uuid, p_caption text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  a public.chat_attachments; v_scanner boolean; v_sent jsonb; v_message uuid; v_role text;
  v_caption text := nullif(btrim(coalesce(p_caption, '')), '');
begin
  select * into a from public.chat_attachments where id = p_photo_id for update;
  if a.id is null or auth.uid() is null or a.uploader_user_id is distinct from auth.uid() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if a.status <> 'pending' then
    return jsonb_build_object('ok', true, 'idempotent', true);
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'chat-media' and o.name = a.storage_path) then
    raise exception 'photo_missing_file' using errcode = '22023';
  end if;

  -- A caption is a text and goes at once. The photo is announced when it has been checked.
  perform set_config('askalert.message_kind', 'image', true);
  perform set_config('askalert.media_quiet', case when v_caption is null then 'on' else '' end, true);
  v_sent := public.conversation_send(a.conversation_id, coalesce(v_caption, 'Photo'), 'in_app', null);
  perform set_config('askalert.message_kind', '', true);
  perform set_config('askalert.media_quiet', '', true);
  v_message := nullif(v_sent->>'message_id', '')::uuid;
  if v_message is null then
    raise exception 'photo_not_sent' using errcode = '22023';
  end if;
  select case when m.sender_role in ('buyer', 'vendor') then m.sender_role end into v_role from public.messages m where m.id = v_message;

  v_scanner := public.vendor_scanner_configured();
  update public.chat_attachments
     set thumb_status = coalesce((select case when o.metadata ->> 'mimetype' = 'image/jpeg' and (o.metadata ->> 'size')::bigint between 1 and 153600
                                     then case when v_scanner then 'scanning' else 'not_scanned' end else 'refused' end
                               from storage.objects o where o.bucket_id = 'chat-media' and o.name = a.thumb_path), 'none'),
         mime_type = case split_part(a.storage_path, '.', 2) when 'png' then 'image/png' when 'webp' then 'image/webp' else 'image/jpeg' end,
         message_id = v_message, sender_role = v_role, status = case when v_scanner then 'scanning' else 'not_scanned' end
   where id = a.id;
  if v_scanner then
    -- The scan runner for dispute photos also handles these: it looks the photo up in both tables.
    perform public.enqueue_job(jsonb_build_object('type', 'scan_case_photo', 'photo_id', a.id));
  end if;
  return jsonb_build_object('ok', true, 'message_id', v_message, 'filtered', coalesce((v_sent->>'filtered')::boolean, false),
    'units', coalesce((select ue.units from public.usage_events ue where ue.id = nullif(v_sent -> 'entitlement' ->> 'usage_event_id', '')::uuid), 0));
end;
$function$;

CREATE OR REPLACE FUNCTION public.chat_media_deliver(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a public.chat_attachments; m public.messages; v_role text; v_identity uuid; v_res jsonb; v_what text;
begin
  update public.chat_attachments set status = 'clean', reason = null where id = p_id returning * into a;
  select * into m from public.messages where id = a.message_id;
  v_role := coalesce(a.sender_role, m.sender_role);
  -- A message a moderator is still reading is not announced; the photo shows with it when it is let through.
  if m.id is not null and m.conversation_id is not null and m.status not in ('under_review', 'review_blocked') then
    v_what := case when a.kind = 'image' then 'photo' when not a.has_transcript then 'voice note' end;
    perform set_config('askalert.media_notice', coalesce(v_what, ''), true);
    v_res := public.conversation_notify_relay(m.conversation_id, m.id, v_role, case when v_what is null then m.body else 'Sent a ' || v_what end, false);
    perform set_config('askalert.media_notice', '', true);
    -- The picture itself on WhatsApp: a switch, off, and for senders on a paid plan. WhatsApp shows no WebP.
    if a.kind = 'image' and a.mime_type in ('image/jpeg', 'image/png') and public.feature_on('chat_media_into_whatsapp')
       and coalesce((v_res -> 'whatsapp' ->> 'ok')::boolean, false) and v_res -> 'whatsapp' ->> 'reason' = 'queued'
       and coalesce((public.chat_media_quote(public.chat_side_user(a.conversation_id, v_role), v_role, 'image') ->> 'paid_plan')::boolean, false) then
      select o.identity_id into v_identity from public.whatsapp_outbox o where o.idempotency_key = 'relay:media:' || m.id::text;
      insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
      values (v_identity, 'relay:file:' || a.id::text, jsonb_build_object('channel', 'whatsapp', 'kind', 'image', 'storageBucket', 'chat-media',
        'storagePath', a.storage_path, 'mimeType', a.mime_type, 'safeFilename', 'photo', 'serviceWindowOnly', true), 'queued')
      on conflict (idempotency_key) do nothing;
    end if;
  end if;
  perform public.chat_media_tell_sender(a, 'delivered');
end;
$function$;

CREATE OR REPLACE FUNCTION public.whatsapp_outbox_shape()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_site text := 'https://www.askalert.com';
  v_body text;
  v_lead uuid;
  v_buttons jsonb;
  v_attrs jsonb;
  v_line text;
begin
  if new.idempotency_key like 'relay:%' and new.payload->>'conversationId' is not null then
    v_buttons := jsonb_build_array(jsonb_build_object('id', 'relay:reply:' || (new.payload->>'conversationId'), 'title', 'Reply'));
    -- The vendor's side of the chat: the open lead for this request, if there is one.
    if public.whatsapp_chat_role(new.identity_id, (new.payload->>'conversationId')::uuid) = 'vendor' then
      select vl.id into v_lead
        from public.conversations c
        join public.conversation_participants cp
          on cp.conversation_id = c.id and cp.role = 'vendor' and cp.vendor_profile_id is not null
        join public.vendor_leads vl
          on vl.request_id = c.request_id and vl.vendor_profile_id = cp.vendor_profile_id
       where c.id = (new.payload->>'conversationId')::uuid
         and vl.status in ('pending_send', 'sent', 'viewed', 'questioned', 'quoted')
         and (vl.expires_at is null or vl.expires_at > timezone('utc', now()))
       order by vl.created_at desc
       limit 1;
    end if;
    if v_lead is not null then
      v_buttons := v_buttons || jsonb_build_array(jsonb_build_object('id', 'lead:quote:' || v_lead::text, 'title', 'Send quote'));
      v_body := regexp_replace(new.payload->>'body', '(Reply here or open the app|Open chat): /',
                               E'Tap Reply to answer, Send quote to quote, or open the chat:\n' || v_site || '/');
    else
      v_body := regexp_replace(new.payload->>'body', '(Reply here or open the app|Open chat): /', E'Tap Reply, or open the chat:\n' || v_site || '/');
    end if;
    new.payload := new.payload || jsonb_build_object('kind', 'interactive_buttons', 'body', v_body, 'buttons', v_buttons);
  elsif new.idempotency_key like 'vendor-lead:%' and new.payload ? 'body' then
    new.payload := jsonb_set(new.payload, '{body}', to_jsonb(regexp_replace(new.payload->>'body', '\nRef: lead:[^\n]*', '', 'i')));
    -- Open-window alert only (the closed-window template has no body line to add to).
    if new.payload->>'kind' = 'interactive_buttons' and new.payload->>'leadId' ~* '^[0-9a-f-]{36}$' then
      select r.need_payload->'structured'->'attributes' into v_attrs
        from public.vendor_leads vl
        join public.requests r on r.id = vl.request_id
       where vl.id = (new.payload->>'leadId')::uuid;
      if v_attrs->>'inspection_requested' = 'true' then
        v_line := 'Inspection first requested';
        if coalesce(v_attrs->>'inspection_date', '') ~ '^\d{4}-\d{2}-\d{2}$' then
          v_line := v_line || ', preferred ' || to_char((v_attrs->>'inspection_date')::date, 'Dy, DD Mon YYYY');
          if coalesce(v_attrs->>'inspection_time', '') ~ '^\d{2}:\d{2}$' then
            v_line := v_line || ', ' || (v_attrs->>'inspection_time');
          end if;
        end if;
        if length(new.payload->>'body') + length(v_line) + 1 <= 1000 then
          new.payload := jsonb_set(new.payload, '{body}', to_jsonb((new.payload->>'body') || E'\n' || v_line));
        end if;
      end if;
    end if;
  end if;
  -- The approved template reads "New AskAlert lead {{lead_ref}}": give it a short code, not the internal reference.
  if new.payload->>'leadId' is not null and new.payload->'templateValues' ? 'lead_ref' then
    new.payload := jsonb_set(new.payload, '{templateValues,lead_ref}',
      to_jsonb('L-' || upper(left(replace(new.payload->>'leadId', '-', ''), 6))));
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.chat_media_template(p_identity_id uuid, p_key text, p_kind text, p_name text, p_url text, p_conversation_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not exists (select 1 from public.whatsapp_templates t where t.name = 'askalert_chat_media' and t.language_code = 'en' and t.status = 'approved')
     or not exists (select 1 from public.whatsapp_identities wi where wi.id = p_identity_id and wi.opted_out_at is null
                     and not coalesce(wi.blocked, false) and not coalesce(wi.unreachable, false)) then
    return false;
  end if;
  insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
  values (p_identity_id, 'relay:media-template:' || substr(p_key, 13), jsonb_build_object('channel', 'whatsapp', 'kind', 'template',
    'notificationEvent', 'chat_media', 'templateName', 'askalert_chat_media', 'templateValues',
    jsonb_build_object('name', left(p_name, 60), 'kind', p_kind, 'chat_url', 'https://www.askalert.com' || p_url)), 'queued')
  on conflict (idempotency_key) do nothing;
  return true;
end;
$function$;

CREATE OR REPLACE FUNCTION public.chat_media_tell_sender(a chat_attachments, p_state text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_what text := case a.kind when 'voice' then 'voice note' else 'photo' end; v_body text;
begin
  if a.source <> 'whatsapp' or a.identity_id is null then return; end if;
  v_body := case p_state
    when 'delivered' then 'Your ' || v_what || case when a.kind = 'voice' and not public.conversation_address_unlocked(a.conversation_id)
      then ' was delivered in writing. They can play it after payment.' else ' was delivered.' end
    else 'Your ' || v_what || ' was not accepted: ' || case a.reason
      when 'wrong_type' then 'that kind of file cannot be sent here.'
      when 'too_large' then 'the file is too large.'
      when 'too_long' then 'it is longer than ' || public.usage_setting('voice_note_seconds', 60) || ' seconds.'
      when 'unsafe_file' then 'the file did not pass the safety check.'
      when 'contact_details' then 'it shows contact or payment details.'
      when 'not_clear' then 'it is not clear enough.'
      else 'it does not follow the chat rules.' end end;
  insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
  values (a.identity_id, 'relay:state:' || a.id::text || ':' || p_state,
    jsonb_build_object('channel', 'whatsapp', 'kind', 'text', 'body', v_body, 'serviceWindowOnly', true), 'queued')
  on conflict (idempotency_key) do nothing;
end;
$function$;


drop function if exists public.chat_photo_goes_as_picture(text, text, text, uuid, text);
drop function if exists public.record_chat_photo_copy(uuid, integer);
drop function if exists public.chat_photo_words(text);
delete from public.notification_templates where event_key = 'chat_photo.refused';
alter table public.chat_attachments drop column if exists copy_bytes;
notify pgrst, 'reload schema';
