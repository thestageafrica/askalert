-- The admin dashboard: one small table of numbers per day, filled by two scheduled jobs, and one function that reads it.
-- Opening the page never reads the big tables. No names, numbers or message text are stored here, only counts and kobo totals.
-- Money figures go to finance and the super admin only.
-- Down: supabase/rollbacks/20261211000526_admin_dashboard.down.sql

-- The jobs read a day at a time, so each source needs to be found by its date.
create index if not exists requests_created_idx on public.requests (created_at);
create index if not exists quotes_created_idx on public.quotes (created_at);
create index if not exists bookings_created_idx on public.bookings (created_at);
create index if not exists bookings_completed_idx on public.bookings (completed_at) where completed_at is not null;
create index if not exists profiles_created_idx on public.profiles (created_at);
create index if not exists payments_paid_at_idx on public.payments (paid_at) where paid_at is not null;
create index if not exists refunds_created_idx on public.refunds (created_at);
create index if not exists whatsapp_identities_open_idx on public.whatsapp_identities (last_inbound_at) where user_id is not null;

create table public.dashboard_days (
  day date not null,
  metric text not null,
  dim text not null default '',
  value bigint not null,
  samples integer[],
  primary key (day, metric, dim)
);
comment on table public.dashboard_days is 'Counts per Lagos day for the admin dashboard. samples holds the minutes to the first quote, so a median over any range is exact.';
create table public.dashboard_runs (
  id text primary key check (id in ('today', 'history')),
  finished_at timestamptz not null,
  took_ms integer not null
);
alter table public.dashboard_days enable row level security;
alter table public.dashboard_runs enable row level security;
revoke all on public.dashboard_days, public.dashboard_runs from anon, authenticated;
create policy dashboard_days_service on public.dashboard_days to service_role using (true) with check (true);
create policy dashboard_runs_service on public.dashboard_runs to service_role using (true) with check (true);

