-- Notifications that should open one lead, one booking or one request were stored with a list page
-- (/vendor/leads/, /vendor/bookings/, /app/requests/). The new function picks the specific page from
-- the ids the notification already carries, so the tap lands on the right record.
--   vendor lead     -> /vendor/leads/?lead=<lead id>
--   vendor booking  -> /vendor/bookings/detail/?id=<booking id>
--   buyer request   -> /app/request/open/?id=<request id>
-- When no id can be found the list page is kept. Rows already stored are repaired too.
-- Down: supabase/rollbacks/20261211000032_notification_deep_links.down.sql

create or replace function public.notification_deep_link(p_user text, p_url text, p_data jsonb)
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  v_lead uuid;
  v_booking uuid;
  v_request uuid;
  v_from_url uuid;
begin
  if p_url is null then
    return p_url;
  end if;
  begin v_lead := nullif(p_data->>'lead_id', '')::uuid; exception when others then v_lead := null; end;
  begin v_booking := nullif(p_data->>'booking_id', '')::uuid; exception when others then v_booking := null; end;
  begin v_request := nullif(p_data->>'request_id', '')::uuid; exception when others then v_request := null; end;
  begin v_from_url := (substring(p_url from 'id=([0-9a-fA-F-]{36})'))::uuid; exception when others then v_from_url := null; end;

  -- Vendor: a lead
  if p_url ~ '^/vendor/leads/?(\?.*)?$' and p_url !~ '[?&](lead|id)=[0-9a-fA-F-]{36}' then
    if v_lead is null and v_request is not null then
      select l.id into v_lead
        from public.vendor_leads l join public.vendor_profiles vp on vp.id = l.vendor_profile_id
       where l.request_id = v_request and vp.user_id::text = p_user
       order by l.created_at desc limit 1;
    end if;
    if v_lead is not null then
      return '/vendor/leads/?lead=' || v_lead::text;
    end if;
    return p_url;
  end if;

  -- Vendor: a booking
  if p_url ~ '^/vendor/bookings/?(\?.*)?$' or p_url ~ '^/vendor/bookings/detail/?\?id=\{\{' then
    if v_booking is null and v_from_url is not null
       and exists (select 1 from public.bookings b where b.id = v_from_url) then
      v_booking := v_from_url;
    end if;
    if v_booking is null and v_request is not null then
      select b.id into v_booking
        from public.bookings b
        join public.missions m on m.id = b.mission_id
        join public.vendor_profiles vp on vp.id = b.vendor_profile_id
       where m.request_id = v_request and vp.user_id::text = p_user
       order by b.created_at desc limit 1;
    end if;
    if v_booking is not null then
      return '/vendor/bookings/detail/?id=' || v_booking::text;
    end if;
    return p_url;
  end if;

  -- Buyer: a request
  if p_url ~ '^/app/(requests|bookings)/?$' then
    if v_request is null and v_booking is not null then
      select m.request_id into v_request
        from public.bookings b join public.missions m on m.id = b.mission_id
       where b.id = v_booking;
    end if;
    if v_request is not null then
      return '/app/request/open/?id=' || v_request::text;
    end if;
  end if;
  return p_url;
end;
$$;

create or replace function public.notifications_fix_link()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.url := public.notification_deep_link(new.user_id, public.notification_fixed_link(new.url, new.data), new.data);
  return new;
end;
$$;

update public.notifications
   set url = public.notification_deep_link(user_id, url, data)
 where url ~ '^/(vendor/(leads|bookings)|app/(requests|bookings))/?(\?.*)?$'
   and created_at > timezone('utc', now()) - interval '60 days';
