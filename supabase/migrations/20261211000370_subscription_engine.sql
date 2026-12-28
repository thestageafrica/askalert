-- Plans and credits, part 2: one subscription record per purchase with the price paid; buying again extends, a higher
-- plan upgrades at once, a lower one waits for the term to end; allowances still reset each calendar month.
-- Existing rows keep their dates, allowances and balances: only the new columns are filled in.
-- Down: supabase/rollbacks/20261211000370_subscription_engine.down.sql

alter table public.subscriptions add column if not exists term_months integer;
alter table public.subscriptions add column if not exists price_paid_minor integer;
alter table public.subscriptions add column if not exists term_value_minor integer;
alter table public.subscriptions add column if not exists discount_minor integer not null default 0;
alter table public.subscriptions add column if not exists upgrade_credit_minor integer not null default 0;
alter table public.subscriptions add column if not exists payment_id uuid;
alter table public.subscriptions add column if not exists replaced_id uuid;
alter table public.subscriptions add column if not exists allowance_from timestamptz;
alter table public.subscriptions add column if not exists ended_reason text;
alter table public.subscriptions add column if not exists ended_by uuid;
alter table public.subscriptions drop constraint if exists subscriptions_status_check;
alter table public.subscriptions add constraint subscriptions_status_check
  check (status in ('active', 'expired', 'cancelled', 'upgraded', 'ended_by_staff', 'scheduled'));
create unique index if not exists subscriptions_payment_once on public.subscriptions (payment_id) where payment_id is not null;

-- Paid rows bought before this: link each to the payment made at the same moment.
with m as (
  select distinct on (s.id) s.id as sub_id, p.id as payment_id, p.amount_minor, p.net_minor
    from public.subscriptions s
    join public.payments p on p.buyer_user_id = s.user_id and p.status in ('paid', 'partially_refunded')
     and p.purpose = case when s.mode = 'vendor' then 'vendor_pro' else 'buyer_starter' end
     and abs(extract(epoch from (p.paid_at - s.starts_at))) < 300
   where s.plan_id not in ('plan_buyer_free', 'plan_vendor_free')
   order by s.id, abs(extract(epoch from (p.paid_at - s.starts_at)))
), once as (select distinct on (payment_id) * from m order by payment_id, sub_id)
update public.subscriptions s set payment_id = once.payment_id, term_months = 1,
  price_paid_minor = once.amount_minor, term_value_minor = coalesce(once.net_minor, once.amount_minor)
  from once where s.id = once.sub_id;

create or replace function public.plan_rank(p_plan_id text)
returns integer language sql stable security definer set search_path = public as $$
  select ladder_rank from public.plans where id = p_plan_id;
$$;
revoke all on function public.plan_rank(text) from public, anon, authenticated;

-- The end of everything already paid for on one side, renewals waiting included.
create or replace function public.plan_paid_until(p_user uuid, p_mode text)
returns timestamptz language sql stable security definer set search_path = public as $$
  select max(ends_at) from public.subscriptions
   where user_id = p_user and mode = p_mode and status in ('active', 'scheduled') and plan_id not in ('plan_buyer_free', 'plan_vendor_free');
$$;
revoke all on function public.plan_paid_until(uuid, text) from public, anon, authenticated;

create or replace function public.ensure_plan_assignment(p_user_id uuid, p_mode text)
returns public.subscriptions language plpgsql security definer set search_path = public as $$
declare
  v_sub public.subscriptions;
  v_plan_id text; v_version integer; v_period integer := 30;
  v_now timestamptz := timezone('utc', now());
  v_grace interval := make_interval(days => coalesce(public.plan_setting('grace_days'), 0));