-- Counts the days from p_from to p_to again. The funnel belongs to the day the request was made, so an old day can still grow.
create function public.dashboard_count_days(p_from date, p_to date)
returns void language plpgsql security definer set search_path = public as $$
declare v_from timestamptz := p_from::timestamp at time zone 'Africa/Lagos'; v_to timestamptz := (p_to + 1)::timestamp at time zone 'Africa/Lagos';
begin
  delete from public.dashboard_days where day between p_from and p_to
     and metric in ('buyers', 'vendors', 'requests', 'quotes', 'bookings', 'completed', 'category', 'area', 'quoted', 'booked', 'done', 'first_quote', 'booking_value', 'fees', 'refunds');
  insert into public.dashboard_days (day, metric, dim, value, samples)
  with asked as materialized (
    select r.id, (r.created_at at time zone 'Africa/Lagos')::date as day, coalesce(r.category_slug, '') as category, coalesce(r.area_slug, '') as area, r.created_at,
           (select min(q.created_at) from public.quotes q where q.request_id = r.id and q.status <> 'draft') as quoted_at
      from public.requests r where r.created_at >= v_from and r.created_at < v_to and r.status::text <> 'draft'
  ), sold as materialized (
    -- A booking is never older than its request.
    select m.request_id, bool_or(b.status::text = 'completed') as done
      from public.bookings b join public.missions m on m.id = b.mission_id where b.created_at >= v_from and m.request_id is not null group by 1
  ), flow as materialized (
    select a.*, s.request_id is not null as booked, coalesce(s.done, false) as done from asked a left join sold s on s.request_id = a.id
  )
  select (p.created_at at time zone 'Africa/Lagos')::date, 'buyers', '', count(*), null::integer[] from public.profiles p
   where p.created_at >= v_from and p.created_at < v_to and not exists (select 1 from public.vendor_profiles v where v.user_id = p.id)
     and not exists (select 1 from public.user_roles u where u.user_id = p.id and u.role like 'admin\_%') group by 1
  union all
  select (v.created_at at time zone 'Africa/Lagos')::date, 'vendors', '', count(*), null from public.vendor_profiles v where v.created_at >= v_from and v.created_at < v_to group by 1
  union all
  select (q.created_at at time zone 'Africa/Lagos')::date, 'quotes', '', count(*), null from public.quotes q where q.created_at >= v_from and q.created_at < v_to and q.status <> 'draft' group by 1
  union all
  select (b.created_at at time zone 'Africa/Lagos')::date, k.metric, '', case k.metric when 'bookings' then count(*) else coalesce(sum(b.total_minor), 0) end, null
    from public.bookings b cross join (values ('bookings'), ('booking_value')) k(metric) where b.created_at >= v_from and b.created_at < v_to group by 1, 2
  union all
  select (b.completed_at at time zone 'Africa/Lagos')::date, 'completed', '', count(*), null from public.bookings b
   where b.completed_at >= v_from and b.completed_at < v_to and b.status::text = 'completed' group by 1
  union all
  select (y.paid_at at time zone 'Africa/Lagos')::date, 'fees', '', sum(coalesce(y.commission_minor, 0)::bigint + coalesce(y.staged_payment_fee_minor, 0)), null
    from public.payments y where y.paid_at >= v_from and y.paid_at < v_to group by 1
  union all
  select (r.created_at at time zone 'Africa/Lagos')::date, 'refunds', '', sum(r.amount_minor), null from public.refunds r
   where r.created_at >= v_from and r.created_at < v_to and r.status <> 'failed' group by 1
  union all select day, 'requests', '', count(*), null from flow group by 1
  union all select day, 'category', category, count(*), null from flow group by 1, 3
  union all select day, 'area', area, count(*), null from flow group by 1, 3
  -- Each step counts the ones further on too, so a step is never larger than the one before it.
  union all select day, 'quoted', '', count(*), null from flow where quoted_at is not null or booked group by 1
  union all select day, 'booked', '', count(*), null from flow where booked group by 1
  union all select day, 'done', '', count(*), null from flow where done group by 1
  union all select day, 'first_quote', '', count(*), array_agg(greatest(floor(extract(epoch from quoted_at - created_at) / 60), 0)::integer) from flow where quoted_at is not null group by 1;
end;
$$;
revoke all on function public.dashboard_count_days(date, date) from public, anon, authenticated;

-- 'today' runs each hour. 'history' runs once, just after midnight in Lagos.
create function public.dashboard_refresh(p_what text)
returns void language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'Africa/Lagos')::date; v_start timestamptz := clock_timestamp();
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  if p_what is null or p_what not in ('today', 'history') then raise exception 'invalid_range' using errcode = '22023'; end if;
  if not pg_try_advisory_xact_lock(hashtext('dashboard_refresh')) then return; end if;
  if p_what = 'history' then
    perform public.dashboard_count_days(v_today - 60, v_today - 1);
  else
    perform public.dashboard_count_days(v_today, v_today);
    -- These are how things stand now. Past days keep the last number they had.
    delete from public.dashboard_days where day = v_today and metric in ('active_vendors', 'waiting_vendors', 'windows') or metric in ('waiting', 'approved');
    insert into public.dashboard_days (day, metric, dim, value)
    select v_today, 'active_vendors', '', count(*) from public.vendor_profiles where status::text = 'approved'
    union all select v_today, 'waiting_vendors', '', count(*) from public.vendor_profiles where status::text = 'pending_review'
    union all select v_today, 'windows', '', count(distinct user_id) from public.whatsapp_identities where user_id is not null
    union all select v_today, 'waiting', w.category_slug, count(*) from public.supply_waiting() w where w.category_slug is not null group by w.category_slug;
    insert into public.dashboard_days (day, metric, dim, value)
    select v_today, 'approved', d.dim, (select count(*) from public.vendor_profiles v where v.status::text = 'approved' and d.dim = any (v.category_slugs))
      from public.dashboard_days d where d.day = v_today and d.metric = 'waiting';
  end if;
  insert into public.dashboard_runs (id, finished_at, took_ms) values (p_what, clock_timestamp(), (extract(epoch from clock_timestamp() - v_start) * 1000)::integer)
  on conflict (id) do update set finished_at = excluded.finished_at, took_ms = excluded.took_ms;
