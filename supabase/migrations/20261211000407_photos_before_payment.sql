-- Photos before payment: a super admin chooses whether staff look at every photo, or only at flagged ones and a random
-- sample. It starts at every photo. The scanner service now draws each photo again, makes the small copy and looks for a QR
-- code; when it cannot, the photo waits for staff, after payment too.
-- Down: supabase/rollbacks/20261211000407_photos_before_payment.down.sql

alter table public.price_settings drop constraint price_settings_unit_check;
alter table public.price_settings add constraint price_settings_unit_check
  check (unit in ('naira', 'count', 'percent', 'mb', 'kb', 'seconds', 'minutes', 'hours', 'days', 'choice'));
insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  -- 1: every photo goes to staff. 2: only flagged photos and the random sample.
  ('photos_before_payment', 1, 1, 2, 'media', 'choice', 'Photos before payment'),
  ('photo_sample_percent', 20, 0, 100, 'media', 'percent', 'Photos before payment: random sample that staff also check')
on conflict (key) do nothing;

-- Why a photo that passed the virus check waits for staff, or null when it may go on. No answer about a QR code always waits.
create function public.photo_review_reason(p_qr boolean, p_text_flagged boolean, p_paid boolean)
returns text language sql volatile security definer set search_path = public as $$
  select case
    when p_qr is null then 'qr_not_checked'
    when p_paid then null
    when p_qr then 'qr'
    when public.feature_on('chat_image_text_check') and p_text_flagged is distinct from false then 'text'
    when public.usage_setting('photos_before_payment', 1) <> 2 then 'every_photo'
    when random() * 100 < public.usage_setting('photo_sample_percent', 20) then 'sample' end;
$$;
revoke all on function public.photo_review_reason(boolean, boolean, boolean) from public, anon, authenticated;

create or replace function public.record_chat_media_check(p_id uuid, p_status text, p_reason text default null, p_qr boolean default null,
  p_text_flagged boolean default null, p_transcript text default null, p_seconds integer default null)
returns text language plpgsql security definer set search_path = public as $$
declare a public.chat_attachments; v_paid boolean; v_reason text;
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
  else
    v_reason := public.photo_review_reason(p_qr, p_text_flagged, v_paid);
    if v_reason is not null then
      update public.chat_attachments set status = 'review', reason = v_reason where id = a.id;
      return 'review';
    end if;
  end if;
  perform public.chat_media_deliver(a.id);
  return 'clean';
end;
$$;

create or replace function public.record_request_photo_check(p_id uuid, p_status text, p_qr boolean default null, p_text_flagged boolean default null)
returns text language plpgsql security definer set search_path = public as $$
declare v_status text; v_reason text;
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then raise exception 'permission_denied' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('clean', 'rejected', 'not_scanned') then raise exception 'invalid_status' using errcode = '22023'; end if;
  v_reason := case when p_status = 'rejected' then 'unsafe_file' when p_status = 'not_scanned' then 'not_scanned' else public.photo_review_reason(p_qr, p_text_flagged, false) end;
  v_status := case when p_status = 'clean' and v_reason is not null then 'review' else p_status end;
  update public.message_media set check_status = v_status, check_reason = v_reason where id = p_id and check_status in ('scanning', 'not_scanned');
  if not found then return 'skipped'; end if;
  if v_status = 'rejected' then perform public.request_photo_tell_buyer(p_id); end if;
  return v_status;
end;
$$;

-- The small copy made by the scanner service. The path must be the photo's own, so a job can never point it elsewhere.
create function public.record_photo_thumb(p_id uuid, p_path text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then raise exception 'permission_denied' using errcode = '42501'; end if;
  update public.chat_attachments set thumb_path = p_path, thumb_status = 'clean'
   where id = p_id and removed_at is null and p_path = regexp_replace(storage_path, '\.[a-z0-9]+$', '_small.jpg', 'i');
  if found then return true; end if;
  update public.message_media set thumbnail_path = p_path
   where id = p_id and status = 'stored' and p_path = regexp_replace(storage_path, '\.[a-z0-9]+$', '_small.jpg', 'i');
  return found;
end;
$$;
revoke all on function public.record_photo_thumb(uuid, text) from public, anon, authenticated;
grant execute on function public.record_photo_thumb(uuid, text) to service_role;

-- Staff see the small copy of a request photo that is waiting. The full one still needs a reason.
create or replace function public.can_view_request_photo(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (
    select 1 from public.message_media mm
     where mm.media_kind = 'image' and mm.thumbnail_path = p_name and mm.status = 'stored' and mm.check_status in ('review', 'not_scanned')
       and public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support'])
    union all
    select 1 from public.message_media mm
     where mm.storage_path = p_name and mm.media_kind = 'image' and mm.status = 'stored' and mm.check_status is not null
       and (case (select public.request_photo_viewer(rm.request_id) from public.request_media rm where rm.message_media_id = mm.id limit 1)
              when 'buyer' then mm.check_status <> 'rejected' when 'vendor' then mm.check_status = 'clean' else false end
            or (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support'])
                and exists (select 1 from public.staff_media_opens o where o.attachment_id = mm.id and o.staff_id = auth.uid()
                             and o.opened_at > timezone('utc', now()) - interval '15 minutes'))));
$$;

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
        'source', 'whatsapp', 'seconds', null, 'at', mm.created_at, 'thumb', mm.thumbnail_path)
      from public.message_media mm where mm.check_status in ('review', 'not_scanned') and mm.status = 'stored'
    order by 1 limit 100) q), '[]'::jsonb);
end;
$$;

-- Used only inside the database.
revoke all on function public.chat_media_mine(public.chat_attachments) from public, anon, authenticated;

notify pgrst, 'reload schema';
