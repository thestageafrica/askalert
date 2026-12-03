-- Prompt 74: admin request management.
-- A live queue, a detail view, eight actions, the operations numbers and the inspection funnel.
-- Everything reads the real tables. Every action checks the caller's role, checks the state of the
-- request, and writes one audit_log row and one request_events row.
-- Outreach (nudge, widen, narrow, add a vendor) does nothing real until leads are live. Until then it
-- is logged and the screen says "Leads are not live yet." No pretend messages are sent.
-- Down steps: supabase/rollbacks/20260364_admin_request_management_down.sql

-- ---------------------------------------------------------------------------
-- 1. What an admin did to a request. One row per action. Nobody reads it directly.
-- ---------------------------------------------------------------------------
create table if not exists public.request_events (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  kind text not null
    check (kind in ('nudge', 'widen', 'narrow', 'add_vendor', 'message_buyer', 'cancel',
                    'reassign_inspection', 'close_unmet')),
  actor uuid,
  result text not null check (result in ('done', 'not_live')),
  reason text,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists request_events_request_idx
  on public.request_events (request_id, created_at);

alter table public.request_events enable row level security;
revoke all on table public.request_events from public, anon, authenticated;
grant select, insert on table public.request_events to service_role;

-- Leads are live only when a super admin has said so. Prompt 65 turns this on.
insert into public.app_settings (key, value)
values ('requests.leads_live', '{"enabled": false}'::jsonb)
on conflict (key) do nothing;

create or replace function public.requests_leads_live()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select (value ->> 'enabled')::boolean from public.app_settings where key = 'requests.leads_live'),
    false
  );
$$;

revoke all on function public.requests_leads_live() from public, anon, authenticated;
grant execute on function public.requests_leads_live() to service_role;

-- ---------------------------------------------------------------------------
-- 2. Small helpers
-- ---------------------------------------------------------------------------

-- The reference an admin sees. WhatsApp requests already have one. Others get one from the id.
create or replace function public.request_reference(p_id uuid, p_ref text)
returns text
language sql
immutable
set search_path = public
as $$
  select coalesce(nullif(p_ref, ''), 'AA-' || upper(left(replace(p_id::text, '-', ''), 8)));
$$;

-- Hide emails and phone-like numbers (nine or more digits). Mirrors redactContactText() in
-- packages/db/src/request-admin.ts. Both read packages/db/src/request-redaction.fixture.json.
create or replace function public.redact_contact_text(p_text text)
returns text
language sql
immutable
set search_path = public
as $$
  select regexp_replace(
    regexp_replace(
      coalesce(p_text, ''),
      '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}',
      '[email hidden]',
      'g'
    ),
    '\+?[0-9](?:[ ()-]{0,2}[0-9]){8,}',
    '[number hidden]',
    'g'
  );
$$;

