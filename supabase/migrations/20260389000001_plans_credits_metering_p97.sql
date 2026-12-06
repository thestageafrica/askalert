-- Prompt 97: server plans, credit ledger, consume_entitlement metering.
--
-- Name mismatches vs Prompt 18 / Prompt 97 wording (extend, do not duplicate):
--   settings              -> public.app_settings (existing)
--   credit_ledger         -> NEW (credit_wallets + credit_transactions kept; ledger is source of truth)
--   plan assignment/mode  -> subscriptions.mode (buyer|vendor); was missing
--   Client start_request  -> server action create_request
--   Client ai_suggestion  -> server action assist_suggestion
--   Client send_whatsapp  -> send_whatsapp_service | send_whatsapp_template | whatsapp_lead_alert

-- ---------------------------------------------------------------------------
-- 1. Schema extensions
-- ---------------------------------------------------------------------------

alter table public.subscriptions
  add column if not exists mode text;

update public.subscriptions
   set mode = coalesce(
     mode,
     (select p.audience from public.plans p where p.id = subscriptions.plan_id),
     'buyer'
   )
 where mode is null;

alter table public.subscriptions
  alter column mode set default 'buyer';

alter table public.subscriptions
  alter column mode set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'subscriptions_mode_check'
      and conrelid = 'public.subscriptions'::regclass
  ) then
    alter table public.subscriptions
      add constraint subscriptions_mode_check check (mode in ('buyer', 'vendor'));
  end if;
end $$;

create unique index if not exists subscriptions_one_active_per_mode_idx
  on public.subscriptions (user_id, mode)
  where status = 'active';

-- Per-mode credit wallets (was user_id PK only).
alter table public.credit_wallets
  add column if not exists mode text;

update public.credit_wallets set mode = 'buyer' where mode is null;

alter table public.credit_wallets
  alter column mode set default 'buyer';

alter table public.credit_wallets
  alter column mode set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'credit_wallets_mode_check'
      and conrelid = 'public.credit_wallets'::regclass
  ) then
    alter table public.credit_wallets
      add constraint credit_wallets_mode_check check (mode in ('buyer', 'vendor'));
  end if;
end $$;

do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'credit_wallets_pkey'
      and conrelid = 'public.credit_wallets'::regclass
  ) then
    alter table public.credit_wallets drop constraint credit_wallets_pkey;
  end if;
exception when undefined_object then
  null;
end $$;

alter table public.credit_wallets
  add primary key (user_id, mode);

create table if not exists public.credit_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  mode text not null check (mode in ('buyer', 'vendor')),
  entry_type text not null check (entry_type in ('earn', 'spend', 'expire', 'void', 'grant')),
  amount_credits integer not null check (amount_credits > 0),
  balance_after integer not null check (balance_after >= 0),
  reason text not null,
  idempotency_key text,
  actor_user_id uuid,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists credit_ledger_idempotency_key_uidx
  on public.credit_ledger (idempotency_key)
  where idempotency_key is not null;

create index if not exists credit_ledger_user_mode_idx
  on public.credit_ledger (user_id, mode, created_at desc);

alter table public.credit_ledger enable row level security;

drop policy if exists credit_ledger_own_read on public.credit_ledger;
create policy credit_ledger_own_read on public.credit_ledger
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists credit_ledger_admin_read on public.credit_ledger;
create policy credit_ledger_admin_read on public.credit_ledger
  for select to authenticated
  using (public.is_admin());

grant select on table public.credit_ledger to authenticated;
grant select, insert, update, delete on table public.credit_ledger to service_role;

alter table public.usage_events
  add column if not exists mode text;

alter table public.usage_events
  add column if not exists action text;

alter table public.usage_events
  add column if not exists idempotency_key text;

create unique index if not exists usage_events_idempotency_key_uidx
  on public.usage_events (idempotency_key)
  where idempotency_key is not null;

create index if not exists usage_events_user_mode_type_idx
  on public.usage_events (user_id, mode, type, created_at desc);

