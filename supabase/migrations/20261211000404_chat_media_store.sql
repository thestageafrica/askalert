-- One copy of every chat photo and voice note, from the app or from WhatsApp, with an honest state for its sender.
-- A file is stored, checked, and only then announced to the other side. Before payment a photo with a QR code, or one whose
-- QR check could not run, waits for staff. Down: supabase/rollbacks/20261211000404_chat_media_store.down.sql

alter table public.chat_attachments
  alter column uploader_user_id drop not null,
  add column if not exists kind text not null default 'image' check (kind in ('image', 'voice')),
  add column if not exists source text not null default 'in_app' check (source in ('in_app', 'whatsapp')),
  -- Whose message it is, when the sender has no account yet.
  add column if not exists sender_role text check (sender_role in ('buyer', 'vendor')),
  add column if not exists identity_id uuid references public.whatsapp_identities (id) on delete set null,
  -- The WhatsApp message it came in: the same message never makes two.
  add column if not exists source_ref text unique,
  add column if not exists mime_type text,
  add column if not exists duration_seconds integer check (duration_seconds is null or duration_seconds between 0 and 3600),
  -- A code, never text from the file.
  add column if not exists reason text check (reason is null or reason ~ '^[a-z_]{1,40}$'),
  add column if not exists has_qr boolean,
  add column if not exists has_transcript boolean not null default false,
  add column if not exists reviewed_by uuid,
  add column if not exists reviewed_at timestamptz;
alter table public.chat_attachments drop constraint if exists chat_attachments_status_check;
alter table public.chat_attachments add constraint chat_attachments_status_check
  check (status in ('pending', 'scanning', 'clean', 'rejected', 'not_scanned', 'review'));
create index if not exists chat_attachments_waiting_idx on public.chat_attachments (created_at) where status in ('review', 'not_scanned');
update storage.buckets set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/amr'] where id = 'chat-media';

-- A staff member opened a full file, and why. The reason itself is in the audit log.
create table if not exists public.staff_media_opens (
  id bigint generated always as identity primary key,
  -- A chat photo or voice note, or a photo sent with a request.
  attachment_id uuid not null,
  staff_id uuid not null,
  opened_at timestamptz not null default timezone('utc', now())
);
create index if not exists staff_media_opens_idx on public.staff_media_opens (attachment_id, staff_id, opened_at desc);
alter table public.staff_media_opens enable row level security;
revoke all on public.staff_media_opens from anon, authenticated;
grant select, insert, delete on public.staff_media_opens to service_role;
drop policy if exists staff_media_opens_service on public.staff_media_opens;
create policy staff_media_opens_service on public.staff_media_opens to service_role using (true) with check (true);

-- The account behind one side of a chat. Null for a buyer who has only a WhatsApp number.
create or replace function public.chat_side_user(p_conversation_id uuid, p_role text)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(cp.user_id, vp.user_id) from public.conversation_participants cp
    left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
   where cp.conversation_id = p_conversation_id and cp.role = p_role limit 1;
$$;
revoke all on function public.chat_side_user(uuid, text) from public, anon, authenticated;

create or replace function public.chat_photos_today(p_user_id uuid, p_identity_id uuid)
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::integer from public.chat_attachments a
   where a.kind = 'image' and (a.uploader_user_id = p_user_id or a.identity_id = p_identity_id)
     and a.created_at > timezone('utc', now()) - interval '24 hours';
$$;
revoke all on function public.chat_photos_today(uuid, uuid) from public, anon, authenticated;

create or replace function public.chat_media_mine(a public.chat_attachments)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (coalesce(a.uploader_user_id = auth.uid(), false)
    or (a.sender_role is not null and coalesce(public.chat_side_user(a.conversation_id, a.sender_role) = auth.uid(), false)));
$$;
revoke all on function public.chat_media_mine(public.chat_attachments) from public, anon;
grant execute on function public.chat_media_mine(public.chat_attachments) to authenticated, service_role;

create or replace function public.chat_attachment_visible_pre353(a public.chat_attachments)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when a.status in ('rejected', 'pending') then false
    when public.chat_media_mine(a) then true
    when a.status = 'clean' and public.conversation_user_has_seat(a.conversation_id)
      then a.kind = 'image' or public.conversation_address_unlocked(a.conversation_id)
    -- Staff see the small copy. The full file opens for 15 minutes after a reason is given.
    else public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support'])
      and exists (select 1 from public.staff_media_opens o where o.attachment_id = a.id and o.staff_id = auth.uid()
                   and o.opened_at > timezone('utc', now()) - interval '15 minutes')
  end;
