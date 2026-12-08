-- Prompt 120: expose lifecycle column in admin_list_requests so the queue
-- can flag NEEDS_ADMIN rows with a "waiting too long" badge.
-- Down: supabase/rollbacks/20260406000002_admin_requests_lifecycle_p120.down.sql

-- ---------------------------------------------------------------------------
-- 1. Add lifecycle to request_overview
-- ---------------------------------------------------------------------------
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
  r.lifecycle::text as lifecycle,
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

-- ---------------------------------------------------------------------------
-- 2. Update admin_list_requests to return lifecycle
-- ---------------------------------------------------------------------------
-- DROP required: CREATE OR REPLACE cannot change the return type (SQLSTATE 42P13).
drop function if exists public.admin_list_requests(text, text, text, text, date, date, boolean, boolean, integer, text, text, text, integer, integer);

create function public.admin_list_requests(
  p_status text default null,
  p_category text default null,
  p_source text default null,
  p_area text default null,
  p_from date default null,
  p_to date default null,
  p_has_quotes boolean default null,
  p_stuck_only boolean default false,
  p_stuck_hours integer default 24,
  p_search text default null,
  p_sort text default 'created',
  p_dir text default 'desc',
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (
  id uuid,
  reference text,
  source text,
  category_slug text,
  type_slug text,
  service_slugs text[],
  area_slug text,
  status text,
  lifecycle text,
  created_at timestamptz,
  last_activity_at timestamptz,
  quotes integer,
  inspection_state text,
  buyer_last4 text,
  is_stuck boolean,
  waiting_hours integer,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_hours integer := greatest(1, least(coalesce(p_stuck_hours, 24), 720));
  v_search text := left(trim(coalesce(p_search, '')), 40);
  v_sort text := case when p_sort in ('created', 'activity', 'quotes', 'status', 'reference') then p_sort else 'created' end;
  v_asc boolean := lower(coalesce(p_dir, 'desc')) = 'asc';
  v_limit integer := greatest(1, least(coalesce(p_limit, 25), 100));
  v_offset integer := greatest(0, coalesce(p_offset, 0));
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  return query
  select
    o.id,
    o.reference,
    o.source,
    o.category_slug,
    o.type_slug,
    o.service_slugs,
    o.area_slug,
    o.status,
    o.lifecycle,
    o.created_at,
    o.last_activity_at,
    o.quotes,
    o.inspection_state,
    o.buyer_last4,
    (o.is_waiting and o.waiting_since < v_now - make_interval(hours => v_hours)) as is_stuck,
    case when o.is_waiting
      then greatest(0, floor(extract(epoch from (v_now - o.waiting_since)) / 3600))::integer
    end as waiting_hours,
    count(*) over () as total_count
  from public.request_overview o
  where (p_status is null or p_status in ('', 'all') or o.status = p_status)
    and (p_category is null or p_category in ('', 'all') or o.category_slug = p_category)
    and (p_source is null or p_source in ('', 'all') or o.source = p_source)
    and (p_area is null or p_area in ('', 'all') or o.area_slug = p_area)
    and (p_from is null or (o.created_at at time zone 'Africa/Lagos')::date >= p_from)
    and (p_to is null or (o.created_at at time zone 'Africa/Lagos')::date <= p_to)
    and (p_has_quotes is null or (o.quotes > 0) = p_has_quotes)
    and (not coalesce(p_stuck_only, false)
         or (o.is_waiting and o.waiting_since < v_now - make_interval(hours => v_hours)))
    and (v_search = ''
         or position(upper(v_search) in upper(o.reference)) > 0
         or (v_search ~ '^[0-9]{4}$' and o.buyer_last4 = v_search))
  order by
    case when v_sort = 'created' and v_asc then o.created_at end asc,
    case when v_sort = 'created' and not v_asc then o.created_at end desc,
    case when v_sort = 'activity' and v_asc then o.last_activity_at end asc nulls last,
    case when v_sort = 'activity' and not v_asc then o.last_activity_at end desc nulls last,
    case when v_sort = 'quotes' and v_asc then o.quotes end asc,
    case when v_sort = 'quotes' and not v_asc then o.quotes end desc,
    case when v_sort = 'status' and v_asc then o.status end asc,
    case when v_sort = 'status' and not v_asc then o.status end desc,
    case when v_sort = 'reference' and v_asc then o.reference end asc,
    case when v_sort = 'reference' and not v_asc then o.reference end desc,
    o.created_at desc,
    o.id
  limit v_limit offset v_offset;
end;
$$;

-- Old signature (without lifecycle output col) is replaced — revoke/grant on the new one.
revoke all on function public.admin_list_requests(text, text, text, text, date, date, boolean, boolean, integer, text, text, text, integer, integer) from public, anon;
grant execute on function public.admin_list_requests(text, text, text, text, date, date, boolean, boolean, integer, text, text, text, integer, integer) to authenticated;
