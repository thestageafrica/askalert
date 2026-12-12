-- =============================================================================
-- Phase 3: the booking page and the lead page point at each other and at the lead's chat channel.
--  * booking_links:        the request, the lead (vendor only) and the chat channel if one exists.
--  * booking_open_chat:    the buyer or the vendor of a booking opens the lead's chat channel. The same
--                          channel is reused every time; none is created if one exists.
--  * vendor_lead_booking:  what the lead page shows about its booking, or nothing.
--  * vendor_lead_open_chat: the vendor opens the same channel from the lead page.
-- The channel is the buyer-and-vendor channel of the request (kind buyer_vendor), not the AskAlert
-- assistant. conversation_ensure_buyer_vendor already returns the existing one for a request and vendor.
-- Down: supabase/rollbacks/20261211000021_booking_lead_chat_links.down.sql
-- =============================================================================

create or replace function public.booking_links(p_booking_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  b       public.bookings;
  v_req   uuid;
  v_vendor boolean;
  v_lead  uuid;
  v_conv  uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into b from public.bookings where id = p_booking_id;
  if not found
     or (b.buyer_user_id is distinct from v_uid and b.vendor_user_id is distinct from v_uid and not public.is_admin()) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select m.request_id into v_req from public.missions m where m.id = b.mission_id;
  v_vendor := b.vendor_user_id is not distinct from v_uid or public.is_admin();
  if v_vendor then
    select vl.id into v_lead from public.vendor_leads vl
     where vl.request_id = v_req and vl.vendor_profile_id = b.vendor_profile_id
     order by vl.created_at desc limit 1;
  end if;
  select c.id into v_conv
    from public.conversations c
   where c.request_id = v_req and c.kind = 'buyer_vendor'
     and exists (select 1 from public.conversation_participants cp
                  where cp.conversation_id = c.id and cp.vendor_profile_id = b.vendor_profile_id and cp.role = 'vendor')
   limit 1;
  return jsonb_build_object('request_id', v_req, 'lead_id', v_lead, 'conversation_id', v_conv);
end;
$$;
revoke all on function public.booking_links(uuid) from public, anon;
grant execute on function public.booking_links(uuid) to authenticated;

create or replace function public.booking_open_chat(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  b     public.bookings;
  v_req uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into b from public.bookings where id = p_booking_id;
  if not found or (b.buyer_user_id is distinct from v_uid and b.vendor_user_id is distinct from v_uid) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select m.request_id into v_req from public.missions m where m.id = b.mission_id;
  return public.conversation_ensure_buyer_vendor(v_req, b.vendor_profile_id);
end;
$$;
revoke all on function public.booking_open_chat(uuid) from public, anon;
grant execute on function public.booking_open_chat(uuid) to authenticated;

create or replace function public.vendor_lead_booking(p_lead_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  l     public.vendor_leads;
  b     public.bookings;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select vl.* into l from public.vendor_leads vl
    join public.vendor_profiles vp on vp.id = vl.vendor_profile_id
   where vl.id = p_lead_id and vp.user_id = v_uid;
  if not found then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select bk.* into b from public.bookings bk
    join public.missions m on m.id = bk.mission_id
   where m.request_id = l.request_id and bk.vendor_profile_id = l.vendor_profile_id
   order by bk.created_at desc limit 1;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'booking_id', b.id, 'request_id', l.request_id, 'current_stage', b.current_stage,
    'visit_at', b.visit_scheduled_at, 'amount_minor', coalesce(b.total_minor, 0),
    'next_action_key', public.booking_next_action_key(b.id));
end;
$$;
revoke all on function public.vendor_lead_booking(uuid) from public, anon;
grant execute on function public.vendor_lead_booking(uuid) to authenticated;

create or replace function public.vendor_lead_open_chat(p_lead_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  l     public.vendor_leads;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select vl.* into l from public.vendor_leads vl
    join public.vendor_profiles vp on vp.id = vl.vendor_profile_id
   where vl.id = p_lead_id and vp.user_id = v_uid;
  if not found then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return public.conversation_ensure_buyer_vendor(l.request_id, l.vendor_profile_id);
end;
$$;
revoke all on function public.vendor_lead_open_chat(uuid) from public, anon;
grant execute on function public.vendor_lead_open_chat(uuid) to authenticated;
