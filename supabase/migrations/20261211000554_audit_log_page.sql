-- 554: the Audit log page reads the log in plain parts, a page at a time. It only reads: no row, no retention and nobody's access changes.
-- Why a migration: the old call returns the newest 100 rows, and the system writes about 1,450 a day, so what staff did was out of reach.
-- 1. A small index over the rows a person made (a few hundred), so the Staff view never walks past the system's rows.
-- 2. One call with the filters, 50 entries at a time. Repeated system rows come back as one line for each hour.
-- Down: supabase/rollbacks/20261211000554_audit_log_page.down.sql

create index audit_log_people_idx on public.audit_log (created_at desc, id desc) where (actor ~ '^[0-9a-f]{8}-[0-9a-f]{4}-' or actor like '%@%');

create function public.admin_audit_page(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public set statement_timeout to '20s' as $$
declare
  v_view text := coalesce(p ->> 'view', 'staff');
  v_from timestamptz := coalesce((p ->> 'from')::timestamptz, date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos');
  v_to timestamptz := coalesce((p ->> 'to')::timestamptz, 'infinity');
  v_at timestamptz := coalesce((p ->> 'before_at')::timestamptz, 'infinity');
  v_id uuid := coalesce((p ->> 'before_id')::uuid, 'ffffffff-ffff-ffff-ffff-ffffffffffff');
  v_is text[] := case when jsonb_typeof(p -> 'actions') = 'array' then array(select jsonb_array_elements_text(p -> 'actions')) end;
  v_not text[] := case when jsonb_typeof(p -> 'not_actions') = 'array' then array(select jsonb_array_elements_text(p -> 'not_actions')) end;
  v_record uuid := (p ->> 'record')::uuid;
  v_action text := nullif(btrim(coalesce(p ->> 'action', '')), '');
  v_table text := nullif(btrim(coalesce(p ->> 'table', '')), '');
  v_person text[]; v_q text := nullif(left(btrim(coalesce(p ->> 'q', '')), 80), ''); v_like text; v_said text[]; v_opened text[]; v_ids uuid[] := '{}'; v_rows jsonb; v_people jsonb; v_system integer; v_seen timestamptz; v_floor timestamptz; v_next jsonb;
begin
  if not public.is_admin() then raise exception 'permission_denied' using errcode = '42501'; end if;
  if v_view not in ('staff', 'system', 'all') then raise exception 'bad_view' using errcode = '22023'; end if;
  if p ->> 'person' is not null then
    v_person := array(select (p ->> 'person')::uuid::text union all select u.email::text from auth.users u where u.id = (p ->> 'person')::uuid and u.email is not null);
  end if;
  if v_q is not null then
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    -- The actions whose plain sentence has these words. The page knows the sentences.
    v_said := case when jsonb_typeof(p -> 'said') = 'array' then array(select jsonb_array_elements_text(p -> 'said')) else '{}' end;
    v_opened := case when jsonb_typeof(p -> 'said_opened') = 'array' then array(select jsonb_array_elements_text(p -> 'said_opened')) else '{}' end;
    -- Names, staff emails and the short codes of people, vendors, requests and payments, turned into record numbers.
    v_ids := array(
      (select v.id from public.vendor_profiles v where v.business_name ilike v_like or v.display_name ilike v_like or v.public_code = upper(v_q) limit 200)
      union all (select v.user_id from public.vendor_profiles v where v.business_name ilike v_like or v.display_name ilike v_like or v.public_code = upper(v_q) limit 200)
      union all (select f.id from public.profiles f where f.display_name ilike v_like or f.user_code = upper(v_q) limit 200)
      union all (select u.id from auth.users u join public.user_roles r on r.user_id = u.id and r.role::text like 'admin%' where u.email ilike v_like limit 50)
      union all (select q.id from public.requests q where q.request_ref = upper(v_q) limit 5)
      union all (select y.id from public.payments y where y.tx_ref = v_q or y.provider_ref = v_q limit 5));
  end if;

  -- A week has 10,000 checks or more. One page reads the newest 4,000 and stops at a full hour; the next page goes on from there.
  if v_view <> 'staff' and v_person is null and v_q is null and v_record is null and v_action is null and v_table is null and v_not is null and (v_is is null or 'watchdog_run' = any (v_is)) then
    select min(c.created_at) into v_seen from (select l.created_at from public.audit_log l
       where l.actor = 'system' and l.action in ('watchdog_run', 'watchdog_second_wave') and l.created_at >= v_from and l.created_at < least(v_to, date_trunc('hour', v_at) + interval '1 hour')
       order by l.created_at desc limit 4000) c having count(*) = 4000;
    v_floor := date_trunc('hour', v_seen) + interval '1 hour';
  end if;
  v_seen := greatest(v_from, v_seen);

  with made as (
    -- What a person did.
    select l.id, l.created_at as at, l.created_at as since, 1 as n, l.actor, l.action, l.table_name, l.record_id, l.payload
      from public.audit_log l
     where v_view <> 'system' and (l.actor ~ '^[0-9a-f]{8}-[0-9a-f]{4}-' or l.actor like '%@%')
       and l.created_at >= coalesce(v_floor, v_from) and l.created_at < v_to and (l.created_at, l.id) < (v_at, v_id)
       and (v_record is null or l.record_id = v_record) and (v_person is null or l.actor = any (v_person))
       and (v_is is null or l.action = any (v_is)) and (v_not is null or l.action <> all (v_not))
       and (v_action is null or l.action ilike '%' || v_action || '%') and (v_table is null or l.table_name = v_table)
       and (v_q is null or l.action = any (v_said) or (l.action = 'staff_read' and l.table_name = any (v_opened)) or l.record_id = any (v_ids) or l.actor = any (v_ids::text[]) or l.record_id::text ilike v_like or l.id::text ilike v_like or l.payload::text ilike v_like or l.actor ilike v_like)
     order by l.created_at desc, l.id desc limit 51
  ), often as (
    -- The two things the watchdog writes again and again.
    select l.id, l.created_at, l.action, l.table_name, l.record_id, l.payload,
           l.payload - array['reason', 'source', 'record_ref', 'run_id', 'notified', 'remedied'] as counts
      from public.audit_log l
     where v_view <> 'staff' and v_person is null and l.actor = 'system' and l.action in ('watchdog_run', 'watchdog_second_wave')
       and l.created_at >= v_seen and l.created_at < least(v_to, date_trunc('hour', v_at) + interval '1 hour')
       and (v_record is null or l.record_id = v_record)
       and (v_is is null or l.action = any (v_is)) and (v_not is null or l.action <> all (v_not))
       and (v_action is null or l.action ilike '%' || v_action || '%') and (v_table is null or l.table_name = v_table)
       and (v_q is null or l.action = any (v_said) or l.record_id = any (v_ids) or l.record_id::text ilike v_like or l.id::text ilike v_like or l.payload::text ilike v_like)
  ), marked as (
    -- A run stands alone when its numbers are not those of the run before it, and one of them is not zero.
    select o.*, case when o.action = 'watchdog_run' and o.counts is distinct from lag(o.counts) over (partition by o.action order by o.created_at, o.id)
                then case when exists (select 1 from jsonb_each_text(o.counts) e where e.value ~ '^[1-9]') then o.id end end as alone
      from often o
  ), hours as (
    select (array_agg(m.id order by m.created_at desc, m.id desc))[1] as id, max(m.created_at) as at, min(m.created_at) as since, count(*)::integer as n, m.action, min(m.table_name) as table_name,
           case when count(distinct m.record_id) = 1 then min(m.record_id::text)::uuid end as record_id, count(distinct m.record_id)::integer as records
      from marked m where v_floor is null or m.created_at >= v_floor group by m.action, date_trunc('hour', m.created_at), m.alone
  ), own as (
    -- Everything else the system did.
    select l.id, l.created_at as at, l.created_at as since, 1 as n, l.actor, l.action, l.table_name, l.record_id, l.payload
      from public.audit_log l
     where v_view <> 'staff' and v_person is null and not (l.actor ~ '^[0-9a-f]{8}-[0-9a-f]{4}-' or l.actor like '%@%')
       and not (l.actor = 'system' and l.action in ('watchdog_run', 'watchdog_second_wave'))
       and l.created_at >= coalesce(v_floor, v_from) and l.created_at < v_to and (l.created_at, l.id) < (v_at, v_id)
       and (v_record is null or l.record_id = v_record)
       and (v_is is null or l.action = any (v_is)) and (v_not is null or l.action <> all (v_not))
       and (v_action is null or l.action ilike '%' || v_action || '%') and (v_table is null or l.table_name = v_table)
       and (v_q is null or l.action = any (v_said) or l.record_id = any (v_ids) or l.record_id::text ilike v_like or l.id::text ilike v_like or l.payload::text ilike v_like)
     order by l.created_at desc, l.id desc limit 51
  ), page as (
    select x.*, 1 as records from made x
    union all select x.*, 1 from own x
    union all select * from (select h.id, h.at, h.since, h.n, 'system', h.action, h.table_name, h.record_id, (select a.payload from public.audit_log a where a.id = h.id), h.records
                from hours h where (h.at, h.id) < (v_at, v_id) order by h.at desc, h.id desc limit 51) y
    order by 2 desc, 1 desc limit 51
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'at', g.at, 'since', g.since, 'n', g.n, 'records', g.records, 'action', g.action, 'table', g.table_name, 'record_id', g.record_id, 'payload', g.payload,
           'by', w.kind, 'who', w.name, 'label', s.label, 'unit', s.unit, 'actor', case when g.actor like '%@%' and w.kind <> 'staff' then left(g.actor, 1) || '***@' || split_part(g.actor, '@', 2) else g.actor end)
           order by g.at desc, g.id desc), '[]'::jsonb) into v_rows
    from page g
    left join lateral (select u.id, u.email::text as email from auth.users u
                        where u.id = case when g.actor ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then g.actor::uuid end
                           or (g.actor like '%@%' and u.email = g.actor) limit 1) u on true
    -- The name and the unit of a changed setting, so that 5 kobo does not read as 5.
    left join public.price_settings s on g.action = 'price_changed' and s.key = g.payload ->> 'key'
    -- A staff member by email, a vendor by the name of the business. A buyer is never named here.
    cross join lateral (select case when g.actor !~ '^[0-9a-f]{8}-' and g.actor not like '%@%' then 'system'
                                    when exists (select 1 from public.user_roles r where r.user_id = u.id and r.role::text like 'admin%') then 'staff'
                                    when v.business_name is not null then 'vendor' else 'person' end as kind,
                               case when exists (select 1 from public.user_roles r where r.user_id = u.id and r.role::text like 'admin%') then u.email else v.business_name end as name
                          from (select 1) one left join public.vendor_profiles v on v.user_id = u.id limit 1) w;

  -- Only the first page needs the list of people and the number of hidden system rows.
  if p ->> 'before_at' is null then
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'email', s.email) order by s.email), '[]'::jsonb) into v_people
      from (select distinct u.id, u.email::text as email
              from (select distinct l.actor from public.audit_log l where (l.actor ~ '^[0-9a-f]{8}-[0-9a-f]{4}-' or l.actor like '%@%') and l.created_at >= v_from and l.created_at < v_to) a
              join auth.users u on u.id::text = a.actor or u.email = a.actor
             where exists (select 1 from public.user_roles r where r.user_id = u.id and r.role::text like 'admin%')) s;
    if v_view = 'staff' then
      select count(*) into v_system from (select 1 from public.audit_log l where not (l.actor ~ '^[0-9a-f]{8}-[0-9a-f]{4}-' or l.actor like '%@%') and l.created_at >= v_from and l.created_at < v_to limit 10001) c;
    end if;
  end if;
  if jsonb_array_length(v_rows) > 50 then
    v_rows := v_rows - 50;
    v_next := jsonb_build_object('at', v_rows -> 49 -> 'at', 'id', v_rows -> 49 -> 'id');
  elsif v_floor > v_from then
    v_next := jsonb_build_object('at', v_floor, 'id', '00000000-0000-0000-0000-000000000000');
  end if;
  return jsonb_build_object('rows', v_rows, 'next', v_next, 'people', v_people, 'system', v_system);
end;
$$;
revoke all on function public.admin_audit_page(jsonb) from public, anon;
grant execute on function public.admin_audit_page(jsonb) to authenticated, service_role;

notify pgrst, 'reload schema';