-- The same, for every text value inside a json document. Numbers and keys are left alone.
create or replace function public.redact_contact_json(p_json jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
begin
  if p_json is null then
    return null;
  end if;
  case jsonb_typeof(p_json)
    when 'string' then
      return to_jsonb(public.redact_contact_text(p_json #>> '{}'));
    when 'array' then
      return coalesce(
        (select jsonb_agg(public.redact_contact_json(e.value) order by e.ordinality)
         from jsonb_array_elements(p_json) with ordinality as e(value, ordinality)),
        '[]'::jsonb
      );
    when 'object' then
      return coalesce(
        (select jsonb_object_agg(e.key, public.redact_contact_json(e.value))
         from jsonb_each(p_json) as e),
        '{}'::jsonb
      );
    else
      return p_json;
  end case;
end;
$$;

-- How far an inspection has got. Mirrors inspectionStateRank() in packages/db/src/request-admin.ts.
-- CLOSED counts as finished (the same as COMPLETED). Stopped states count as 0.
create or replace function public.inspection_state_rank(p_state text)
returns integer
language sql
immutable
set search_path = public
as $$
  select case p_state
    when 'INSPECTION_REQUESTED' then 1
    when 'ACCEPTED' then 2
    when 'SCHEDULED' then 3
    when 'FEE_PAID' then 4
    when 'ARRIVED' then 5
    when 'QUOTE_SUBMITTED' then 6
    when 'QUOTE_APPROVED' then 7
    when 'JOB_PAID' then 8
    when 'IN_PROGRESS' then 9
    when 'COMPLETED' then 10
    when 'WARRANTY' then 11
    when 'CLOSED' then 10
    else 0
  end;
$$;

-- The last four digits of the buyer's phone. Nothing else about it is ever shown here.
create or replace function public.request_buyer_last4(p_request public.requests)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select nullif(right(regexp_replace(coalesce(p.phone_e164, wi.phone_e164, ''), '[^0-9]', '', 'g'), 4), '')
  from (select 1) as one
  left join public.profiles p on p.id = p_request.buyer_user_id
  left join public.whatsapp_buyers wb on wb.id = p_request.whatsapp_buyer_id
  left join public.whatsapp_identities wi
    on wi.id = coalesce(p_request.whatsapp_identity_id, wb.whatsapp_identity_id);
$$;

-- How many vendors this buyer's plan allows on one request. Free plan, 4, when nothing is saved.
create or replace function public.request_vendor_cap(p_buyer_user_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select (pv.limits ->> 'vendorsPerRequest')::integer
       from public.subscriptions s
       join public.plan_versions pv on pv.plan_id = s.plan_id and pv.version = s.version
      where s.user_id = p_buyer_user_id
        and s.status = 'active'
        and s.ends_at > now()
      order by s.ends_at desc
      limit 1),
    (select (pv.limits ->> 'vendorsPerRequest')::integer
       from public.plan_versions pv
      where pv.plan_id = 'plan_buyer_free'
      order by pv.version desc
      limit 1),
    4
  );
$$;

revoke all on function public.request_reference(uuid, text) from public, anon, authenticated;
revoke all on function public.redact_contact_text(text) from public, anon, authenticated;
revoke all on function public.redact_contact_json(jsonb) from public, anon, authenticated;
revoke all on function public.inspection_state_rank(text) from public, anon, authenticated;
revoke all on function public.request_buyer_last4(public.requests) from public, anon, authenticated;
revoke all on function public.request_vendor_cap(uuid) from public, anon, authenticated;
grant execute on function public.request_reference(uuid, text) to service_role;
grant execute on function public.redact_contact_text(text) to service_role;
grant execute on function public.redact_contact_json(jsonb) to service_role;
grant execute on function public.inspection_state_rank(text) to service_role;
grant execute on function public.request_buyer_last4(public.requests) to service_role;
grant execute on function public.request_vendor_cap(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. One row per request, with everything the queue and the numbers need.
--    Only the admin functions below read it. Nobody else can.
--    waiting_since: when the vendors last answered, or the first contact, or when the search began.
--    A request is stuck when it is waiting on vendors and waiting_since is older than X hours.
--    Mirrors isRequestStuck() in packages/db/src/request-admin.ts.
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
-- 4. The queue. Real rows from both sources. Filters, sorting, pages.
--    Every admin role can read it. The buyer is only ever the last four digits.
-- ---------------------------------------------------------------------------
create or replace function public.admin_list_requests(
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

revoke all on function public.admin_list_requests(text, text, text, text, date, date, boolean, boolean, integer, text, text, text, integer, integer) from public, anon;
grant execute on function public.admin_list_requests(text, text, text, text, date, date, boolean, boolean, integer, text, text, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. One request, with everything the detail screen shows, in one call.
--    Contact details inside the request are hidden. The check-in code is never returned.
--    The matching log is who was picked and their score. Vendors that did not match are not recorded.
-- ---------------------------------------------------------------------------
create or replace function public.admin_get_request(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_o record;
  v_r public.requests;
  v_m public.missions;
  v_identity uuid;
  v_thread uuid;
  v_candidates jsonb;
  v_leads jsonb;
  v_offers jsonb;
  v_inspections jsonb;
  v_bookings jsonb;
  v_claims jsonb;
  v_actions jsonb;
  v_unmet jsonb;
  v_timeline jsonb;
  v_catalog jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select * into v_o from public.request_overview where id = p_request_id;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  select * into v_r from public.requests where id = p_request_id;
  select * into v_m from public.missions where request_id = p_request_id;

  select coalesce(v_r.whatsapp_identity_id, wb.whatsapp_identity_id) into v_identity
  from (select 1) as one
  left join public.whatsapp_buyers wb on wb.id = v_r.whatsapp_buyer_id;

  if v_identity is not null then
    select t.id into v_thread
    from public.threads t
    where t.whatsapp_identity_id = v_identity
    order by t.updated_at desc
    limit 1;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'vendor_profile_id', c.vendor_profile_id,
      'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
      'status', c.status::text,
      'match_score', c.match_score,
      'contacted_at', c.contacted_at,
      'nudged_at', c.nudged_at,
      'responded_at', c.responded_at
    ) order by c.created_at, c.id), '[]'::jsonb)
  into v_candidates
  from public.mission_candidates c
  join public.vendor_profiles vp on vp.id = c.vendor_profile_id
  where c.mission_id = v_m.id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'lead_ref', l.lead_ref,
      'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
      'status', l.status,
      'sent_at', l.created_at,
      'quoted_amount_minor', l.quoted_amount_minor,
      'currency', l.currency,
      'expires_at', l.expires_at
    ) order by l.created_at, l.id), '[]'::jsonb)
  into v_leads
  from public.vendor_leads l
  join public.vendor_profiles vp on vp.id = l.vendor_profile_id
  where l.mission_id = v_m.id or l.request_id = p_request_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', f.id,
      'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
      'amount_minor', f.amount_minor,
      'currency', f.currency,
      'status', f.status::text,
      'rank_score', f.rank_score,
      'rank_reason', public.redact_contact_text(f.rank_reason),
      'created_at', f.created_at
    ) order by f.created_at, f.id), '[]'::jsonb)
  into v_offers
  from public.offers f
  join public.vendor_profiles vp on vp.id = f.vendor_profile_id
  where f.mission_id = v_m.id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', ib.id,
      'service_slug', ib.service_slug,
      'state', ib.state,
      'vendor_profile_id', ib.vendor_profile_id,
      'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
      'fee_minor', ib.fee_minor,
      'currency', ib.currency,
      'fee_paid', public.inspection_state_rank(ib.state) >= 4,
      'quote_total_minor', nullif(ib.quote ->> 'totalMinor', '')::integer,
      'job_paid', public.inspection_state_rank(ib.state) >= 8,
      'can_reassign', ib.state in ('INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED', 'FEE_PAID'),
      'created_at', ib.created_at
    ) order by ib.created_at, ib.id), '[]'::jsonb)
  into v_inspections
  from public.inspection_bookings ib
  left join public.vendor_profiles vp on vp.id = ib.vendor_profile_id
  where ib.request_id = p_request_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id,
      'status', b.status::text,
      'total_minor', b.total_minor,
      'currency', b.currency,
      'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
      'created_at', b.created_at
    ) order by b.created_at, b.id), '[]'::jsonb)
  into v_bookings
  from public.bookings b
  join public.vendor_profiles vp on vp.id = b.vendor_profile_id
  where b.mission_id = v_m.id;

  -- Claims: the warranty cases on this request's inspections.
  select coalesce(jsonb_agg(jsonb_build_object(
      'booking_id', ib.id,
      'state', ib.state,
      'remedy', public.redact_contact_text(ib.warranty_remedy)
    ) order by ib.created_at, ib.id), '[]'::jsonb)
  into v_claims
  from public.inspection_bookings ib
  where ib.request_id = p_request_id
    and (ib.state = 'WARRANTY' or ib.warranty_remedy is not null);

  select coalesce(jsonb_agg(jsonb_build_object(
      'kind', e.kind,
      'result', e.result,
      'reason', public.redact_contact_text(e.reason),
      'by', coalesce(nullif(p.display_name, ''), 'An admin'),
      'at', e.created_at
    ) order by e.created_at, e.id), '[]'::jsonb)
  into v_actions
  from public.request_events e
  left join public.profiles p on p.id = e.actor
  where e.request_id = p_request_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'matched_count', u.matched_count,
      'required_count', u.required_count,
      'created_at', u.created_at
    ) order by u.created_at, u.id), '[]'::jsonb)
  into v_unmet
  from public.unmet_demand u
  where u.request_id = p_request_id;

  select jsonb_build_object('id', cv.id, 'version_number', cv.version_number) into v_catalog
  from public.catalog_versions cv
  where cv.id = v_r.catalog_version_id;

  select coalesce(jsonb_agg(jsonb_build_object('at', t.at, 'kind', t.kind, 'detail', t.detail)
                           order by t.at, t.kind, t.detail), '[]'::jsonb)
  into v_timeline
  from (
    select v_r.created_at as at, 'request_created'::text as kind, ''::text as detail
    union all
    select c.contacted_at, 'vendor_contacted', coalesce(nullif(vp.business_name, ''), vp.display_name)
    from public.mission_candidates c join public.vendor_profiles vp on vp.id = c.vendor_profile_id
    where c.mission_id = v_m.id and c.contacted_at is not null
    union all
    select c.nudged_at, 'vendor_nudged', coalesce(nullif(vp.business_name, ''), vp.display_name)
    from public.mission_candidates c join public.vendor_profiles vp on vp.id = c.vendor_profile_id
    where c.mission_id = v_m.id and c.nudged_at is not null
    union all
    select c.responded_at, 'vendor_responded', coalesce(nullif(vp.business_name, ''), vp.display_name)
    from public.mission_candidates c join public.vendor_profiles vp on vp.id = c.vendor_profile_id
    where c.mission_id = v_m.id and c.responded_at is not null
    union all
    select f.created_at, 'quote_received', coalesce(nullif(vp.business_name, ''), vp.display_name)
    from public.offers f join public.vendor_profiles vp on vp.id = f.vendor_profile_id
    where f.mission_id = v_m.id
    union all
    select l.created_at, 'lead_created', coalesce(nullif(vp.business_name, ''), vp.display_name)
    from public.vendor_leads l join public.vendor_profiles vp on vp.id = l.vendor_profile_id
    where l.mission_id = v_m.id or l.request_id = p_request_id
    union all
    select ie.created_at, 'inspection_' || lower(ie.to_state), ib.service_slug
    from public.inspection_events ie join public.inspection_bookings ib on ib.id = ie.booking_id
    where ib.request_id = p_request_id and ie.event_type not like 'admin\_%'
    union all
    select b.created_at, 'booking_created', b.status::text
    from public.bookings b where b.mission_id = v_m.id
    union all
    select e.created_at, 'admin_' || e.kind, coalesce(public.redact_contact_text(e.reason), '')
    from public.request_events e where e.request_id = p_request_id
  ) t
  where t.at is not null;

  return jsonb_build_object(
    'id', v_o.id,
    'reference', v_o.reference,
    'source', v_o.source,
    'category_slug', v_o.category_slug,
    'type_slug', v_o.type_slug,
    'service_slugs', to_jsonb(v_o.service_slugs),
    'area_slug', v_o.area_slug,
    'status', v_o.status,
    'request_status', v_o.request_status,
    'created_at', v_o.created_at,
    'last_activity_at', v_o.last_activity_at,
    'quotes', v_o.quotes,
    'inspection_state', v_o.inspection_state,
    'buyer_last4', v_o.buyer_last4,
    'waiting_since', v_o.waiting_since,
    'is_waiting', v_o.is_waiting,
    'budget_min_minor', v_r.budget_min_minor,
    'budget_max_minor', v_r.budget_max_minor,
    'currency', v_r.currency,
    'need', public.redact_contact_json(v_r.need_payload),
    'catalog_version', v_catalog,
    'catalog_version_in_request', nullif(v_r.need_payload ->> 'catalogVersion', '0'),
    'mission', case when v_m.id is null then null else jsonb_build_object(
      'id', v_m.id,
      'status', v_m.status::text,
      'top_n', v_m.top_n,
      'matched_count', v_m.matched_count,
      'response_deadline_at', v_m.response_deadline_at,
      'collect_deadline_at', v_m.collect_deadline_at,
      'expires_at', v_m.expires_at,
      'state_entered_at', v_m.state_entered_at
    ) end,
    'can_message_in_app', v_r.buyer_user_id is not null and v_r.request_source <> 'whatsapp',
    'desk_thread_id', v_thread,
    'leads_live', public.requests_leads_live(),
    'vendor_cap', public.request_vendor_cap(v_r.buyer_user_id),
    'candidates', v_candidates,
    'leads', v_leads,
    'quote_list', v_offers,
    'inspections', v_inspections,
    'bookings', v_bookings,
    'claims', v_claims,
    'actions', v_actions,
    'unmet_demand', v_unmet,
    'timeline', v_timeline
  );
