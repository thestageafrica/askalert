-- Phase 14, prompt 167: chat photo switches per side, deleting your own photo, and 30-day clearing.
-- Attaching photos is already live, so its switches start on. Clearing old photos starts off.
-- Down: supabase/rollbacks/20261211000353_chat_photo_controls.down.sql

alter table public.chat_attachments add column if not exists removed_at timestamptz;
alter table public.chat_attachments add column if not exists purged_at timestamptz;

insert into public.feature_switches (key, enabled) values ('chat_photo_retention', false) on conflict (key) do nothing;

-- A claim that is still open keeps the photos of its request or booking.
create or replace function public.chat_photo_claim_open(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.conversations c
      join public.claims k on k.status in ('open', 'under_review')
       and (k.request_id = c.request_id or (c.booking_id is not null and k.booking_id = c.booking_id))
     where c.id = p_conversation_id);
$$;
revoke all on function public.chat_photo_claim_open(uuid) from public, anon, authenticated;

alter function public.chat_start_photo(uuid, text) rename to chat_start_photo_pre353;
revoke all on function public.chat_start_photo_pre353(uuid, text) from public, anon, authenticated;
create function public.chat_start_photo(p_conversation_id uuid, p_content_type text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_side text;
begin
  -- The participant check is the inner function's; a stranger is refused there before learning anything.
  if auth.uid() is not null and public.conversation_user_is_participant(p_conversation_id) then
    select case when exists (select 1 from public.requests r where r.id = c.request_id and r.buyer_user_id = auth.uid())
                then 'buyer' else 'vendor' end into v_side
      from public.conversations c where c.id = p_conversation_id;
    if not public.feature_on('chat_photos_' || coalesce(v_side, 'buyer')) then
      raise exception 'photos_off' using errcode = '42501';
    end if;
  end if;
  return public.chat_start_photo_pre353(p_conversation_id, p_content_type);
end;
$$;
revoke all on function public.chat_start_photo(uuid, text) from public, anon;
grant execute on function public.chat_start_photo(uuid, text) to authenticated, service_role;

alter function public.chat_attachment_visible(public.chat_attachments) rename to chat_attachment_visible_pre353;
create function public.chat_attachment_visible(a public.chat_attachments)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case when a.removed_at is not null then false else public.chat_attachment_visible_pre353(a) end;
$$;
revoke all on function public.chat_attachment_visible_pre353(public.chat_attachments) from public, anon, authenticated;
revoke all on function public.chat_attachment_visible(public.chat_attachments) from public, anon;
grant execute on function public.chat_attachment_visible(public.chat_attachments) to authenticated, service_role;

create or replace function public.chat_delete_photo(p_photo_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.chat_attachments;
begin
  if auth.uid() is null then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into a from public.chat_attachments where id = p_photo_id and uploader_user_id = auth.uid() for update;
  if a.id is null then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if public.chat_photo_claim_open(a.conversation_id) then
    raise exception 'photo_claim_open' using errcode = '22023';
  end if;
  update public.chat_attachments set removed_at = coalesce(removed_at, timezone('utc', now())) where id = a.id;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.chat_delete_photo(uuid) from public, anon;
grant execute on function public.chat_delete_photo(uuid) to authenticated, service_role;

-- Files to take out of storage: ones their sender deleted, and with clearing on, ones over 30 days old.
create or replace function public.service_chat_photos_to_purge(p_limit integer default 40)
returns table (id uuid, storage_path text)
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if public.feature_on('chat_photo_retention') then
    update public.chat_attachments a set removed_at = timezone('utc', now())
     where a.removed_at is null and a.created_at < timezone('utc', now()) - interval '30 days'
       and not public.chat_photo_claim_open(a.conversation_id);
  end if;
  return query
    select a.id, a.storage_path from public.chat_attachments a
     where a.removed_at is not null and a.purged_at is null
       and not public.chat_photo_claim_open(a.conversation_id)
     order by a.removed_at limit least(greatest(coalesce(p_limit, 40), 1), 200);
end;
$$;
revoke all on function public.service_chat_photos_to_purge(integer) from public, anon, authenticated;
grant execute on function public.service_chat_photos_to_purge(integer) to service_role;

create or replace function public.service_mark_chat_photos_purged(p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  update public.chat_attachments set purged_at = timezone('utc', now())
   where id = any(p_ids) and removed_at is not null;
end;
$$;
revoke all on function public.service_mark_chat_photos_purged(uuid[]) from public, anon, authenticated;
grant execute on function public.service_mark_chat_photos_purged(uuid[]) to service_role;

notify pgrst, 'reload schema';