begin
  if p_user_id is null then raise exception 'user_required' using errcode = '22023'; end if;
  if p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;

  -- A renewal or downgrade whose day has come takes over.
  if exists (select 1 from public.subscriptions where user_id = p_user_id and mode = p_mode and status = 'scheduled' and starts_at <= v_now) then
    update public.subscriptions set status = 'expired' where user_id = p_user_id and mode = p_mode and status = 'active';
    update public.subscriptions set status = case when ends_at > v_now then 'active' else 'expired' end
     where user_id = p_user_id and mode = p_mode and status = 'scheduled' and starts_at <= v_now;
  end if;

  select * into v_sub from public.subscriptions s
   where s.user_id = p_user_id and s.mode = p_mode and s.status = 'active' and s.starts_at <= v_now
     and s.ends_at + case when s.plan_id in ('plan_buyer_free', 'plan_vendor_free') then interval '0' else v_grace end > v_now
   order by s.starts_at desc limit 1 for update;
  if found then return v_sub; end if;

  update public.subscriptions set status = 'expired' where user_id = p_user_id and mode = p_mode and status = 'active' and ends_at <= v_now;

  select p.id, pv.version, pv.period_days into v_plan_id, v_version, v_period
    from public.plans p join public.plan_versions pv on pv.plan_id = p.id
   where p.id = 'plan_' || p_mode || '_free'
   order by pv.version desc limit 1;
  if v_plan_id is null then raise exception 'plan_catalogue_missing' using errcode = 'P0001'; end if;
  insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
  values (p_user_id, v_plan_id, v_version, p_mode, v_now, v_now + make_interval(days => coalesce(v_period, 30)), 'active')
  returning * into v_sub;
  return v_sub;
end;
$$;
revoke all on function public.ensure_plan_assignment(uuid, text) from public, anon;
grant execute on function public.ensure_plan_assignment(uuid, text) to authenticated, service_role;

-- Monthly counts start again from the day of an upgrade.
create or replace function public.usage_count_for_meter(p_user_id uuid, p_mode text, p_usage_type text,
  p_period_start timestamptz default date_trunc('month', timezone('utc', now())))
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::integer from public.usage_events u
   where u.user_id = p_user_id and coalesce(u.mode, p_mode) = p_mode and u.type = p_usage_type
     and u.created_at >= greatest(p_period_start, coalesce((select max(s.allowance_from) from public.subscriptions s
           where s.user_id = p_user_id and s.mode = p_mode and s.status = 'active'), p_period_start));
$$;
revoke all on function public.usage_count_for_meter(uuid, text, text, timestamptz) from public, anon, authenticated;

-- With the rollover setting on, what was not used last month is added to this month for a plan held all of last month.
create or replace function public.plan_limits_for_subscription(p_sub public.subscriptions)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_limits jsonb; v_key text; v_type text; v_left integer;
  v_month timestamptz := date_trunc('month', timezone('utc', now()));
begin
  select pv.limits into v_limits from public.plan_versions pv where pv.plan_id = p_sub.plan_id and pv.version = p_sub.version;
  if v_limits is null then
    select pv.limits into v_limits from public.plan_versions pv where pv.plan_id = p_sub.plan_id order by pv.version desc limit 1;
  end if;
  v_limits := coalesce(v_limits, '{}'::jsonb);
  if coalesce(public.plan_setting('rollover'), 0) = 1 and p_sub.starts_at <= v_month - interval '1 month' then
    v_key := case p_sub.mode when 'vendor' then 'leadAlertsPerMonth' else 'requestsPerMonth' end;
    v_type := case p_sub.mode when 'vendor' then 'lead_alert' else 'request' end;
    if v_limits ? v_key then
      select greatest((v_limits ->> v_key)::integer - count(*)::integer, 0) into v_left from public.usage_events u
       where u.user_id = p_sub.user_id and u.mode = p_sub.mode and u.type = v_type and u.created_at >= v_month - interval '1 month' and u.created_at < v_month;
      v_limits := v_limits || jsonb_build_object(v_key, (v_limits ->> v_key)::integer + v_left);
    end if;
  end if;
  return v_limits;
end;
$$;
revoke all on function public.plan_limits_for_subscription(public.subscriptions) from public, anon;