end;
$$;

revoke all on function public.admin_get_request(uuid) from public, anon;
grant execute on function public.admin_get_request(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Writing the record. Every action ends here: one audit row and one event row.
--    Only the action functions below call it.
-- ---------------------------------------------------------------------------
create or replace function public.request_admin_record(
  p_request_id uuid,
  p_kind text,
  p_result text,
  p_reason text,
  p_data jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.request_events (request_id, kind, actor, result, reason, data)
  values (p_request_id, p_kind, auth.uid(), p_result, nullif(p_reason, ''), coalesce(p_data, '{}'::jsonb));

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'request_' || p_kind, 'requests', p_request_id,
          jsonb_build_object('result', p_result, 'reason', nullif(p_reason, ''), 'data', coalesce(p_data, '{}'::jsonb)));
end;
$$;

-- A reason, trimmed. Required means at least 5 characters. Never more than 500.
create or replace function public.request_admin_reason(p_reason text, p_required boolean)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_reason text := trim(coalesce(p_reason, ''));
begin
  if length(v_reason) > 500 then
    raise exception 'text_too_long' using errcode = '22023';
  end if;
  if p_required and length(v_reason) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  return v_reason;
end;
$$;

revoke all on function public.request_admin_record(uuid, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.request_admin_reason(text, boolean) from public, anon, authenticated;
grant execute on function public.request_admin_record(uuid, text, text, text, jsonb) to service_role;
grant execute on function public.request_admin_reason(text, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Nudge the vendors who have not answered. Super admin and operations.
--    At most once every 30 minutes for a request. A vendor is nudged once at most.
--    Until leads are live it is only recorded.
-- ---------------------------------------------------------------------------
create or replace function public.admin_nudge_request_vendors(p_request_id uuid, p_reason text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
  v_o record;
  v_nudged integer := 0;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_reason := public.request_admin_reason(p_reason, false);

  select * into v_o from public.request_overview where id = p_request_id;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  if not v_o.is_waiting then
    raise exception 'not_nudgeable' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.request_events e
    where e.request_id = p_request_id and e.kind = 'nudge'
      and e.created_at > now() - interval '30 minutes'
  ) then
    raise exception 'rate_limited' using errcode = '22023';
  end if;

  if not public.requests_leads_live() then
    perform public.request_admin_record(p_request_id, 'nudge', 'not_live', v_reason, '{}'::jsonb);
    return jsonb_build_object('ok', true, 'live', false, 'nudged', 0, 'message', 'Leads are not live yet.');
  end if;

  update public.mission_candidates c
  set status = 'nudged', nudged_at = timezone('utc', now())
  where c.mission_id = v_o.mission_id and c.status = 'contacted' and c.nudged_at is null;
  get diagnostics v_nudged = row_count;

  perform public.request_admin_record(p_request_id, 'nudge', 'done', v_reason, jsonb_build_object('nudged', v_nudged));
  return jsonb_build_object('ok', true, 'live', true, 'nudged', v_nudged);
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Widen or narrow the search. Super admin and operations.
--    Widen stays inside the buyer's plan cap. Narrow never goes below the vendors already contacted.
--    Until leads are live it is only recorded.
-- ---------------------------------------------------------------------------
create or replace function public.admin_resize_request_search(
  p_request_id uuid,
  p_direction text,
  p_count integer default 1,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
  v_r public.requests;
  v_m public.missions;
  v_step integer := greatest(1, least(coalesce(p_count, 1), 10));
  v_cap integer;
  v_contacted integer;
  v_new integer;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_direction not in ('widen', 'narrow') then
    raise exception 'bad_direction' using errcode = '22023';
  end if;
  v_reason := public.request_admin_reason(p_reason, false);

  select * into v_r from public.requests where id = p_request_id;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  select * into v_m from public.missions where request_id = p_request_id for update;
  if not found then
    raise exception 'no_mission' using errcode = '22023';
  end if;
  if v_r.status <> 'active' or v_m.status in ('BOOKED', 'EXPIRED', 'CANCELLED') then
    raise exception 'not_open' using errcode = '22023';
  end if;

  v_cap := public.request_vendor_cap(v_r.buyer_user_id);
  select count(*) into v_contacted from public.mission_candidates c
  where c.mission_id = v_m.id and c.status in ('contacted', 'nudged', 'responded', 'ignored', 'declined');

  if p_direction = 'widen' then
    v_new := v_m.top_n + v_step;
    if v_new > v_cap then
      raise exception 'plan_cap_reached' using errcode = '22023';
    end if;
  else
    v_new := v_m.top_n - v_step;
    if v_new < 1 or v_new < v_contacted then
      raise exception 'below_contacted' using errcode = '22023';
    end if;
  end if;

  if not public.requests_leads_live() then
    perform public.request_admin_record(p_request_id, p_direction, 'not_live', v_reason,
      jsonb_build_object('from', v_m.top_n, 'to', v_new));
    return jsonb_build_object('ok', true, 'live', false, 'top_n', v_m.top_n, 'message', 'Leads are not live yet.');
  end if;

  update public.missions set top_n = v_new where id = v_m.id;
  perform public.request_admin_record(p_request_id, p_direction, 'done', v_reason,
    jsonb_build_object('from', v_m.top_n, 'to', v_new));
  return jsonb_build_object('ok', true, 'live', true, 'top_n', v_new);
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Add a vendor by hand, with a reason. Super admin and operations.
--    The vendor must be approved. Until leads are live it is only recorded.
-- ---------------------------------------------------------------------------
create or replace function public.admin_add_request_vendor(
  p_request_id uuid,
  p_vendor_profile_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
  v_r public.requests;
  v_m public.missions;
  v_vendor public.vendor_profiles;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_reason := public.request_admin_reason(p_reason, true);

  select * into v_r from public.requests where id = p_request_id;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  select * into v_m from public.missions where request_id = p_request_id for update;
  if not found then
    raise exception 'no_mission' using errcode = '22023';
  end if;
  if v_r.status <> 'active' or v_m.status in ('BOOKED', 'EXPIRED', 'CANCELLED') then
    raise exception 'not_open' using errcode = '22023';
  end if;

  select * into v_vendor from public.vendor_profiles where id = p_vendor_profile_id;
  if not found then
    raise exception 'no_vendor' using errcode = 'P0002';
  end if;
  if v_vendor.status::text <> 'approved' then
    raise exception 'vendor_not_approved' using errcode = '22023';
  end if;
  if exists (select 1 from public.mission_candidates c
             where c.mission_id = v_m.id and c.vendor_profile_id = p_vendor_profile_id) then
    raise exception 'already_candidate' using errcode = '22023';
  end if;

  if not public.requests_leads_live() then
    perform public.request_admin_record(p_request_id, 'add_vendor', 'not_live', v_reason,
      jsonb_build_object('vendor_profile_id', p_vendor_profile_id));
    return jsonb_build_object('ok', true, 'live', false, 'message', 'Leads are not live yet.');
  end if;

  insert into public.mission_candidates (mission_id, vendor_profile_id, vendor_user_id, status)
  values (v_m.id, p_vendor_profile_id, v_vendor.user_id, 'selected');
  perform public.request_admin_record(p_request_id, 'add_vendor', 'done', v_reason,
    jsonb_build_object('vendor_profile_id', p_vendor_profile_id));
  return jsonb_build_object('ok', true, 'live', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. Message the buyer. Super admin, operations and support.
--     In-app requests get an in-app notification. WhatsApp requests go through the desk,
--     so this refuses and the screen links to the desk. No second sender.
-- ---------------------------------------------------------------------------
create or replace function public.admin_message_request_buyer(p_request_id uuid, p_message text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.requests;
  v_message text := trim(coalesce(p_message, ''));
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if length(v_message) < 5 then
    raise exception 'message_required' using errcode = '22023';
  end if;
  if length(v_message) > 1000 then
    raise exception 'text_too_long' using errcode = '22023';
  end if;
  if public.redact_contact_text(v_message) <> v_message then
    raise exception 'message_has_contact_details' using errcode = '22023';
  end if;

  select * into v_r from public.requests where id = p_request_id;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  if v_r.buyer_user_id is null or v_r.request_source = 'whatsapp' then
    raise exception 'use_desk' using errcode = '22023';
  end if;

  insert into public.notifications (user_id, event_type, title, body, url, data)
  values (v_r.buyer_user_id::text, 'admin_message', 'A message about your request', v_message, '/app/',
          jsonb_build_object('request_id', p_request_id));

  perform public.request_admin_record(p_request_id, 'message_buyer', 'done', '',
    jsonb_build_object('channel', 'in_app', 'length', length(v_message)));
  return jsonb_build_object('ok', true, 'channel', 'in_app');
end;
$$;

-- ---------------------------------------------------------------------------
-- 11. Cancel the request. Super admin and operations. A reason is required.
--     Not allowed while paid work is open. Tells the buyer (in-app) and the vendors who were reached.
--     Inspections not yet paid are cancelled too. The reason stays inside the team.
-- ---------------------------------------------------------------------------
create or replace function public.admin_cancel_request(p_request_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
  v_r public.requests;
  v_m public.missions;
  v_result jsonb;
  v_vendors integer := 0;
  v_buyer_notified boolean := false;
  v_ib record;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_reason := public.request_admin_reason(p_reason, true);

  select * into v_r from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  select * into v_m from public.missions where request_id = p_request_id for update;
  if v_r.status not in ('draft', 'active') or v_m.status in ('BOOKED', 'EXPIRED', 'CANCELLED') then
    raise exception 'not_open' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.inspection_bookings ib
    where ib.request_id = p_request_id
      and public.inspection_state_rank(ib.state) between 4 and 9
  ) or exists (
    select 1 from public.bookings b where b.mission_id = v_m.id and b.status = 'paid'
  ) then
    raise exception 'has_paid_work' using errcode = '22023';
  end if;

  if v_m.id is not null then
    v_result := public.transition_mission(v_m.id, 'CANCELLED'::public.mission_status, 'admin_cancel:' || p_request_id::text);
    if coalesce((v_result ->> 'ok')::boolean, false) is not true then
      raise exception 'not_open' using errcode = '22023';
    end if;
  end if;

  update public.requests set status = 'cancelled' where id = p_request_id;

  -- Visits not yet paid are cancelled. Each gets a line in its own history.
  for v_ib in
    select ib.id, ib.state from public.inspection_bookings ib
    where ib.request_id = p_request_id and ib.state in ('INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED')
  loop
    update public.inspection_bookings set state = 'CANCELLED' where id = v_ib.id;
    insert into public.inspection_events (booking_id, event_id, event_type, from_state, to_state)
    values (v_ib.id, 'admin_cancel:' || p_request_id::text, 'admin_cancelled', v_ib.state, 'CANCELLED');
  end loop;

  if v_r.buyer_user_id is not null and v_r.request_source <> 'whatsapp' then
    insert into public.notifications (user_id, event_type, title, body, url, data)
    values (v_r.buyer_user_id::text, 'request_cancelled', 'Your request was cancelled',
            'We cancelled this request. Open the app to see it or start a new one.', '/app/',
            jsonb_build_object('request_id', p_request_id));
    v_buyer_notified := true;
  end if;

  insert into public.notifications (user_id, event_type, title, body, url, data)
  select distinct v.user_id::text, 'request_cancelled', 'A request was cancelled',
         'The buyer''s request is closed. No action is needed.', '/vendor/leads/',
         jsonb_build_object('request_id', p_request_id)
  from (
    select c.vendor_user_id as user_id
    from public.mission_candidates c
    where c.mission_id = v_m.id and c.status in ('contacted', 'nudged', 'responded')
    union
    select vp.user_id
    from public.inspection_bookings ib
    join public.vendor_profiles vp on vp.id = ib.vendor_profile_id
    where ib.request_id = p_request_id
  ) v;
  get diagnostics v_vendors = row_count;

  update public.vendor_leads set status = 'withdrawn'
  where mission_id = v_m.id and status in ('pending_send', 'sent', 'viewed');

  perform public.request_admin_record(p_request_id, 'cancel', 'done', v_reason,
    jsonb_build_object('buyer_notified', v_buyer_notified, 'vendors_notified', v_vendors));
  return jsonb_build_object(
    'ok', true,
    'status', 'cancelled',
    'buyer_notified', v_buyer_notified,
    'buyer_via_desk', not v_buyer_notified,
    'vendors_notified', v_vendors
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 12. Move an inspection to another verified vendor. Super admin and operations.
--     Only before the visit starts. The new vendor must be approved and ID-verified.
--     If the old vendor had accepted, the new one has to accept again.
-- ---------------------------------------------------------------------------
create or replace function public.admin_reassign_inspection(
  p_booking_id uuid,
  p_new_vendor_profile_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
  v_ib public.inspection_bookings;
  v_vendor public.vendor_profiles;
  v_old_user uuid;
  v_state text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_reason := public.request_admin_reason(p_reason, true);

  select * into v_ib from public.inspection_bookings where id = p_booking_id for update;
  if not found then
    raise exception 'no_booking' using errcode = 'P0002';
  end if;
  if v_ib.request_id is null then
    raise exception 'no_request_link' using errcode = '22023';
  end if;
  if v_ib.state not in ('INSPECTION_REQUESTED', 'ACCEPTED', 'SCHEDULED', 'FEE_PAID') then
    raise exception 'not_reassignable' using errcode = '22023';
  end if;
  if v_ib.vendor_profile_id = p_new_vendor_profile_id then
    raise exception 'same_vendor' using errcode = '22023';
  end if;

  select * into v_vendor from public.vendor_profiles where id = p_new_vendor_profile_id;
  if not found then
    raise exception 'no_vendor' using errcode = 'P0002';
  end if;
  if v_vendor.status::text <> 'approved' or not ('id' = any (v_vendor.verification_tiers::text[])) then
    raise exception 'vendor_not_verified' using errcode = '22023';
  end if;

  select vp.user_id into v_old_user from public.vendor_profiles vp where vp.id = v_ib.vendor_profile_id;
  v_state := case when v_ib.state in ('ACCEPTED', 'SCHEDULED') then 'INSPECTION_REQUESTED' else v_ib.state end;

  update public.inspection_bookings
  set vendor_profile_id = p_new_vendor_profile_id, state = v_state
  where id = p_booking_id;

  insert into public.inspection_events (booking_id, event_id, event_type, from_state, to_state)
  values (p_booking_id, 'admin_reassign:' || gen_random_uuid()::text, 'admin_reassigned', v_ib.state, v_state);

  insert into public.notifications (user_id, event_type, title, body, url, data)
  values (v_vendor.user_id::text, 'inspection_assigned', 'A site visit is waiting for you',
          'We moved a site visit to you. Open Leads to accept it.', '/vendor/leads/',
          jsonb_build_object('booking_id', p_booking_id));
  if v_old_user is not null then
    insert into public.notifications (user_id, event_type, title, body, url, data)
    values (v_old_user::text, 'inspection_reassigned', 'A site visit was moved',
            'We moved this site visit to another vendor. No action is needed.', '/vendor/leads/',
            jsonb_build_object('booking_id', p_booking_id));
  end if;

  perform public.request_admin_record(v_ib.request_id, 'reassign_inspection', 'done', v_reason,
    jsonb_build_object('booking_id', p_booking_id, 'new_vendor_profile_id', p_new_vendor_profile_id));
  return jsonb_build_object('ok', true, 'state', v_state);
end;
$$;

-- ---------------------------------------------------------------------------
-- 13. Close as unmet demand. Super admin and operations. A reason is required.
--     Writes the unmet_demand row, closes the request and ends the search.
-- ---------------------------------------------------------------------------
create or replace function public.admin_close_request_unmet(p_request_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
  v_r public.requests;
  v_m public.missions;
  v_result jsonb;
  v_matched integer := 0;
  v_required integer := 1;
  v_buyer_notified boolean := false;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_reason := public.request_admin_reason(p_reason, true);

  select * into v_r from public.requests where id = p_request_id for update;
  if not found then
    raise exception 'no_request' using errcode = 'P0002';
  end if;
  select * into v_m from public.missions where request_id = p_request_id for update;
  if v_r.status not in ('draft', 'active') or v_m.status in ('BOOKED', 'EXPIRED', 'CANCELLED') then
    raise exception 'not_open' using errcode = '22023';
  end if;

  if v_m.id is not null then
    v_matched := v_m.matched_count;
    v_required := greatest(1, v_m.top_n);
    v_result := public.transition_mission(v_m.id, 'EXPIRED'::public.mission_status, 'admin_unmet:' || p_request_id::text);
    if coalesce((v_result ->> 'ok')::boolean, false) is not true then
      raise exception 'not_open' using errcode = '22023';
    end if;
  end if;

  update public.requests set status = 'closed' where id = p_request_id;

  insert into public.unmet_demand (request_id, mission_id, category_slug, area_slug, matched_count, required_count, need_snapshot)
  values (p_request_id, v_m.id, v_r.category_slug, v_r.area_slug, v_matched, v_required,
          public.redact_contact_json(v_r.need_payload) || jsonb_build_object('closed_by_admin', true));

  if v_r.buyer_user_id is not null and v_r.request_source <> 'whatsapp' then
    insert into public.notifications (user_id, event_type, title, body, url, data)
    values (v_r.buyer_user_id::text, 'request_closed', 'We could not find a match yet',
            'We closed this request. We saved it so we can add vendors for it. Open the app to ask again.', '/app/',
            jsonb_build_object('request_id', p_request_id));
    v_buyer_notified := true;
  end if;

  perform public.request_admin_record(p_request_id, 'close_unmet', 'done', v_reason,
    jsonb_build_object('matched_count', v_matched, 'buyer_notified', v_buyer_notified));
  return jsonb_build_object('ok', true, 'status', 'unmet', 'buyer_notified', v_buyer_notified, 'buyer_via_desk', not v_buyer_notified);
end;
$$;

-- ---------------------------------------------------------------------------
-- 14. The operations numbers for the dashboard. All from the tables. Days follow Lagos time.
-- ---------------------------------------------------------------------------
create or replace function public.admin_ops_summary(p_stuck_hours integer default 24)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_hours integer := greatest(1, least(coalesce(p_stuck_hours, 24), 720));
  v_today date := (timezone('Africa/Lagos', now()))::date;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'requests_today', (select count(*) from public.requests r
                       where (r.created_at at time zone 'Africa/Lagos')::date = v_today),
    'quotes_ready', (select count(*) from public.request_overview o
                     where o.request_status = 'active'
                       and o.mission_status in ('RANKING', 'AWAITING_USER') and o.quotes > 0),
    'inspections_open', (select count(*) from public.inspection_bookings ib
                         where ib.state not in ('COMPLETED', 'WARRANTY', 'CLOSED', 'DECLINED', 'EXPIRED',
                                                'VENDOR_NO_SHOW', 'BUYER_NO_SHOW', 'CANCELLED')),
    'bookings_today', (select count(*) from public.bookings b
                       where (b.created_at at time zone 'Africa/Lagos')::date = v_today),
    'stuck', (select count(*) from public.request_overview o
              where o.is_waiting and o.waiting_since < now() - make_interval(hours => v_hours)),
    'stuck_hours', v_hours,
    'active_vendors', (select count(*) from public.vendor_profiles vp where vp.status::text = 'approved'),
    'leads_live', public.requests_leads_live()
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 15. The inspection funnel, by the day the request or visit was created (Lagos time).
--     A visit counts at every step it reached, from its current state or its history.
-- ---------------------------------------------------------------------------
create or replace function public.admin_inspection_funnel(p_from date default null, p_to date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_to date := coalesce(p_to, (timezone('Africa/Lagos', now()))::date);
  v_from date;
  v_requests bigint;
  v_result jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_from := coalesce(p_from, v_to - 29);
  if v_from > v_to then
    raise exception 'bad_range' using errcode = '22023';
  end if;

  select count(*) into v_requests from public.requests r
  where (r.created_at at time zone 'Africa/Lagos')::date between v_from and v_to;

  with b as (
    select
      greatest(
        public.inspection_state_rank(ib.state),
        coalesce((select max(public.inspection_state_rank(e.to_state))
                  from public.inspection_events e where e.booking_id = ib.id), 0)
      ) as rank,
      (ib.state = 'WARRANTY'
        or ib.warranty_remedy is not null
        or exists (select 1 from public.inspection_events e where e.booking_id = ib.id and e.to_state = 'WARRANTY')
      ) as claim
    from public.inspection_bookings ib
    where (ib.created_at at time zone 'Africa/Lagos')::date between v_from and v_to
  )
  select jsonb_build_object(
    'from', v_from,
    'to', v_to,
    'requests', v_requests,
    'inspections_booked', count(*),
    'paid', count(*) filter (where b.rank >= 4),
    'completed', count(*) filter (where b.rank >= 10),
    'quotes', count(*) filter (where b.rank >= 6),
    'approvals', count(*) filter (where b.rank >= 7),
    'jobs', count(*) filter (where b.rank >= 8),
    'warranty_claims', count(*) filter (where b.claim)
  ) into v_result
  from b;

  return v_result;
end;
$$;

revoke all on function public.admin_nudge_request_vendors(uuid, text) from public, anon;
revoke all on function public.admin_resize_request_search(uuid, text, integer, text) from public, anon;
revoke all on function public.admin_add_request_vendor(uuid, uuid, text) from public, anon;
revoke all on function public.admin_message_request_buyer(uuid, text) from public, anon;
revoke all on function public.admin_cancel_request(uuid, text) from public, anon;
revoke all on function public.admin_reassign_inspection(uuid, uuid, text) from public, anon;
revoke all on function public.admin_close_request_unmet(uuid, text) from public, anon;
revoke all on function public.admin_ops_summary(integer) from public, anon;
revoke all on function public.admin_inspection_funnel(date, date) from public, anon;
grant execute on function public.admin_nudge_request_vendors(uuid, text) to authenticated;
grant execute on function public.admin_resize_request_search(uuid, text, integer, text) to authenticated;
grant execute on function public.admin_add_request_vendor(uuid, uuid, text) to authenticated;
grant execute on function public.admin_message_request_buyer(uuid, text) to authenticated;
grant execute on function public.admin_cancel_request(uuid, text) to authenticated;
grant execute on function public.admin_reassign_inspection(uuid, uuid, text) to authenticated;
grant execute on function public.admin_close_request_unmet(uuid, text) to authenticated;
grant execute on function public.admin_ops_summary(integer) to authenticated;
grant execute on function public.admin_inspection_funnel(date, date) to authenticated;
