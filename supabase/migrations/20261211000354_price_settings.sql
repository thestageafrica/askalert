-- Pricing settings (part 1): prices a super admin can change, within bounds, with a reason. A change applies to new
-- charges only: every ledger row already holds the amount it was charged. Plan allowances are written as a new plan
-- version, so running periods keep theirs. Down: supabase/rollbacks/20261211000354_price_settings.down.sql

create table if not exists public.price_settings (
  key         text primary key,
  value_minor integer not null,
  min_minor   integer not null,
  max_minor   integer not null,
  updated_by  uuid,
  updated_at  timestamptz not null default timezone('utc', now()),
  check (value_minor between min_minor and max_minor)
);
create table if not exists public.price_changes (
  id         bigint generated always as identity primary key,
  key        text not null,
  old_value  text,
  new_value  text not null,
  reason     text not null,
  changed_by uuid,
  created_at timestamptz not null default timezone('utc', now())
);
do $$
declare t text;
begin
  foreach t in array array['price_settings', 'price_changes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('create policy %I on public.%I to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end $$;

insert into public.price_settings (key, value_minor, min_minor, max_minor) values
  ('buyer_extra_request', 20000, 0, 1000000),
  ('lead_everyday', 20000, 0, 1000000),
  ('lead_home_trades', 50000, 0, 1000000),
  ('lead_larger_jobs', 100000, 0, 1000000),
  ('welcome_credit', 100000, 0, 2000000)
on conflict (key) do nothing;

create or replace function public.price_of(p_key text)
returns integer language sql stable security definer set search_path = public as $$
  select value_minor from public.price_settings where key = p_key;
$$;
revoke all on function public.price_of(text) from public, anon, authenticated;

create or replace function public.plan_requests(p_plan_id text)
returns integer language sql stable security definer set search_path = public as $$
  select (limits->>'requestsPerMonth')::integer from public.plan_versions where plan_id = p_plan_id order by version desc limit 1;
$$;
revoke all on function public.plan_requests(text) from public, anon, authenticated;

-- What the public plans page may show. Public information only.
create or replace function public.public_prices()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'buyer_extra_request_minor', public.price_of('buyer_extra_request'),
    'buyer_free_requests', public.plan_requests('plan_buyer_free'),
    'buyer_starter_requests', public.plan_requests('plan_buyer_starter'),
    'buyer_starter_price_minor', (select price_minor from public.plan_versions where plan_id = 'plan_buyer_starter' order by version desc limit 1));
$$;
revoke all on function public.public_prices() from public;
grant execute on function public.public_prices() to anon, authenticated, service_role;

create or replace function public.admin_get_pricing()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_fields jsonb;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select jsonb_agg(f) into v_fields from (
    select jsonb_build_object('key', s.key, 'value', s.value_minor, 'min', s.min_minor, 'max', s.max_minor,
             'changed_by', (select split_part(u.email, '@', 1) from auth.users u where u.id = s.updated_by), 'changed_at', case when s.updated_by is not null then s.updated_at end) as f
      from public.price_settings s
    union all
    select jsonb_build_object('key', a.key, 'value', public.plan_requests(a.plan_id), 'min', a.lo, 'max', a.hi,
             'changed_by', (select split_part(u.email, '@', 1) from public.price_changes c join auth.users u on u.id = c.changed_by where c.key = a.key order by c.id desc limit 1),
             'changed_at', (select c.created_at from public.price_changes c where c.key = a.key order by c.id desc limit 1))
      from (values ('buyer_free_requests', 'plan_buyer_free', 0, 100), ('buyer_starter_requests', 'plan_buyer_starter', 1, 500)) as a(key, plan_id, lo, hi)
  ) x;
  return jsonb_build_object('fields', v_fields,
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'key', h.key, 'old', h.old_value, 'new', h.new_value, 'reason', h.reason,
        'by', (select split_part(u.email, '@', 1) from auth.users u where u.id = h.changed_by), 'at', h.created_at) order by h.id desc)
      from (select * from public.price_changes order by id desc limit 100) h), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_get_pricing() from public, anon;