-- The one place a bought plan is applied. p_money carries the breakdown the buyer paid.
create or replace function public.plan_apply(p_user uuid, p_plan_id text, p_months integer, p_money jsonb, p_payment uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_now timestamptz := timezone('utc', now());
  p public.plans; v_version integer; cur public.subscriptions; v_done public.subscriptions;
  v_starts timestamptz; v_status text := 'active'; v_replaced uuid; v_from timestamptz; v_id uuid; v_ends timestamptz;
begin
  select * into p from public.plans where id = p_plan_id;
  if p.id is null then raise exception 'plan_not_found:%', p_plan_id using errcode = 'P0002'; end if;
  perform pg_advisory_xact_lock(hashtext('plan:' || p_user::text || ':' || p.audience));
  -- A payment is applied once, however often the provider calls.
  if p_payment is not null then
    select * into v_done from public.subscriptions where payment_id = p_payment;
    if v_done.id is not null then
      return jsonb_build_object('ok', true, 'idempotent', true, 'subscription_id', v_done.id, 'plan_id', v_done.plan_id, 'plan_name', p.name, 'ends_at', v_done.ends_at);
    end if;
  end if;
  select version into v_version from public.plan_versions where plan_id = p.id order by version desc limit 1;
  cur := public.ensure_plan_assignment(p_user, p.audience);
  v_starts := v_now;
  if public.plan_is_free(cur.plan_id) then
    update public.subscriptions set status = 'cancelled', ends_at = v_now where id = cur.id;
    v_replaced := cur.id;
  elsif p.ladder_rank > public.plan_rank(cur.plan_id) then
    update public.subscriptions set status = 'upgraded', ends_at = case when status = 'active' then least(ends_at, v_now) else ends_at end, ended_reason = 'upgraded'
     where user_id = p_user and mode = p.audience and status in ('active', 'scheduled') and plan_id not in ('plan_buyer_free', 'plan_vendor_free');
    v_replaced := cur.id;
    v_from := v_now;
  else
    -- Same plan, or a lower one: it starts when what is already paid for ends.
    v_starts := greatest(public.plan_paid_until(p_user, p.audience), v_now);
    v_status := case when v_starts > v_now then 'scheduled' else 'active' end;
    if v_status = 'active' then update public.subscriptions set status = 'expired' where id = cur.id; end if;
    v_replaced := cur.id;
  end if;
  v_ends := v_starts + make_interval(months => p_months);
  insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status, term_months, price_paid_minor,
    term_value_minor, discount_minor, upgrade_credit_minor, payment_id, replaced_id, allowance_from)
  values (p_user, p.id, v_version, p.audience, v_starts, v_ends, v_status, p_months, (p_money ->> 'paid_minor')::integer,
    (p_money ->> 'term_minor')::integer, coalesce((p_money ->> 'discount_minor')::integer, 0),
    coalesce((p_money ->> 'credit_minor')::integer, 0), p_payment, v_replaced, v_from)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'subscription_id', v_id, 'plan_id', p.id, 'plan_name', p.name, 'ends_at', v_ends, 'status', v_status);
end;
$$;
revoke all on function public.plan_apply(uuid, text, integer, jsonb, uuid) from public, anon, authenticated;

create or replace function public.service_assign_plan_on_purchase(p_user_id uuid, p_mode text, p_plan_slug text, p_days integer, p_payment_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pay public.payments; v_plan text; v_months integer; v_money jsonb;
begin
  select * into pay from public.payments where id = p_payment_id;
  v_plan := coalesce(pay.meta ->> 'plan_id', (select id from public.plans where slug = p_plan_slug));
  v_months := coalesce((pay.meta ->> 'months')::integer, 1);
  v_money := coalesce(pay.meta -> 'quote', jsonb_build_object('term_minor', coalesce(pay.net_minor, pay.amount_minor)))
    || jsonb_build_object('paid_minor', pay.amount_minor);
  return public.plan_apply(p_user_id, v_plan, v_months, v_money, p_payment_id);
end;
$$;
revoke all on function public.service_assign_plan_on_purchase(uuid, text, text, integer, uuid) from public, anon, authenticated;
grant execute on function public.service_assign_plan_on_purchase(uuid, text, text, integer, uuid) to service_role;

-- Staff ending or replacing a paid plan also ends what was waiting behind it.
create or replace function public.plan_drop_waiting()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.subscriptions set status = new.status, ended_reason = 'ended with the plan before it'
   where user_id = new.user_id and mode = new.mode and status = 'scheduled';
  return null;
end;
$$;
revoke all on function public.plan_drop_waiting() from public, anon, authenticated;
drop trigger if exists subscriptions_drop_waiting on public.subscriptions;
create trigger subscriptions_drop_waiting after update of status on public.subscriptions
  for each row when (old.status = 'active' and new.status in ('cancelled', 'ended_by_staff')
    and old.plan_id not in ('plan_buyer_free', 'plan_vendor_free'))
  execute function public.plan_drop_waiting();

notify pgrst, 'reload schema';
