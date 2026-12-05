-- Rolls back supabase/migrations/20260373000001_request_service_p81_complete.sql.
-- Leaves the Prompt 81 base migration (request_create, lifecycle, items) in place.

do $outer$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'askalert-request-timers-every-minute';
exception when others then null;
end;
$outer$;

drop trigger if exists requests_claim_buyer_key on public.requests;
drop function if exists public.requests_claim_buyer_key();
drop function if exists public.admin_request_lifecycle(uuid);
drop function if exists public.buyer_get_request(uuid);
drop function if exists public.buyer_edit_request(uuid, jsonb);
drop function if exists public.request_edit(uuid, uuid, text, jsonb);
drop function if exists public.request_link_attachments(uuid, uuid[], integer);
drop function if exists public.request_cancel(uuid, uuid, text, text);
drop function if exists public.request_schedule_timers(uuid, uuid);
drop function if exists public.request_run_timers(integer);
drop function if exists public.request_check_entitlement(text, uuid, uuid);
drop function if exists public.request_monthly_limit(uuid);
drop function if exists public.set_request_abuse_limits(integer, integer);
drop function if exists public.get_request_abuse_limits();
drop function if exists public.request_abuse_limits();
delete from public.app_settings where key = 'request.abuse_limits';

-- Restore the Prompt 74 overview (no lifecycle column, mission-derived status).
create or replace view public.request_overview as
select
  r.id,
  public.request_reference(r.id, r.request_ref) as reference,
  r.request_source as source,
  r.category_slug,
  nullif(r.need_payload ->> 'typeSlug', '') as type_slug,
  coalesce(
    (select array_agg(distinct x.slug order by x.slug)
       from (
         select i ->> 'serviceSlug' as slug
         from jsonb_array_elements(
           case when jsonb_typeof(r.need_payload -> 'items') = 'array'
                then r.need_payload -> 'items' else '[]'::jsonb end
         ) as i
       ) x
      where x.slug is not null),
    '{}'::text[]
  ) as service_slugs,
  r.area_slug,
  case
    when r.status = 'cancelled' then 'cancelled'
    when r.status = 'closed' and coalesce(ud.found, false) then 'unmet'
    when m.status is not null then lower(m.status::text)
    else r.status::text
  end as status,
  r.status::text as request_status,
  m.id as mission_id,
  m.status::text as mission_status,
  r.created_at,
  greatest(r.updated_at, m.updated_at, cc.last_touch, oq.last_quote_at, ev.last_event_at,
           ins.last_inspection_at, vl.last_lead_at) as last_activity_at,
  coalesce(oq.quotes, 0)::integer as quotes,
  insl.state as inspection_state,
  public.request_buyer_last4(r) as buyer_last4,
  coalesce(greatest(cc.last_response, oq.last_quote_at, vl.last_response), cc.first_contact, m.state_entered_at)
    as waiting_since,
  (r.status = 'active' and m.status in ('OUTREACH', 'COLLECTING')) as is_waiting
from public.requests r
left join public.missions m on m.request_id = r.id
left join lateral (
  select true as found from public.unmet_demand u where u.request_id = r.id limit 1
) ud on true
left join lateral (
  select count(*) as quotes, max(o.created_at) as last_quote_at
  from public.offers o where o.mission_id = m.id
) oq on true
left join lateral (
  select max(c.responded_at) as last_response, min(c.contacted_at) as first_contact,
         max(c.updated_at) as last_touch
  from public.mission_candidates c where c.mission_id = m.id
) cc on true
left join lateral (
  select max(l.updated_at) filter (where l.status in ('viewed', 'quoted', 'declined')) as last_response,
         max(l.updated_at) as last_lead_at
  from public.vendor_leads l where l.mission_id = m.id
) vl on true
left join lateral (
  select max(e.created_at) as last_event_at from public.request_events e where e.request_id = r.id
) ev on true
left join lateral (
  select max(ib.updated_at) as last_inspection_at from public.inspection_bookings ib where ib.request_id = r.id
) ins on true
left join lateral (
  select ib.state from public.inspection_bookings ib
  where ib.request_id = r.id order by ib.created_at desc, ib.id desc limit 1
) insl on true;

revoke all on public.request_overview from public, anon, authenticated;
grant select on public.request_overview to service_role;

-- Restore the simpler buyer_cancel_request from Prompt 64.
create or replace function public.buyer_cancel_request(
  p_request_id uuid,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.requests;
  v_mission public.missions;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  select * into v_req from public.requests where id = p_request_id and buyer_user_id = v_uid;
  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_req.status in ('cancelled', 'closed') then
    raise exception 'already_closed' using errcode = '22023';
  end if;

  select * into v_mission from public.missions where request_id = p_request_id;
  if found and v_mission.status = 'BOOKED' then
    raise exception 'already_booked' using errcode = '22023';
  end if;

  update public.requests
     set status = 'cancelled',
         need_payload = need_payload || jsonb_build_object('cancel_reason', left(btrim(coalesce(p_reason, '')), 300))
   where id = p_request_id;

  if found then
    update public.missions
       set status = 'CANCELLED',
           state_entered_at = timezone('utc', now())
     where id = v_mission.id;
  end if;

  return jsonb_build_object('request_id', p_request_id, 'status', 'cancelled');
end;
$$;

revoke all on function public.buyer_cancel_request(uuid, text) from public, anon;
grant execute on function public.buyer_cancel_request(uuid, text) to authenticated;