$$;

create or replace function public.chat_thumb_visible(a public.chat_attachments)
returns boolean language sql stable security definer set search_path = public as $$
  select a.thumb_path is not null and a.removed_at is null and (
    (public.chat_attachment_visible(a) and (a.thumb_status = 'clean' or (a.thumb_status in ('scanning', 'not_scanned') and public.chat_media_mine(a))))
    or (a.thumb_status in ('clean', 'not_scanned') and a.status not in ('pending', 'rejected')
      and public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support'])
      and (a.status in ('review', 'not_scanned') or public.staff_recently_opened_chat(a.conversation_id))));
$$;

-- For the chat screens. The reason goes to the sender and to staff only.
create or replace function public.chat_message_photos(p_message_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id,
           'kind', a.kind,
           'status', a.status,
           'path', case when public.chat_attachment_visible(a) then a.storage_path else null end,
           'thumb', case when public.chat_thumb_visible(a) then a.thumb_path else null end,
           'seconds', a.duration_seconds,
           'mime', case when a.kind = 'voice' then a.mime_type end,
           'reason', case when public.chat_media_mine(a) or public.is_admin() then a.reason end
         ) order by a.created_at), '[]'::jsonb)
    from public.chat_attachments a
   where a.message_id = p_message_id and a.status <> 'pending';
$$;

