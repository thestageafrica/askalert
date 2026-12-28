-- A photo or voice note sent on WhatsApp goes to the chat it answers. The processor asks first which chat, and whether this
-- person may send it; only then is the file downloaded. Down: supabase/rollbacks/20261211000405_chat_media_whatsapp.down.sql

create or replace function public.whatsapp_media_check(p_identity_id uuid, p_kind text, p_ref text, p_context_wamid text default null, p_conversation_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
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
$$;
revoke all on function public.whatsapp_media_check(uuid, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_media_check(uuid, text, text, text, uuid) to service_role;

-- The file is in the private bucket: write the message, charge the sender, and queue the checks. One transaction, so a sender
-- who cannot pay leaves nothing behind.
create or replace function public.whatsapp_media_store(p_identity_id uuid, p_conversation_id uuid, p_kind text, p_ref text, p_id uuid, p_path text,
  p_mime text, p_caption text default null, p_seconds integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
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
$$;
revoke all on function public.whatsapp_media_store(uuid, uuid, text, text, uuid, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.whatsapp_media_store(uuid, uuid, text, text, uuid, text, text, text, integer) to service_role;

alter table public.whatsapp_pending_actions drop constraint if exists whatsapp_pending_actions_kind_check;
alter table public.whatsapp_pending_actions add constraint whatsapp_pending_actions_kind_check
  check (kind in ('vendor_ask_prompt', 'vendor_lead_pick', 'buyer_ask_prompt', 'assist_edit_prompt', 'booking_input', 'bank_input', 'relay_reply', 'vendor_quote_input', 'relay_chat_pick', 'voice_heard'));

-- Used only outside the 24-hour window, once Meta has approved it. The text is in docs/META_TEMPLATES.md.
insert into public.whatsapp_templates (name, language_code, category, body, variable_names, buttons, example_values, audience, notification_event, plan_requirement, status)
values ('askalert_chat_media', 'en', 'UTILITY', '{{name}} sent you a {{kind}} in your AskAlert chat. Open it here: {{chat_url}}',
  array['name', 'kind', 'chat_url'], '[]'::jsonb,
  '{"name":"Ada","kind":"photo","chat_url":"https://www.askalert.com/app/chat/open/?id=3f1c2a4e-0000-4000-8000-000000000000"}'::jsonb, 'both', 'chat_media', null, 'draft')
on conflict (name, language_code) do nothing;

do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.whatsapp_relay_inbound(uuid,text,text,uuid)', $x$  -- A reply typed on WhatsApp is inside$x$,
      $x$  if coalesce(current_setting('askalert.route_only', true), '') = 'on' then
    return jsonb_build_object('status', 'target', 'role', v_role, 'is_vendor', v_is_vendor, 'conversation_id', v_conv);
  end if;
  -- A reply typed on WhatsApp is inside$x$),
    ('public.whatsapp_pending_set(uuid,text,jsonb,integer)', $x$'vendor_quote_input', 'relay_chat_pick') then$x$,
      $x$'vendor_quote_input', 'relay_chat_pick', 'voice_heard') then$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(c.was in v_def) = 0 or position(c.becomes in v_def) > 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.was, c.becomes);
  end loop;
end $do$;

notify pgrst, 'reload schema';