grant execute on function public.admin_get_pricing() to authenticated, service_role;

create or replace function public.price_record_change(p_key text, p_old text, p_new text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  insert into public.price_changes (key, old_value, new_value, reason, changed_by)
  values (p_key, p_old, p_new, p_reason, auth.uid()) returning id into v_id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'price_changed', 'price_settings', null, jsonb_build_object('key', p_key, 'old', p_old, 'new', p_new, 'reason', p_reason));
  begin
    perform public.notify_admins('system', 'A price setting was changed', 'Open Pricing to see what changed and why.',
      'price', p_key, '/admin/pricing/', 'price_change:' || v_id::text, 'all', null, 'admin_super');
  exception when others then
    perform public.ops_alert('price_notice', sqlstate);
  end;
end;
$$;
revoke all on function public.price_record_change(text, text, text, text) from public, anon, authenticated;

create or replace function public.admin_save_price(p_key text, p_value integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
  s public.price_settings; v public.plan_versions; v_plan text; v_old integer; v_min integer; v_max integer;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if length(v_reason) < 10 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  v_plan := case p_key when 'buyer_free_requests' then 'plan_buyer_free' when 'buyer_starter_requests' then 'plan_buyer_starter' end;
  if v_plan is not null then
    perform pg_advisory_xact_lock(hashtext('price:' || p_key));
    select * into v from public.plan_versions where plan_id = v_plan order by version desc limit 1;
    v_old := (v.limits->>'requestsPerMonth')::integer;
    v_min := case p_key when 'buyer_free_requests' then 0 else 1 end;
    v_max := case p_key when 'buyer_free_requests' then 100 else 500 end;
  else
    select * into s from public.price_settings where key = p_key for update;
    if s.key is null then
      raise exception 'price_unknown' using errcode = '22023';
    end if;
    v_old := s.value_minor; v_min := s.min_minor; v_max := s.max_minor;
  end if;
  if p_value is null or p_value not between v_min and v_max or (v_plan is null and p_value % 100 <> 0) then
    raise exception 'out_of_bounds: % to %', v_min, v_max using errcode = '22023';
  end if;
  if p_value = v_old then
    return jsonb_build_object('ok', true, 'changed', false);
  end if;
  if v_plan is null then
    update public.price_settings set value_minor = p_value, updated_by = auth.uid(), updated_at = timezone('utc', now()) where key = p_key;
  else
    insert into public.plan_versions (plan_id, version, price_minor, currency, period_days, limits, features, change_note)
    values (v_plan, v.version + 1, v.price_minor, v.currency, v.period_days, v.limits || jsonb_build_object('requestsPerMonth', p_value),
      case when v.features ? 'summary' then v.features || jsonb_build_object('summary', regexp_replace(v.features->>'summary', '\d+ requests', p_value || ' requests'))
           else v.features end, v_reason);
  end if;
  perform public.price_record_change(p_key, v_old::text, p_value::text, v_reason);
  return jsonb_build_object('ok', true, 'changed', true);
end;
$$;
revoke all on function public.admin_save_price(text, integer, text) from public, anon;
grant execute on function public.admin_save_price(text, integer, text) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.entitlement_credit_cost(p_action text)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_costs jsonb;
  v_val integer;
begin
  -- An extra buyer request costs what the Pricing page says.
  if p_action = 'create_request' then
    return coalesce(public.price_of('buyer_extra_request'), 0);
  end if;
  select value into v_costs from public.app_settings where key = 'entitlement_credit_costs';
  v_val := nullif(v_costs ->> p_action, '')::integer;
  return greatest(coalesce(v_val, 0), 0);
end;
$function$;

notify pgrst, 'reload schema';