-- Outside the 24-hour window only an approved template may go. Until Meta approves it, the app notice is all there is.
create or replace function public.chat_media_template(p_identity_id uuid, p_key text, p_kind text, p_name text, p_url text, p_conversation_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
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
$$;
revoke all on function public.chat_media_template(uuid, text, text, text, text, uuid) from public, anon, authenticated;

-- One line to a sender who used WhatsApp. The app sender sees the same state in the chat.
create or replace function public.chat_media_tell_sender(a public.chat_attachments, p_state text)
returns void language plpgsql security definer set search_path = public as $$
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
$$;
revoke all on function public.chat_media_tell_sender(public.chat_attachments, text) from public, anon, authenticated;

-- Every check has passed: the other side may see it, and hears about it once.
create or replace function public.chat_media_deliver(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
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
$$;
revoke all on function public.chat_media_deliver(uuid) from public, anon, authenticated;

create or replace function public.chat_media_refuse(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare a public.chat_attachments;
begin
  update public.chat_attachments set status = 'rejected', reason = p_reason where id = p_id returning * into a;
  perform public.chat_media_tell_sender(a, 'refused');
end;
$$;
revoke all on function public.chat_media_refuse(uuid, text) from public, anon, authenticated;

-- The transcript is a chat message like any other: contact details, street addresses and split numbers are masked.
create or replace function public.chat_media_set_transcript(a public.chat_attachments, p_text text)
returns void language plpgsql security definer set search_path = public as $$
declare v_open boolean := public.conversation_address_unlocked(a.conversation_id); v_body text := left(btrim(p_text), 3500); v_masked jsonb;
begin
  if not v_open then v_body := public.mask_street_address(v_body); end if;
  v_body := public.mask_split_number(a.conversation_id, a.sender_role, v_body);
  perform set_config('askalert.phone_open', case when v_open then 'on' else '' end, true);
  v_masked := public.conversation_hub_mask_body(v_body);
  perform set_config('askalert.phone_open', '', true);
  update public.messages set body = 'Voice note, transcript: ' || (v_masked ->> 'body'),
         filtered = filtered or (v_masked ->> 'body') is distinct from btrim(left(btrim(p_text), 3500)) where id = a.message_id;
  update public.chat_attachments set has_transcript = true where id = a.id;
end;
$$;
revoke all on function public.chat_media_set_transcript(public.chat_attachments, text) from public, anon, authenticated;

-- What the job runner found. It says what it saw; the rules for who may see it are here.
create or replace function public.record_chat_media_check(p_id uuid, p_status text, p_reason text default null, p_qr boolean default null,
  p_text_flagged boolean default null, p_transcript text default null, p_seconds integer default null)
returns text language plpgsql security definer set search_path = public as $$
declare a public.chat_attachments; v_paid boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('clean', 'rejected', 'not_scanned') then raise exception 'invalid_status' using errcode = '22023'; end if;
  select * into a from public.chat_attachments where id = p_id and status in ('scanning', 'not_scanned') for update;
  if a.id is null then return 'skipped'; end if;
  update public.chat_attachments set has_qr = coalesce(p_qr, has_qr), duration_seconds = coalesce(p_seconds, duration_seconds) where id = a.id;
  if p_status = 'rejected' then
    perform public.chat_media_refuse(a.id, coalesce(p_reason, 'unsafe_file'));
    return 'rejected';
  end if;
  if p_status = 'not_scanned' then
    update public.chat_attachments set status = 'not_scanned', reason = 'not_scanned' where id = a.id;
    return 'not_scanned';
  end if;
  v_paid := public.conversation_address_unlocked(a.conversation_id);
  if a.kind = 'voice' then
    if nullif(btrim(coalesce(p_transcript, '')), '') is not null then
      perform public.chat_media_set_transcript(a, p_transcript);
      if not v_paid and (public.moderation_rule_hits(p_transcript) -> 'flags') ?| array['scam', 'prompt_injection'] then
        update public.chat_attachments set status = 'review', reason = 'rules' where id = a.id;
        return 'review';
      end if;
    elsif not v_paid then
      update public.chat_attachments set status = 'review', reason = 'no_transcript' where id = a.id;
      return 'review';
    end if;
  elsif not v_paid and (p_qr is distinct from false or (public.feature_on('chat_image_text_check') and p_text_flagged is distinct from false)) then
    update public.chat_attachments set status = 'review',
      reason = case when p_qr then 'qr' when p_qr is null then 'qr_not_checked' else 'text' end where id = a.id;
    return 'review';
  end if;
  perform public.chat_media_deliver(a.id);
  return 'clean';
end;
$$;
revoke all on function public.record_chat_media_check(uuid, text, text, boolean, boolean, text, integer) from public, anon, authenticated;
grant execute on function public.record_chat_media_check(uuid, text, text, boolean, boolean, text, integer) to service_role;

-- For a job runner from before this change: it checks no QR code, exactly as it did.
create or replace function public.record_chat_photo_scan(p_photo_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_status is null or p_status not in ('clean', 'rejected', 'not_scanned') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  perform public.record_chat_media_check(p_photo_id, p_status, null, false, false);
end;
$$;

create or replace function public.chat_submit_photo(p_photo_id uuid, p_caption text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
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
$$;

-- Admin, Media being checked.
create or replace function public.admin_media_queue()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'status', a.status, 'reason', a.reason, 'from', a.sender_role,
      'source', a.source, 'seconds', a.duration_seconds, 'at', a.created_at, 'thumb', case when public.chat_thumb_visible(a) then a.thumb_path end) order by a.created_at)
    from (select x.* from public.chat_attachments x where x.status in ('review', 'not_scanned') and x.message_id is not null and x.removed_at is null order by x.created_at limit 100) a), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_media_queue() from public, anon;
grant execute on function public.admin_media_queue() to authenticated, service_role;

create or replace function public.admin_media_decide(p_id uuid, p_decision text, p_reason text default null, p_transcript text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.chat_attachments;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into a from public.chat_attachments where id = p_id and status in ('review', 'not_scanned') for update;
  if a.id is null then raise exception 'already_decided' using errcode = '22023'; end if;
  if p_decision = 'rescan' then
    update public.chat_attachments set status = 'scanning', thumb_status = case when thumb_status = 'not_scanned' then 'scanning' else thumb_status end where id = a.id;
    perform public.enqueue_job(jsonb_build_object('type', 'scan_case_photo', 'photo_id', a.id));
  elsif p_decision = 'approve' then
    -- Nothing the virus scanner has not passed goes out, whoever approves it.
    if a.status <> 'review' then raise exception 'not_scanned' using errcode = '22023'; end if;
    if a.kind = 'voice' and nullif(btrim(coalesce(p_transcript, '')), '') is not null then
      perform public.chat_media_set_transcript(a, p_transcript);
    elsif a.kind = 'voice' and not a.has_transcript and not public.conversation_address_unlocked(a.conversation_id) then
      raise exception 'transcript_required' using errcode = '22023';
    end if;
    perform public.chat_media_deliver(a.id);
  elsif p_decision = 'refuse' then
    if p_reason is null or p_reason not in ('contact_details', 'not_clear', 'chat_rules') then raise exception 'reason_required' using errcode = '22023'; end if;
    perform public.chat_media_refuse(a.id, p_reason);
  else
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  update public.chat_attachments set reviewed_by = auth.uid(), reviewed_at = timezone('utc', now()) where id = a.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'chat_media_' || p_decision, 'chat_attachments', a.id, jsonb_strip_nulls(jsonb_build_object('kind', a.kind, 'was', a.reason, 'reason', p_reason)));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_media_decide(uuid, text, text, text) from public, anon;
grant execute on function public.admin_media_decide(uuid, text, text, text) to authenticated, service_role;

-- The full photo, or the recording. Recorded with a reason; the file opens for 15 minutes.
create or replace function public.admin_open_media_original(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_reason text := left(btrim(coalesce(p_reason, '')), 300); a public.chat_attachments;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if length(v_reason) < 10 then raise exception 'reason_required' using errcode = '22023'; end if;
  select * into a from public.chat_attachments where id = p_id and removed_at is null and status not in ('pending', 'rejected');
  if a.id is null then raise exception 'not_found' using errcode = '22023'; end if;
  if a.status not in ('review', 'not_scanned') and not public.staff_recently_opened_chat(a.conversation_id) then
    raise exception 'open_chat_first' using errcode = '42501';
  end if;
  insert into public.staff_media_opens (attachment_id, staff_id) values (a.id, auth.uid());
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'chat_media_original_opened', 'chat_attachments', a.id, jsonb_build_object('kind', a.kind, 'reason', v_reason));
  return jsonb_build_object('ok', true, 'path', a.storage_path);
end;
$$;
revoke all on function public.admin_open_media_original(uuid, text) from public, anon;
grant execute on function public.admin_open_media_original(uuid, text) to authenticated, service_role;

do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)', $x$  v_hour integer;
begin$x$,
      $x$  v_hour integer;
  -- 'photo' or 'voice note' while chat_media_deliver announces one; empty for a text.
  v_media text := nullif(current_setting('askalert.media_notice', true), '');
  v_key text := 'relay:' || case when nullif(current_setting('askalert.media_notice', true), '') is null then '' else 'media:' end || p_message_id::text;
begin$x$),
    ('public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)', $x$if v_recipient_user is not null and not v_window_only then$x$,
      $x$if v_recipient_user is not null and not v_window_only and v_media is null then$x$),
    ('public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)', $x$              case
                when p_sender_role = 'vendor' then
$x$,
      $x$              case
                when v_media is not null then
                  v_peer_label || ' sent a ' || v_media || '. Open the chat to ' || case v_media when 'photo' then 'view' else 'hear' end
                  || ' it.' || E'\n\nOpen chat: ' || v_url
                when p_sender_role = 'vendor' then
$x$),
    ('public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)', $x$          'relay:' || p_message_id::text,
$x$,
      $x$          v_key,
$x$),
    ('public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)', $x$o.idempotency_key = 'relay:' || p_message_id::text);$x$,
      $x$o.idempotency_key = v_key);$x$),
    ('public.conversation_notify_relay_pre41(uuid,uuid,text,text,boolean)', $x$      v_wa_reason := 'window_closed_or_unavailable';
$x$,
      $x$      v_wa_reason := 'window_closed_or_unavailable';
      if v_media is not null and public.chat_media_template(v_wa_identity, v_key, v_media, v_peer_label, v_url, p_conversation_id) then
        v_wa_ok := true;
        v_wa_reason := 'template';
      end if;
$x$),
    ('public.conversation_notify_relay(uuid,uuid,text,text,boolean)', $x$begin
  if v_block is not null then$x$,
      $x$begin
  if coalesce(current_setting('askalert.media_quiet', true), '') = 'on' then
    return jsonb_build_object('ok', true, 'skipped', 'media');
  end if;
  if v_block is not null then$x$),
    ('public.chat_start_photo_pre353(uuid,text)', $x$    raise exception 'photo_rate_limited' using errcode = 'P0001';
  end if;
$x$,
      $x$    raise exception 'photo_rate_limited' using errcode = 'P0001';
  end if;
  if public.chat_photos_today(v_uid, null) >= public.usage_setting('chat_photos_per_day', 30) then
    raise exception 'photo_day_limit' using errcode = 'P0001';
  end if;
$x$),
    ('public.service_chat_photos_to_purge(integer)', $x$  end if;
  return query$x$,
      $x$  end if;
  update public.chat_attachments a set removed_at = timezone('utc', now())
   where a.kind = 'voice' and a.removed_at is null and a.created_at < timezone('utc', now()) - make_interval(days => public.usage_setting('message_media_days', 30))
     and not public.chat_photo_claim_open(a.conversation_id);
  return query$x$),
    ('public.service_chat_photos_to_purge(integer)', $x$where a.removed_at is null and a.created_at <$x$,
      $x$where a.kind = 'image' and a.removed_at is null and a.created_at <$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(c.was in v_def) = 0 or position(c.becomes in v_def) > 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.was, c.becomes);
  end loop;
end $do$;

notify pgrst, 'reload schema';
