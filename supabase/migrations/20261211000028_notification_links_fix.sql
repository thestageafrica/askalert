-- =============================================================================
-- Notification links that opened "page not found".
--  * /app/requests/detail/?id=<booking id> is not a page (the request page is /app/request/open/?id=<request id>),
--    and notify() puts the template text in as the link without filling in {{booking_id}}.
--  * /app/claims/, /app/invoice/?id=, /vendor/bank-account/ and /vendor/help/ are not pages either.
-- Every new notification now has its link corrected on the way in, so a template with an old link
-- (or a new one with a mistake) still opens a real page. Rows already stored are repaired too.
-- Down: supabase/rollbacks/20261211000028_notification_links_fix.down.sql
-- =============================================================================

create or replace function public.notification_fixed_link(p_url text, p_data jsonb)
returns text
language plpgsql
stable
set search_path = public
as $$
declare
  v_req uuid := null;
  v_id  uuid := null;
begin
  if p_url is null then
    return p_url;
  end if;
  if p_url ~ '^/app/requests/detail/' then
    begin v_req := nullif(p_data->>'request_id', '')::uuid; exception when others then v_req := null; end;
    if v_req is null then
      begin v_id := nullif(p_data->>'booking_id', '')::uuid; exception when others then v_id := null; end;
      if v_id is null then
        begin v_id := (substring(p_url from 'id=([0-9a-fA-F-]{36})'))::uuid; exception when others then v_id := null; end;
      end if;
      if v_id is not null then
        select m.request_id into v_req
          from public.bookings b join public.missions m on m.id = b.mission_id
         where b.id = v_id;
        if v_req is null and exists (select 1 from public.requests r where r.id = v_id) then
          v_req := v_id;
        end if;
      end if;
    end if;
    return case when v_req is not null then '/app/request/open/?id=' || v_req::text else '/app/requests/' end;
  end if;
  if p_url ~ '^/app/claims(/|$)' then
    return '/app/disputes/';
  end if;
  if p_url ~ '^/app/invoice/' then
    return '/checkout/' || substring(p_url from '\?.*$');
  end if;
  if p_url ~ '^/vendor/bank-account(/|$)' then
    return '/vendor/account/payout/';
  end if;
  if p_url ~ '^/vendor/help(/|$)' then
    return '/app/help/';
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
  new.url := public.notification_fixed_link(new.url, new.data);
  return new;
end;
$$;

drop trigger if exists notifications_a_fix_link on public.notifications;
create trigger notifications_a_fix_link
  before insert on public.notifications
  for each row execute function public.notifications_fix_link();

update public.notifications
   set url = public.notification_fixed_link(url, data)
 where url ~ '^/app/(requests/detail|claims|invoice)(/|\?|$)'
    or url ~ '^/vendor/(bank-account|help)(/|$)';