end;
$$;
revoke all on function public.dashboard_refresh(text) from public, anon, authenticated;
grant execute on function public.dashboard_refresh(text) to service_role;

-- What the page reads. The range is in Lagos days. The period before is the same number of days just before it.
create function public.admin_dashboard(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_desk boolean := public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  v_money boolean := public.has_admin_role(array['admin_super', 'admin_finance']);
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_to date := least(coalesce(p_to, v_today), v_today); v_from date := coalesce(p_from, v_to - 6); v_before date; v_ending timestamptz; v_open integer; v_all integer; v_r jsonb;
  v_flows text[] := '{}';
begin
  if not (v_desk or v_money) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if v_from > v_to or v_to - v_from > 365 then raise exception 'invalid_range' using errcode = '22023'; end if;
  v_before := v_from - (v_to - v_from + 1);
  if v_desk then v_flows := v_flows || array['buyers', 'vendors', 'requests', 'quotes', 'bookings', 'completed', 'quoted', 'booked', 'done']; end if;
  if v_money then v_flows := v_flows || array['booking_value', 'fees', 'refunds']; end if;

  select jsonb_build_object('from', v_from, 'to', v_to, 'before_from', v_before, 'today', v_today,
           'updated_at', (select finished_at from public.dashboard_runs where id = 'today'), 'history_at', (select finished_at from public.dashboard_runs where id = 'history'),
           'totals', coalesce(jsonb_object_agg(t.metric, jsonb_build_object('now', t.n, 'before', t.b, 'days', t.days)), '{}'::jsonb))
    into v_r
    from (select m.metric, coalesce(sum(d.value) filter (where d.day >= v_from), 0) as n, coalesce(sum(d.value) filter (where d.day < v_from), 0) as b,
                 coalesce(jsonb_object_agg(d.day, d.value) filter (where d.day >= v_from), '{}'::jsonb) as days
            from unnest(v_flows) m(metric) left join public.dashboard_days d on d.metric = m.metric and d.dim = '' and d.day between v_before and v_to group by m.metric) t;

  if v_desk then
    -- Standing numbers: the last one in each period. Nothing is made up for days before counting began.
    v_r := jsonb_set(v_r, '{totals}', (v_r -> 'totals') || (
      select jsonb_object_agg(m.metric, jsonb_build_object(
               'now', (select d.value from public.dashboard_days d where d.metric = m.metric and d.dim = '' and d.day between v_from and v_to order by d.day desc limit 1),
               'before', (select d.value from public.dashboard_days d where d.metric = m.metric and d.dim = '' and d.day between v_before and v_from - 1 order by d.day desc limit 1),
               'days', (select coalesce(jsonb_object_agg(d.day, d.value), '{}'::jsonb) from public.dashboard_days d where d.metric = m.metric and d.dim = '' and d.day between v_from and v_to)))
        from (values ('active_vendors'), ('waiting_vendors')) m(metric)));
    select count(distinct w.user_id) filter (where w.last_inbound_at > now() - interval '24 hours'),
           count(distinct w.user_id) filter (where w.last_inbound_at <= now() - interval '24 hours' + make_interval(hours => public.usage_setting('window_ending_hours', 3)))
      into v_open, v_all from public.whatsapp_identities w where w.user_id is not null and w.last_inbound_at > now() - interval '24 hours';
    v_r := v_r || jsonb_build_object(
      'categories', (select coalesce(jsonb_agg(jsonb_build_object('slug', x.dim, 'n', x.n) order by x.n desc, x.dim), '[]'::jsonb)
         from (select d.dim, sum(d.value) as n from public.dashboard_days d where d.metric = 'category' and d.day between v_from and v_to group by 1) x),
      'areas', (select coalesce(jsonb_agg(jsonb_build_object('slug', x.dim, 'n', x.n) order by x.n desc, x.dim), '[]'::jsonb)
         from (select d.dim, sum(d.value) as n from public.dashboard_days d where d.metric = 'area' and d.day between v_from and v_to group by 1) x),
      'first_quote', (select jsonb_build_object(
           'now', percentile_cont(0.5) within group (order by s.m) filter (where d.day >= v_from), 'before', percentile_cont(0.5) within group (order by s.m) filter (where d.day < v_from))
         from public.dashboard_days d cross join lateral unnest(d.samples) s(m) where d.metric = 'first_quote' and d.day between v_before and v_to),
      'waiting', (select coalesce(jsonb_agg(jsonb_build_object('slug', w.dim, 'n', w.value, 'vendors', coalesce(a.value, 0)) order by w.value desc, w.dim), '[]'::jsonb)
         from public.dashboard_days w left join public.dashboard_days a on a.day = w.day and a.metric = 'approved' and a.dim = w.dim where w.metric = 'waiting' and w.day >= v_today - 1),
      'window', jsonb_build_object('open', v_open, 'ending', v_all, 'ending_hours', public.usage_setting('window_ending_hours', 3),
         'closed', greatest(coalesce((select d.value from public.dashboard_days d where d.metric = 'windows' and d.dim = '' order by d.day desc limit 1), 0) - v_open, 0),
         'taps', (select count(*) from public.whatsapp_window_taps t where t.action = 'opened' and t.created_at >= v_today::timestamp at time zone 'Africa/Lagos')));
  end if;

  -- Work waiting for a person, counted now. Each is found by a small index.
  v_r := v_r || jsonb_build_object('attention', case when v_desk then jsonb_build_object(
      'vendors', (select count(*) from public.vendor_profiles p where p.status::text = 'pending_review'),
      'media', (select count(*) from public.chat_attachments a where a.status in ('review', 'not_scanned') and a.message_id is not null and a.removed_at is null)
             + (select count(*) from public.message_media m where m.check_status in ('review', 'not_scanned') and m.status = 'stored')
             + (select count(*) from public.vendor_portfolio i where i.status in ('review', 'not_scanned') and i.removed_at is null),
      'disputes', (select count(*) from public.claims c where c.kind = 'dispute' and c.status in ('open', 'under_review')),
      'refund_requests', (select count(*) from public.refund_requests q where q.status = 'pending'),
      'health', (select count(*) from public.health_states h where h.state = 'red'),
      'templates', (select count(*) from public.whatsapp_templates t where t.status in ('rejected', 'paused', 'disabled'))) else '{}'::jsonb end
    || jsonb_build_object(
      'refunds', (select count(*) from public.refunds r where r.status = 'processing'),
      'payouts', (select count(*) from public.payouts p where p.status = 'pending' and p.frozen)));
  return v_r;
end;
$$;
revoke all on function public.admin_dashboard(date, date) from public, anon;
grant execute on function public.admin_dashboard(date, date) to authenticated, service_role;

-- The first fill, so the page is not empty until the jobs run.
select public.dashboard_refresh('today');
select public.dashboard_count_days((now() at time zone 'Africa/Lagos')::date - 60, (now() at time zone 'Africa/Lagos')::date - 1);

do $$ begin
  perform cron.schedule('askalert-dashboard-today', '7 * * * *', $job$select public.dashboard_refresh('today');$job$);
  perform cron.schedule('askalert-dashboard-history', '40 23 * * *', $job$select public.dashboard_refresh('history');$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end $$;

notify pgrst, 'reload schema';
