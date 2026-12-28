-- Photos sent with a request are checked like chat photos before a vendor can open them. A request keeps up to three photos.
-- A voice note becomes the request's words once the buyer says it is right; vendors get the words, never the recording.
-- Down: supabase/rollbacks/20261211000406_request_photos_checked.down.sql

alter table public.message_media
  add column if not exists check_status text check (check_status in ('scanning', 'clean', 'rejected', 'not_scanned', 'review')),
  add column if not exists check_reason text check (check_reason is null or check_reason ~ '^[a-z_]{1,40}$');
create index if not exists message_media_waiting_idx on public.message_media (created_at) where check_status in ('review', 'not_scanned');

-- Attached to a request: only now is it something another person may see, so now it is checked.
create or replace function public.request_photo_queue_check()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_scanner boolean := public.vendor_scanner_configured();
begin
  update public.message_media set check_status = case when v_scanner then 'scanning' else 'not_scanned' end, check_reason = case when not v_scanner then 'not_scanned' end
   where id = new.message_media_id and media_kind = 'image' and status = 'stored' and check_status is null;
  if found and v_scanner then
    perform public.enqueue_job(jsonb_build_object('type', 'scan_case_photo', 'photo_id', new.message_media_id));
  end if;
  return new;
end;
$$;
revoke all on function public.request_photo_queue_check() from public, anon, authenticated;
drop trigger if exists request_media_check on public.request_media;
create trigger request_media_check after insert on public.request_media for each row execute function public.request_photo_queue_check();

create or replace function public.request_photo_tell_buyer(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_identity uuid;
begin
  select t.whatsapp_identity_id into v_identity from public.message_media mm join public.threads t on t.id = mm.thread_id where mm.id = p_id;
  if v_identity is null then return; end if;
  insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
  values (v_identity, 'relay:state:' || p_id::text || ':refused', jsonb_build_object('channel', 'whatsapp', 'kind', 'text', 'serviceWindowOnly', true,
    'body', 'A photo on your request was not accepted, so vendors will not see it. Photos must not show contact or payment details. You can send another.'), 'queued')
  on conflict (idempotency_key) do nothing;
end;
$$;
revoke all on function public.request_photo_tell_buyer(uuid) from public, anon, authenticated;

create or replace function public.record_request_photo_check(p_id uuid, p_status text, p_qr boolean default null, p_text_flagged boolean default null)
returns text language plpgsql security definer set search_path = public as $$
declare v_status text; v_reason text;
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then raise exception 'permission_denied' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('clean', 'rejected', 'not_scanned') then raise exception 'invalid_status' using errcode = '22023'; end if;
  v_reason := case when p_status = 'rejected' then 'unsafe_file' when p_status = 'not_scanned' then 'not_scanned' when p_qr then 'qr' when p_qr is null then 'qr_not_checked'
    when public.feature_on('chat_image_text_check') and p_text_flagged is distinct from false then 'text' end;
  v_status := case when p_status = 'clean' and v_reason is not null then 'review' else p_status end;
  update public.message_media set check_status = v_status, check_reason = v_reason where id = p_id and check_status in ('scanning', 'not_scanned');
  if not found then return 'skipped'; end if;
  if v_status = 'rejected' then perform public.request_photo_tell_buyer(p_id); end if;
  return v_status;
end;
$$;
revoke all on function public.record_request_photo_check(uuid, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.record_request_photo_check(uuid, text, boolean, boolean) to service_role;

-- The buyer who asked, or a vendor who has the lead.
create or replace function public.request_photo_viewer(p_request_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when auth.uid() is null then null
    when public.buyer_owns_request(p_request_id, auth.uid()) then 'buyer'
    when exists (select 1 from public.vendor_leads l join public.vendor_profiles vp on vp.id = l.vendor_profile_id
                  where l.request_id = p_request_id and vp.user_id = auth.uid() and l.status not in ('withdrawn', 'pending_send')) then 'vendor' end;
$$;
revoke all on function public.request_photo_viewer(uuid) from public, anon, authenticated;

create or replace function public.request_photos(p_request_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_as text := public.request_photo_viewer(p_request_id);
begin
  if v_as is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', mm.id, 'status', mm.check_status,
      'path', case when mm.check_status = 'clean' or (v_as = 'buyer' and mm.check_status <> 'rejected') then mm.storage_path end) order by mm.created_at)
    from public.request_media rm join public.message_media mm on mm.id = rm.message_media_id
   where rm.request_id = p_request_id and mm.media_kind = 'image' and mm.status = 'stored' and mm.check_status is not null
     and (v_as = 'buyer' or mm.check_status = 'clean')), '[]'::jsonb);
end;
$$;
revoke all on function public.request_photos(uuid) from public, anon;
grant execute on function public.request_photos(uuid) to authenticated, service_role;

