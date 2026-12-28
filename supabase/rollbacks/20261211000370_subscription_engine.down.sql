-- Down for 20261211000370: rows with the new states become cancelled, and the earlier functions come back.
drop trigger if exists subscriptions_drop_waiting on public.subscriptions;
drop function if exists public.plan_drop_waiting();
update public.subscriptions set status = 'cancelled' where status in ('upgraded', 'ended_by_staff', 'scheduled');
CREATE OR REPLACE FUNCTION public.ensure_plan_assignment(p_user_id uuid, p_mode text)
 RETURNS subscriptions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sub public.subscriptions;
  v_plan_id text;
  v_version integer;
  v_period integer := 30;
begin
  if p_user_id is null then
    raise exception 'user_required' using errcode = '22023';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'mode_invalid' using errcode = '22023';
  end if;

  select * into v_sub
    from public.subscriptions s
   where s.user_id = p_user_id
     and s.mode = p_mode
     and s.status = 'active'
     and s.starts_at <= timezone('utc', now())
     and s.ends_at > timezone('utc', now())
   order by s.starts_at desc
   limit 1
   for update;

  if found then
    return v_sub;
  end if;

  select p.id, pv.version, pv.period_days
    into v_plan_id, v_version, v_period
    from public.plans p
    join public.plan_versions pv on pv.plan_id = p.id
   where p.audience = p_mode
     and p.disabled = false
     and p.slug = case when p_mode = 'buyer' then 'buyer_free' else 'vendor_free' end
   order by pv.version desc
   limit 1;

  if v_plan_id is null then
    raise exception 'plan_catalogue_missing' using errcode = 'P0001';
  end if;

  insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
  values (
    p_user_id,
    v_plan_id,
    v_version,
    p_mode,
    timezone('utc', now()),
    timezone('utc', now()) + make_interval(days => coalesce(v_period, 30)),
    'active'
  )
  returning * into v_sub;

  return v_sub;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.usage_count_for_meter(p_user_id uuid, p_mode text, p_usage_type text, p_period_start timestamp with time zone DEFAULT date_trunc('month'::text, timezone('utc'::text, now())))
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select count(*)::integer
    from public.usage_events u
   where u.user_id = p_user_id
     and coalesce(u.mode, p_mode) = p_mode
     and u.type = p_usage_type
     and u.created_at >= p_period_start;
$function$
;
CREATE OR REPLACE FUNCTION public.plan_limits_for_subscription(p_sub subscriptions)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_limits jsonb;
begin
  select pv.limits into v_limits
    from public.plan_versions pv
   where pv.plan_id = p_sub.plan_id and pv.version = p_sub.version;

  if v_limits is null then
    select pv.limits into v_limits
      from public.plan_versions pv
     where pv.plan_id = p_sub.plan_id
     order by pv.version desc
     limit 1;
  end if;

  return coalesce(v_limits, '{}'::jsonb);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.service_assign_plan_on_purchase(p_user_id uuid, p_mode text, p_plan_slug text, p_days integer, p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_plan_id   text;
  v_version   integer;
  v_plan_name text;
  v_period    integer;
  v_starts    timestamptz := timezone('utc', now());
  v_ends      timestamptz;
  v_sub_id    uuid;
begin
  select p.id, pv.version, p.name, coalesce(pv.period_days, p_days)
    into v_plan_id, v_version, v_plan_name, v_period
    from public.plans p
    join public.plan_versions pv on pv.plan_id = p.id
   where p.slug = p_plan_slug
     and p.disabled = false
   order by pv.version desc
   limit 1;

  if v_plan_id is null then
    raise exception 'plan_not_found:%', p_plan_slug using errcode = 'P0002';
  end if;

  v_ends := v_starts + make_interval(days => coalesce(v_period, 30));

  -- Cancel any active subscription for this mode.
  update public.subscriptions
     set status = 'cancelled', ends_at = v_starts, updated_at = timezone('utc', now())
   where user_id = p_user_id and mode = p_mode and status = 'active';

  insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
  values (p_user_id, v_plan_id, v_version, p_mode, v_starts, v_ends, 'active')
  returning id into v_sub_id;

  return jsonb_build_object(
    'ok', true,
    'subscription_id', v_sub_id,
    'plan_id',   v_plan_id,
    'plan_name', v_plan_name,
    'ends_at',   v_ends
  );
end;
$function$
;
drop function if exists public.plan_apply(uuid, text, integer, jsonb, uuid);
drop function if exists public.plan_paid_until(uuid, text);
drop function if exists public.plan_rank(text);
drop index if exists public.subscriptions_payment_once;
alter table public.subscriptions drop constraint if exists subscriptions_status_check;
alter table public.subscriptions add constraint subscriptions_status_check check (status in ('active', 'expired', 'cancelled'));
alter table public.subscriptions drop column if exists term_months, drop column if exists price_paid_minor,
  drop column if exists term_value_minor, drop column if exists discount_minor, drop column if exists upgrade_credit_minor,
  drop column if exists payment_id, drop column if exists replaced_id, drop column if exists allowance_from,
  drop column if exists ended_reason, drop column if exists ended_by;
notify pgrst, 'reload schema';