create table if not exists public.entitlement_consumptions (
  idempotency_key text primary key,
  user_id uuid not null,
  mode text not null check (mode in ('buyer', 'vendor')),
  action text not null,
  result jsonb not null,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists entitlement_consumptions_user_idx
  on public.entitlement_consumptions (user_id, created_at desc);

alter table public.entitlement_consumptions enable row level security;

drop policy if exists entitlement_consumptions_own_read on public.entitlement_consumptions;
create policy entitlement_consumptions_own_read on public.entitlement_consumptions
  for select to authenticated
  using (auth.uid() = user_id);

grant select on table public.entitlement_consumptions to authenticated;
grant select, insert, update, delete on table public.entitlement_consumptions to service_role;

-- ---------------------------------------------------------------------------
-- 2. Plan catalogue + unit / credit costs (plain-language config)
-- ---------------------------------------------------------------------------

insert into public.plans (id, slug, audience, name, disabled) values
  ('plan_buyer_free', 'buyer_free', 'buyer', 'Free', false),
  ('plan_buyer_starter', 'buyer_starter', 'buyer', 'Starter', false),
  ('plan_vendor_free', 'vendor_free', 'vendor', 'Vendor Free', false),
  ('plan_vendor_pro', 'vendor_pro', 'vendor', 'Vendor Pro', false)
on conflict (id) do update set
  slug = excluded.slug,
  audience = excluded.audience,
  name = excluded.name,
  disabled = excluded.disabled,
  updated_at = timezone('utc', now());

insert into public.plan_versions (plan_id, version, price_minor, currency, period_days, limits, features, change_note)
select v.plan_id, v.version, v.price_minor, v.currency, v.period_days, v.limits::jsonb, v.features::jsonb, v.change_note
from (values
  ('plan_buyer_free', 2, 0, 'NGN', 30,
   '{"requestsPerMonth":2,"vendorsPerRequest":4,"relayedMessages":30,"aiSuggestions":10,"standingAlerts":1,"whatsappEnabled":false,"bookingFeeWaived":false,"autopilotEnabled":false}',
   '{"label":"Buyer Free","summary":"About 2 requests a month, 30 relayed messages, 10 Assist suggestions. No WhatsApp chat. No Autopilot.","enabled":true,"autopilotEnabled":false}',
   'Prompt 97 allowances'),
  ('plan_buyer_starter', 2, 300000, 'NGN', 30,
   '{"requestsPerMonth":6,"vendorsPerRequest":8,"relayedMessages":150,"aiSuggestions":60,"standingAlerts":3,"whatsappEnabled":true,"bookingFeeWaived":true,"autopilotEnabled":true}',
   '{"label":"Buyer Starter","summary":"6 requests, 150 relayed messages, 60 Assist suggestions, WhatsApp on. Autopilot uses credits per session.","enabled":true,"autopilotEnabled":true}',
   'Prompt 97 allowances'),
  ('plan_vendor_free', 2, 0, 'NGN', 30,
   '{"leadAlertsPerMonth":20,"chatMessages":60,"whatsappEnabled":true,"maxServiceAreas":3,"maxCoverageLocations":3,"allowStatewide":false,"maxStates":1}',
   '{"label":"Vendor Free","summary":"About 20 WhatsApp lead alerts and 60 chat messages a month. Earn more after completed bookings.","enabled":true}',
   'Prompt 97 allowances'),
  ('plan_vendor_pro', 2, 0, 'NGN', 30,
   '{"leadAlertsPerMonth":100000,"chatMessages":100000,"whatsappEnabled":true,"maxServiceAreas":15,"maxCoverageLocations":15,"allowStatewide":true,"maxStates":3,"priority":true}',
   '{"label":"Vendor Pro","summary":"Unlimited lead alerts, priority matching, more coverage.","enabled":true}',
   'Prompt 97 allowances')
) as v(plan_id, version, price_minor, currency, period_days, limits, features, change_note)
where not exists (
  select 1 from public.plan_versions pv
  where pv.plan_id = v.plan_id and pv.version = v.version
);

insert into public.app_settings (key, value) values
  ('unit_costs_minor', '{
    "ai_tokens":50,"ai_suggestion":200,"ai_call":200,"wa_service":350,"wa_utility":250,"wa_template":400,
    "sms":500,"stt":150,"stt_minute":150,"places":100,"push":5,"email":20,
    "request":0,"vendor_contact":0,"relay_message":0,"lead_alert":0,"chat_message":0,
    "assist_suggestion":200,"autopilot_session":500,"whatsapp_lead_alert":0
  }'::jsonb),
  ('entitlement_credit_costs', '{
    "create_request":100,"relay_message":5,"assist_suggestion":10,"ai_call":10,
    "autopilot_session":50,"send_whatsapp_service":15,"send_whatsapp_template":20,
    "whatsapp_lead_alert":10,"stt_minute":8,"contact_vendors":0
  }'::jsonb),
  ('entitlement_rate_limits', '{
    "instant_quote":{"perMinute":20,"perHour":120},
    "quote_submit":{"perMinute":30,"perHour":200}
  }'::jsonb),
  ('credit_pack_minor', '100000'::jsonb),
  ('vendor_booking_alert_bonus', '10'::jsonb)
on conflict (key) do update set value = excluded.value, updated_at = timezone('utc', now());

-- ---------------------------------------------------------------------------
-- 3. Helpers: plan assignment, wallet, costs, usage counts
-- ---------------------------------------------------------------------------

create or replace function public.ensure_plan_assignment(
  p_user_id uuid,
  p_mode text
)
returns public.subscriptions
language plpgsql
security definer
set search_path = public
as $$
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
$$;

revoke all on function public.ensure_plan_assignment(uuid, text) from public, anon;
grant execute on function public.ensure_plan_assignment(uuid, text) to authenticated, service_role;

create or replace function public.ensure_credit_wallet(
  p_user_id uuid,
  p_mode text
)
returns public.credit_wallets
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wallet public.credit_wallets;
begin
  insert into public.credit_wallets (user_id, mode, balance_minor, currency)
  values (p_user_id, p_mode, 0, 'NGN')
  on conflict (user_id, mode) do nothing;

  select * into v_wallet
    from public.credit_wallets
   where user_id = p_user_id and mode = p_mode
   for update;

  return v_wallet;
end;
$$;

revoke all on function public.ensure_credit_wallet(uuid, text) from public, anon;
grant execute on function public.ensure_credit_wallet(uuid, text) to authenticated, service_role;

create or replace function public.entitlement_unit_cost(p_usage_type text)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_costs jsonb;
  v_val integer;
begin
  select value into v_costs from public.app_settings where key = 'unit_costs_minor';
  v_val := nullif(v_costs ->> p_usage_type, '')::integer;
  return coalesce(v_val, 0);
end;
$$;

revoke all on function public.entitlement_unit_cost(text) from public, anon;

create or replace function public.entitlement_credit_cost(p_action text)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_costs jsonb;
  v_val integer;
begin
  select value into v_costs from public.app_settings where key = 'entitlement_credit_costs';
  v_val := nullif(v_costs ->> p_action, '')::integer;
  return greatest(coalesce(v_val, 0), 0);
end;
$$;

revoke all on function public.entitlement_credit_cost(text) from public, anon;

create or replace function public.plan_limits_for_subscription(p_sub public.subscriptions)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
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
$$;

revoke all on function public.plan_limits_for_subscription(public.subscriptions) from public, anon;

create or replace function public.plan_features_for_subscription(p_sub public.subscriptions)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_features jsonb;
begin
  select pv.features into v_features
    from public.plan_versions pv
   where pv.plan_id = p_sub.plan_id and pv.version = p_sub.version;

  if v_features is null then
    select pv.features into v_features
      from public.plan_versions pv
     where pv.plan_id = p_sub.plan_id
     order by pv.version desc
     limit 1;
  end if;

  return coalesce(v_features, '{}'::jsonb);
end;
$$;

revoke all on function public.plan_features_for_subscription(public.subscriptions) from public, anon;

create or replace function public.usage_count_for_meter(
  p_user_id uuid,
  p_mode text,
  p_usage_type text,
  p_period_start timestamptz default date_trunc('month', timezone('utc', now()))
)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
    from public.usage_events u
   where u.user_id = p_user_id
     and coalesce(u.mode, p_mode) = p_mode
     and u.type = p_usage_type
     and u.created_at >= p_period_start;
$$;

revoke all on function public.usage_count_for_meter(uuid, text, text, timestamptz) from public, anon;

create or replace function public.credit_ledger_apply(
  p_user_id uuid,
  p_mode text,
  p_entry_type text,
  p_amount_credits integer,
  p_reason text,
  p_idempotency_key text default null,
  p_actor_user_id uuid default null,
  p_meta jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wallet public.credit_wallets;
  v_existing public.credit_ledger;
  v_delta integer;
  v_new_balance integer;
  v_id uuid;
begin
  if p_entry_type not in ('earn', 'spend', 'expire', 'void', 'grant') then
    raise exception 'ledger_entry_invalid' using errcode = '22023';
  end if;
  if p_amount_credits is null or p_amount_credits <= 0 then
    raise exception 'ledger_amount_invalid' using errcode = '22023';
  end if;
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  if p_idempotency_key is not null then
    select * into v_existing
      from public.credit_ledger
     where idempotency_key = p_idempotency_key;
    if found then
      return jsonb_build_object(
        'ok', true,
        'idempotent', true,
        'ledger_id', v_existing.id,
        'balance_after', v_existing.balance_after
      );
    end if;
  end if;

  v_wallet := public.ensure_credit_wallet(p_user_id, p_mode);

  if p_entry_type in ('spend', 'expire', 'void') then
    v_delta := -p_amount_credits;
  else
    v_delta := p_amount_credits;
  end if;

  v_new_balance := v_wallet.balance_minor + v_delta;
  if v_new_balance < 0 then
    return jsonb_build_object(
      'ok', false,
      'error', 'insufficient_credits',
      'balance', v_wallet.balance_minor,
      'needed', p_amount_credits
    );
  end if;

  update public.credit_wallets
     set balance_minor = v_new_balance,
         updated_at = timezone('utc', now())
   where user_id = p_user_id and mode = p_mode;

  insert into public.credit_ledger (
    user_id, mode, entry_type, amount_credits, balance_after,
    reason, idempotency_key, actor_user_id, meta
  )
  values (
    p_user_id, p_mode, p_entry_type, p_amount_credits, v_new_balance,
    left(trim(p_reason), 500), p_idempotency_key, p_actor_user_id, coalesce(p_meta, '{}'::jsonb)
  )
  returning id into v_id;

  -- Keep legacy credit_transactions in sync for older readers.
  insert into public.credit_transactions (user_id, amount_minor, reason)
  values (p_user_id, v_delta, left(trim(p_reason), 500));

  return jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'ledger_id', v_id,
    'balance_after', v_new_balance
  );
end;
$$;

revoke all on function public.credit_ledger_apply(uuid, text, text, integer, text, text, uuid, jsonb) from public, anon;
grant execute on function public.credit_ledger_apply(uuid, text, text, integer, text, text, uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 4. consume_entitlement — atomic, race-safe, idempotent
-- ---------------------------------------------------------------------------

create or replace function public.consume_entitlement(
  p_user_id uuid,
  p_mode text,
  p_action text,
  p_context jsonb default '{}'::jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := coalesce(p_user_id, auth.uid());
  v_mode text := lower(coalesce(p_mode, ''));
  v_action text := lower(coalesce(p_action, ''));
  v_context jsonb := coalesce(p_context, '{}'::jsonb);
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_prior public.entitlement_consumptions;
  v_sub public.subscriptions;
  v_limits jsonb;
  v_features jsonb;
  v_wallet public.credit_wallets;
  v_usage_type text;
  v_limit integer := 0;
  v_used integer := 0;
  v_units integer := 1;
  v_after integer;
  v_ratio numeric;
  v_outcome text := 'allow';
  v_reason text := '';
  v_next text := '';
  v_remaining integer := 0;
  v_credit_cost integer := 0;
  v_credits_spent integer := 0;
  v_est_cost integer := 0;
  v_event_id uuid;
  v_ledger jsonb;
  v_result jsonb;
  v_bonus integer := 0;
  v_rate jsonb;
  v_per_min integer;
  v_per_hour integer;
  v_recent integer;
  v_whatsapp boolean;
  v_autopilot boolean;
  v_top_up text;
  v_tokens integer;
begin
  if v_uid is null then
    raise exception 'user_required' using errcode = '22023';
  end if;
  if auth.uid() is not null
     and auth.uid() is distinct from v_uid
     and coalesce(auth.role(), '') <> 'service_role'
     and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_mode not in ('buyer', 'vendor') then
    raise exception 'mode_invalid' using errcode = '22023';
  end if;
  if v_action = '' then
    raise exception 'action_invalid' using errcode = '22023';
  end if;

  -- Aliases from older client / package names.
  if v_action = 'start_request' then
    v_action := 'create_request';
  elsif v_action = 'ai_suggestion' then
    v_action := 'assist_suggestion';
  elsif v_action = 'send_whatsapp' then
    v_action := case
      when coalesce(v_context->>'kind', '') = 'template' then 'send_whatsapp_template'
      when coalesce(v_context->>'kind', '') = 'lead_alert' then 'whatsapp_lead_alert'
      else 'send_whatsapp_service'
    end;
  end if;

  if v_key is not null then
    select * into v_prior from public.entitlement_consumptions where idempotency_key = v_key;
    if found then
      return v_prior.result || jsonb_build_object('idempotent', true);
    end if;
  end if;

  v_sub := public.ensure_plan_assignment(v_uid, v_mode);
  v_limits := public.plan_limits_for_subscription(v_sub);
  v_features := public.plan_features_for_subscription(v_sub);
  v_wallet := public.ensure_credit_wallet(v_uid, v_mode);
  v_top_up := case
    when v_mode = 'buyer' then 'Top up or get Starter.'
    else 'Wait for next month, earn alerts from completed bookings, or top up credits.'
  end;

  -- Rate-limited only (not metered).
  if v_action in ('instant_quote', 'quote_submit') then
    select value into v_rate from public.app_settings where key = 'entitlement_rate_limits';
    v_per_min := greatest(coalesce(nullif(v_rate -> v_action ->> 'perMinute', '')::integer, 30), 1);
    v_per_hour := greatest(coalesce(nullif(v_rate -> v_action ->> 'perHour', '')::integer, 200), 1);
    select count(*)::int into v_recent
      from public.entitlement_consumptions e
     where e.user_id = v_uid and e.mode = v_mode and e.action = v_action
       and e.created_at > timezone('utc', now()) - interval '1 minute';
    if v_recent >= v_per_min then
      v_result := jsonb_build_object(
        'outcome', 'block',
        'reason', 'You are sending quotes too quickly.',
        'next_step', 'Wait a minute and try again.',
        'remaining', 0,
        'limit', v_per_min,
        'action', v_action,
        'credits_spent', 0,
        'credit_balance', v_wallet.balance_minor
      );
    else
      select count(*)::int into v_recent
        from public.entitlement_consumptions e
       where e.user_id = v_uid and e.mode = v_mode and e.action = v_action
         and e.created_at > timezone('utc', now()) - interval '1 hour';
      if v_recent >= v_per_hour then
        v_result := jsonb_build_object(
          'outcome', 'block',
          'reason', 'You have hit the hourly quote limit.',
          'next_step', 'Try again later.',
          'remaining', 0,
          'limit', v_per_hour,
          'action', v_action,
          'credits_spent', 0,
          'credit_balance', v_wallet.balance_minor
        );
      else
        v_result := jsonb_build_object(
          'outcome', 'allow',
          'reason', '',
          'next_step', '',
          'remaining', greatest(v_per_min - v_recent - 1, 0),
          'limit', v_per_min,
          'action', v_action,
          'credits_spent', 0,
          'credit_balance', v_wallet.balance_minor
        );
      end if;
    end if;

    if v_key is not null then
      insert into public.entitlement_consumptions (idempotency_key, user_id, mode, action, result)
      values (v_key, v_uid, v_mode, v_action, v_result)
      on conflict (idempotency_key) do nothing;
    else
      insert into public.entitlement_consumptions (
        idempotency_key, user_id, mode, action, result
      ) values (
        'rate:' || v_action || ':' || v_uid::text || ':' || gen_random_uuid()::text,
        v_uid, v_mode, v_action, v_result
      );
    end if;
    return v_result || jsonb_build_object('idempotent', false);
  end if;

  -- Map action → usage meter + plan limit.
  case v_action
    when 'create_request' then
      v_usage_type := 'request';
      v_limit := coalesce(nullif(v_limits->>'requestsPerMonth','')::integer, 0);
      v_reason := 'You have used all requests for this month.';
      v_next := v_top_up;
    when 'contact_vendors' then
      v_usage_type := 'vendor_contact';
      v_limit := coalesce(nullif(v_limits->>'vendorsPerRequest','')::integer, 0);
      v_used := coalesce(nullif(v_context->>'vendorsOnRequest','')::integer, 0);
      v_reason := 'This request already has the maximum number of vendors.';
      v_next := 'Upgrade to Starter for more vendors per ask.';
    when 'relay_message' then
      if v_mode = 'vendor' then
        v_usage_type := 'chat_message';
        v_limit := coalesce(nullif(v_limits->>'chatMessages','')::integer, 0);
      else
        v_usage_type := 'relay_message';
        v_limit := coalesce(nullif(v_limits->>'relayedMessages','')::integer, 0);
      end if;
      v_reason := 'You have used all chat messages for this month.';
      v_next := v_top_up;
    when 'assist_suggestion' then
      v_usage_type := 'assist_suggestion';
      v_limit := coalesce(nullif(v_limits->>'aiSuggestions','')::integer, 0);
      v_reason := 'You have used all Assist suggestions for this month.';
      v_next := v_top_up;
    when 'ai_call' then
      v_usage_type := 'ai_call';
      v_tokens := greatest(coalesce(nullif(v_context->>'tokens','')::integer, 1), 1);
      -- Charge roughly one unit per 1k tokens; show credits never tokens in UI.
      v_units := greatest(1, (v_tokens + 999) / 1000);
      v_limit := coalesce(nullif(v_limits->>'aiSuggestions','')::integer, 0);
      v_reason := 'You have used all AI credits for this month.';
      v_next := v_top_up;
    when 'autopilot_session' then
      v_usage_type := 'autopilot_session';
      v_autopilot := coalesce((v_limits->>'autopilotEnabled')::boolean, (v_features->>'autopilotEnabled')::boolean, false);
      v_limit := case when v_autopilot then 100000 else 0 end;
      v_reason := 'Autopilot is not included on your plan.';
      v_next := case when v_mode = 'buyer' then 'Get Starter or spend credits for an Autopilot session.' else v_top_up end;
    when 'whatsapp_lead_alert' then
      v_usage_type := 'lead_alert';
      v_bonus := coalesce((
        select sum(cl.amount_credits)::integer
          from public.credit_ledger cl
         where cl.user_id = v_uid and cl.mode = 'vendor'
           and cl.entry_type = 'earn'
           and cl.meta->>'kind' = 'booking_alert_bonus'
           and cl.created_at >= date_trunc('month', timezone('utc', now()))
      ), 0);
      v_limit := coalesce(nullif(v_limits->>'leadAlertsPerMonth','')::integer, 0) + v_bonus;
      v_reason := 'You have used all lead alerts for this month.';
      v_next := 'Complete a platform-paid booking to earn more alerts, or top up credits.';
    when 'send_whatsapp_service' then
      v_whatsapp := coalesce((v_limits->>'whatsappEnabled')::boolean, false);
      if not v_whatsapp and v_mode = 'buyer' then
        v_result := jsonb_build_object(
          'outcome', 'block',
          'reason', 'WhatsApp chat is not included on your plan.',
          'next_step', 'Get Starter to message on WhatsApp.',
          'remaining', 0,
          'limit', 0,
          'action', v_action,
          'credits_spent', 0,
          'credit_balance', v_wallet.balance_minor
        );
        if v_key is not null then
          insert into public.entitlement_consumptions (idempotency_key, user_id, mode, action, result)
          values (v_key, v_uid, v_mode, v_action, v_result)
          on conflict do nothing;
        end if;
        return v_result || jsonb_build_object('idempotent', false);
      end if;
      if v_mode = 'vendor' then
        v_usage_type := 'chat_message';
        v_limit := coalesce(nullif(v_limits->>'chatMessages','')::integer, 0);
      else
        v_usage_type := 'wa_service';
        v_limit := coalesce(nullif(v_limits->>'relayedMessages','')::integer, 100000);
      end if;
      v_reason := 'You have used all WhatsApp messages for this month.';
      v_next := v_top_up;
    when 'send_whatsapp_template' then
      v_whatsapp := coalesce((v_limits->>'whatsappEnabled')::boolean, false);
      if not v_whatsapp and v_mode = 'buyer' then
        v_result := jsonb_build_object(
          'outcome', 'block',
          'reason', 'WhatsApp chat is not included on your plan.',
          'next_step', 'Get Starter to message on WhatsApp.',
          'remaining', 0,
          'limit', 0,
          'action', v_action,
          'credits_spent', 0,
          'credit_balance', v_wallet.balance_minor
        );
        if v_key is not null then
          insert into public.entitlement_consumptions (idempotency_key, user_id, mode, action, result)
          values (v_key, v_uid, v_mode, v_action, v_result)
          on conflict do nothing;
        end if;
        return v_result || jsonb_build_object('idempotent', false);
      end if;
      if v_mode = 'vendor' then
        v_usage_type := 'chat_message';
        v_limit := coalesce(nullif(v_limits->>'chatMessages','')::integer, 0);
      else
        v_usage_type := 'wa_template';
        v_limit := coalesce(nullif(v_limits->>'relayedMessages','')::integer, 100000);
      end if;
      v_reason := 'You have used all WhatsApp messages for this month.';
      v_next := v_top_up;
    when 'stt_minute' then
      v_usage_type := 'stt_minute';
      v_units := greatest(coalesce(nullif(v_context->>'minutes','')::integer, 1), 1);
      v_limit := 100000; -- soft meter; paid via credits when configured costs apply
      v_reason := 'Speech credits are used up.';
      v_next := v_top_up;
    when 'select_service_area' then
      v_usage_type := 'vendor_contact';
      v_limit := coalesce(
        nullif(v_limits->>'maxCoverageLocations','')::integer,
        nullif(v_limits->>'maxServiceAreas','')::integer,
        3
      );
      v_used := coalesce(nullif(v_context->>'serviceAreaCount','')::integer, 0);
      v_reason := 'Your plan only allows this many service locations.';
      v_next := 'Upgrade to Vendor Pro for more coverage areas.';
    else
      raise exception 'action_invalid' using errcode = '22023';
  end case;

  if v_action <> 'contact_vendors' and v_action <> 'select_service_area' then
    v_used := public.usage_count_for_meter(v_uid, v_mode, v_usage_type);
  end if;

  -- Autopilot without plan flag: require credits per session (limit 0 path below).
  if v_action = 'autopilot_session' and v_limit = 0 then
    v_credit_cost := greatest(public.entitlement_credit_cost('autopilot_session'), 1);
    v_ledger := public.credit_ledger_apply(
      v_uid, v_mode, 'spend', v_credit_cost,
      'Autopilot session',
      case when v_key is null then null else v_key || ':credit' end,
      null,
      jsonb_build_object('action', v_action)
    );
    if coalesce((v_ledger->>'ok')::boolean, false) then
      v_credits_spent := v_credit_cost;
      v_outcome := 'allow';
      v_remaining := 0;
      v_est_cost := public.entitlement_unit_cost(v_usage_type) * v_units;
      insert into public.usage_events (
        user_id, request_id, type, units, est_cost_minor, mode, action, idempotency_key, meta
      ) values (
        v_uid,
        nullif(v_context->>'request_id', ''),
        v_usage_type,
        v_units,
        v_est_cost,
        v_mode,
        v_action,
        v_key,
        jsonb_build_object(
          'role', v_context->>'role',
          'model', v_context->>'model',
          'credits', v_credits_spent
        )
      )
      returning id into v_event_id;
      v_wallet := public.ensure_credit_wallet(v_uid, v_mode);
      v_result := jsonb_build_object(
        'outcome', 'allow',
        'reason', 'Autopilot session started with credits.',
        'next_step', '',
        'remaining', 0,
        'limit', 0,
        'action', v_action,
        'credits_spent', v_credits_spent,
        'credit_balance', v_wallet.balance_minor,
        'usage_event_id', v_event_id
      );
      if v_key is not null then
        insert into public.entitlement_consumptions (idempotency_key, user_id, mode, action, result)
        values (v_key, v_uid, v_mode, v_action, v_result)
        on conflict do nothing;
      end if;
      return v_result || jsonb_build_object('idempotent', false);
    end if;
    v_result := jsonb_build_object(
      'outcome', 'block',
      'reason', v_reason,
      'next_step', v_next,
      'remaining', 0,
      'limit', 0,
      'action', v_action,
      'credits_spent', 0,
      'credit_balance', v_wallet.balance_minor
    );
    if v_key is not null then
      insert into public.entitlement_consumptions (idempotency_key, user_id, mode, action, result)
      values (v_key, v_uid, v_mode, v_action, v_result)
      on conflict do nothing;
    end if;
    return v_result || jsonb_build_object('idempotent', false);
  end if;

  v_after := v_used + v_units;

  if v_after > v_limit then
    -- Spend credits before blocking.
    v_credit_cost := public.entitlement_credit_cost(v_action);
    if v_credit_cost <= 0 then
      v_result := jsonb_build_object(
        'outcome', 'block',
        'reason', v_reason,
        'next_step', v_next,
        'remaining', greatest(v_limit - v_used, 0),
        'limit', v_limit,
        'action', v_action,
        'credits_spent', 0,
        'credit_balance', v_wallet.balance_minor
      );
      if v_key is not null then
        insert into public.entitlement_consumptions (idempotency_key, user_id, mode, action, result)
        values (v_key, v_uid, v_mode, v_action, v_result)
        on conflict do nothing;
      end if;
      return v_result || jsonb_build_object('idempotent', false);
    end if;

    v_ledger := public.credit_ledger_apply(
      v_uid, v_mode, 'spend', v_credit_cost,
      'Overage for ' || v_action,
      case when v_key is null then null else v_key || ':credit' end,
      null,
      jsonb_build_object('action', v_action, 'usage_type', v_usage_type)
    );

    if not coalesce((v_ledger->>'ok')::boolean, false) then
      v_result := jsonb_build_object(
        'outcome', 'block',
        'reason', v_reason,
        'next_step', v_next,
        'remaining', greatest(v_limit - v_used, 0),
        'limit', v_limit,
        'action', v_action,
        'credits_spent', 0,
        'credit_balance', v_wallet.balance_minor
      );
      if v_key is not null then
        insert into public.entitlement_consumptions (idempotency_key, user_id, mode, action, result)
        values (v_key, v_uid, v_mode, v_action, v_result)
        on conflict do nothing;
      end if;
      return v_result || jsonb_build_object('idempotent', false);
    end if;

    v_credits_spent := v_credit_cost;
    v_outcome := 'allow';
    v_remaining := 0;
    v_reason := 'Allowance used up; this action spent credits.';
    v_next := 'Top up credits to keep going.';
  else
    v_remaining := greatest(v_limit - v_after, 0);
    if v_limit > 0 then
      v_ratio := v_after::numeric / v_limit::numeric;
      if v_ratio >= 0.8 then
        v_outcome := 'warn';
        v_reason := 'You are close to your monthly limit.';
        v_next := v_top_up;
      else
        v_outcome := 'allow';
        v_reason := '';
        v_next := '';
      end if;
    else
      v_outcome := 'allow';
    end if;
  end if;

  v_est_cost := public.entitlement_unit_cost(v_usage_type) * v_units;

  begin
    insert into public.usage_events (
      user_id, request_id, type, units, est_cost_minor, mode, action, idempotency_key, meta
    ) values (
      v_uid,
      nullif(v_context->>'request_id', ''),
      v_usage_type,
      v_units,
      v_est_cost,
      v_mode,
      v_action,
      v_key,
      jsonb_strip_nulls(jsonb_build_object(
        'role', v_context->>'role',
        'model', v_context->>'model',
        'tokens', nullif(v_context->>'tokens', '')::integer,
        'credits', nullif(v_credits_spent, 0),
        'channel', v_context->>'channel'
      ))
    )
    returning id into v_event_id;
  exception when unique_violation then
    select id into v_event_id from public.usage_events where idempotency_key = v_key;
  end;

  v_wallet := public.ensure_credit_wallet(v_uid, v_mode);
  v_result := jsonb_build_object(
    'outcome', v_outcome,
    'reason', v_reason,
    'next_step', v_next,
    'remaining', v_remaining,
    'limit', v_limit,
    'action', v_action,
    'credits_spent', v_credits_spent,
    'credit_balance', v_wallet.balance_minor,
    'usage_event_id', v_event_id,
    'est_cost_minor', v_est_cost
  );

  if v_key is not null then
    insert into public.entitlement_consumptions (idempotency_key, user_id, mode, action, result)
    values (v_key, v_uid, v_mode, v_action, v_result)
    on conflict (idempotency_key) do nothing;
  end if;

  return v_result || jsonb_build_object('idempotent', false);
end;
$$;

revoke all on function public.consume_entitlement(uuid, text, text, jsonb, text) from public;
grant execute on function public.consume_entitlement(uuid, text, text, jsonb, text)
  to authenticated, service_role;

create or replace function public.consume_entitlement_or_raise(
  p_user_id uuid,
  p_mode text,
  p_action text,
  p_context jsonb default '{}'::jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res jsonb;
begin
  v_res := public.consume_entitlement(p_user_id, p_mode, p_action, p_context, p_idempotency_key);
  if coalesce(v_res->>'outcome', '') = 'block' then
    raise exception 'plan_limit_reached' using errcode = 'P0001';
  end if;
  return v_res;
end;
$$;

revoke all on function public.consume_entitlement_or_raise(uuid, text, text, jsonb, text) from public;
grant execute on function public.consume_entitlement_or_raise(uuid, text, text, jsonb, text)
  to authenticated, service_role;