create or replace function public.can_view_request_photo(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (
    select 1 from public.message_media mm
     where mm.storage_path = p_name and mm.media_kind = 'image' and mm.status = 'stored' and mm.check_status is not null
       and (case (select public.request_photo_viewer(rm.request_id) from public.request_media rm where rm.message_media_id = mm.id limit 1)
              when 'buyer' then mm.check_status <> 'rejected' when 'vendor' then mm.check_status = 'clean' else false end
            or (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support'])
                and exists (select 1 from public.staff_media_opens o where o.attachment_id = mm.id and o.staff_id = auth.uid()
                             and o.opened_at > timezone('utc', now()) - interval '15 minutes'))));
$$;
revoke all on function public.can_view_request_photo(text) from public, anon;
grant execute on function public.can_view_request_photo(text) to authenticated, service_role;
drop policy if exists request_photo_read on storage.objects;
create policy request_photo_read on storage.objects for select to authenticated
  using (bucket_id = 'message-media' and public.can_view_request_photo(name));

-- Called by admin_media_decide and admin_open_media_original, which check the caller first; checked again here.
create or replace function public.request_photo_decide(p_id uuid, p_decision text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.message_media;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  select * into m from public.message_media where id = p_id and check_status in ('review', 'not_scanned') and status = 'stored' for update;
  if m.id is null then raise exception 'already_decided' using errcode = '22023'; end if;
  if p_decision = 'rescan' then
    update public.message_media set check_status = 'scanning', check_reason = null where id = m.id;
    perform public.enqueue_job(jsonb_build_object('type', 'scan_case_photo', 'photo_id', m.id));
  elsif p_decision = 'approve' then
    if m.check_status <> 'review' then raise exception 'not_scanned' using errcode = '22023'; end if;
    update public.message_media set check_status = 'clean', check_reason = null where id = m.id;
  elsif p_decision = 'refuse' then
    if p_reason is null or p_reason not in ('contact_details', 'not_clear', 'chat_rules') then raise exception 'reason_required' using errcode = '22023'; end if;
    update public.message_media set check_status = 'rejected', check_reason = p_reason where id = m.id;
    perform public.request_photo_tell_buyer(m.id);
  else
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'request_photo_' || p_decision, 'message_media', m.id, jsonb_strip_nulls(jsonb_build_object('was', m.check_reason, 'reason', p_reason)));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.request_photo_decide(uuid, text, text) from public, anon, authenticated;

create or replace function public.request_photo_open(p_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.message_media;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  select * into m from public.message_media where id = p_id and check_status in ('review', 'not_scanned') and status = 'stored';
  if m.id is null then raise exception 'not_found' using errcode = '22023'; end if;
  insert into public.staff_media_opens (attachment_id, staff_id) values (m.id, auth.uid());
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'request_photo_original_opened', 'message_media', m.id, jsonb_build_object('reason', p_reason));
  return jsonb_build_object('ok', true, 'path', m.storage_path, 'bucket', m.storage_bucket);
end;
$$;
revoke all on function public.request_photo_open(uuid, text) from public, anon, authenticated;

create or replace function public.admin_media_queue()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(q.item order by q.at) from (
    select a.created_at as at, jsonb_build_object('id', a.id, 'kind', a.kind, 'status', a.status, 'reason', a.reason, 'from', a.sender_role, 'place', 'chat',
        'source', a.source, 'seconds', a.duration_seconds, 'at', a.created_at, 'thumb', case when public.chat_thumb_visible(a) then a.thumb_path end) as item
      from public.chat_attachments a where a.status in ('review', 'not_scanned') and a.message_id is not null and a.removed_at is null
    union all
    select mm.created_at, jsonb_build_object('id', mm.id, 'kind', 'image', 'status', mm.check_status, 'reason', mm.check_reason, 'from', 'buyer', 'place', 'request',
        'source', 'whatsapp', 'seconds', null, 'at', mm.created_at, 'thumb', null)
      from public.message_media mm where mm.check_status in ('review', 'not_scanned') and mm.status = 'stored'
    order by 1 limit 100) q), '[]'::jsonb);
end;
$$;

do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.admin_media_decide(uuid, text, text, text)', $x$  if a.id is null then raise exception 'already_decided' using errcode = '22023'; end if;
$x$,
      $x$  if a.id is null then return public.request_photo_decide(p_id, p_decision, p_reason); end if;
$x$),
    ('public.admin_open_media_original(uuid, text)', $x$  if a.id is null then raise exception 'not_found' using errcode = '22023'; end if;
$x$,
      $x$  if a.id is null then return public.request_photo_open(p_id, v_reason); end if;
$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(c.was in v_def) = 0 or position(c.becomes in v_def) > 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.was, c.becomes);
  end loop;
end $do$;

notify pgrst, 'reload schema';
