-- =============================================================================
-- Prompt 139: Claude API plumbing. Models in a table, a price table, spend caps, a record of every
-- call with its cost in kobo, and a per-role gate (kill switch, role switch, caps, circuit breaker).
--  * No model names in code: agent_models holds them, editable by admin_super.
--  * Prices are in US dollars per million tokens and are PLACEHOLDERS until an admin confirms them
--    (confirmed = false shows a warning in admin). They are set high on purpose, so caps err safe.
--  * The exchange rate (agent.fx) is a placeholder until confirmed.
--  * Logs hold ids, counts and codes only. No prompt or message text is ever stored here.
-- Down: supabase/rollbacks/20261211000068_claude_plumbing.down.sql
-- =============================================================================

create table if not exists public.agent_models (
  role text primary key,
  model text not null check (model ~ '^claude-[a-z0-9.-]{2,70}$'),
  fallback_model text check (fallback_model is null or fallback_model ~ '^claude-[a-z0-9.-]{2,70}$'),
  max_input_tokens integer not null default 6000 check (max_input_tokens between 200 and 200000),
  max_output_tokens integer not null default 600 check (max_output_tokens between 16 and 8000),
  temperature numeric not null default 0.3 check (temperature between 0 and 1),
  enabled boolean not null default true,
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.agent_model_prices (
  model text primary key,
  input_usd_per_mtok numeric not null check (input_usd_per_mtok >= 0),
  output_usd_per_mtok numeric not null check (output_usd_per_mtok >= 0),
  cached_input_usd_per_mtok numeric not null default 0 check (cached_input_usd_per_mtok >= 0),
  confirmed boolean not null default false,
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.ai_call_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default timezone('utc', now()),
  role text not null,
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cached_tokens integer not null default 0,
  latency_ms integer,
  cost_kobo integer not null default 0,
  price_confirmed boolean not null default false,
  outcome text not null check (outcome in
    ('ok', 'error', 'timeout', 'rate_limited', 'overloaded', 'invalid_output', 'blocked_output', 'fallback')),
  error_code text,
  user_id uuid,
  request_id text,
  conversation_id text,
  attempts integer not null default 1
);
create index if not exists ai_call_log_created_idx on public.ai_call_log (created_at desc);
create index if not exists ai_call_log_role_idx on public.ai_call_log (role, created_at desc);
create index if not exists ai_call_log_user_idx on public.ai_call_log (user_id, created_at desc);
create index if not exists ai_call_log_request_idx on public.ai_call_log (request_id);

alter table public.agent_models enable row level security;
alter table public.agent_model_prices enable row level security;
alter table public.ai_call_log enable row level security;
revoke all on public.agent_models, public.agent_model_prices, public.ai_call_log from anon, authenticated;
grant all on public.agent_models, public.agent_model_prices, public.ai_call_log to service_role;

-- Starting models. Small and cheap by default; a stronger model only if the evals (Prompt 140) show
-- it is needed. Confirm these names with Test connection in admin.
insert into public.agent_models (role, model, fallback_model, max_input_tokens, max_output_tokens, temperature) values
  ('intake_interpreter', 'claude-haiku-5-5', 'claude-sonnet-5-5', 4000, 500, 0.1),
  ('buyer_concierge',    'claude-haiku-5-5', 'claude-sonnet-5-5', 6000, 600, 0.3),
  ('vendor_liaison',     'claude-haiku-5-5', 'claude-sonnet-5-5', 6000, 500, 0.3),
  ('negotiator',         'claude-haiku-5-5', 'claude-sonnet-5-5', 6000, 500, 0.3),
  ('assist',             'claude-haiku-5-5', 'claude-sonnet-5-5', 6000, 500, 0.3),
  ('summariser',         'claude-haiku-5-5', null,                8000, 600, 0.2),
  ('moderator',          'claude-haiku-5-5', null,                2000, 200, 0.0),
  ('quote_parser',       'claude-haiku-5-5', 'claude-sonnet-5-5', 3000, 300, 0.0)
on conflict (role) do nothing;

-- Placeholder prices (unconfirmed, deliberately high). An admin sets the real ones.
insert into public.agent_model_prices (model, input_usd_per_mtok, output_usd_per_mtok, cached_input_usd_per_mtok, confirmed) values
  ('claude-haiku-5-5',  5, 25, 0.5, false),
  ('claude-sonnet-5-5', 15, 75, 1.5, false)
on conflict (model) do nothing;

insert into public.app_settings (key, value) values
  ('agent.fx', '{"usd_ngn": 1600, "confirmed": false}'::jsonb),
  ('agent.spend_caps', '{"per_user_month_kobo": 200000, "per_mission_kobo": 50000, "platform_day_kobo": 2000000, "alert_pct": 80}'::jsonb)
on conflict (key) do nothing;

-- Cost in kobo for one call. Dollars per million tokens, times the rate, rounded up.
create or replace function public.claude_cost_kobo(p_model text, p_in integer, p_out integer, p_cached integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_price public.agent_model_prices;
  v_rate numeric := coalesce((select (value->>'usd_ngn')::numeric from public.app_settings where key = 'agent.fx'), 1600);
  v_usd numeric;
begin
  select * into v_price from public.agent_model_prices where model = p_model;
  if not found then
    -- Unknown model: price it like the dearest known one, so a cap still bites.
    select * into v_price from public.agent_model_prices order by output_usd_per_mtok desc limit 1;
    if not found then
      return jsonb_build_object('cost_kobo', 0, 'confirmed', false);
    end if;
    v_price.confirmed := false;
  end if;
  v_usd := (greatest(p_in - p_cached, 0) * v_price.input_usd_per_mtok
            + greatest(p_cached, 0) * v_price.cached_input_usd_per_mtok
            + greatest(p_out, 0) * v_price.output_usd_per_mtok) / 1000000.0;
  return jsonb_build_object('cost_kobo', ceil(v_usd * v_rate * 100)::int, 'confirmed', v_price.confirmed);
end;
$$;
revoke all on function public.claude_cost_kobo(text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.claude_cost_kobo(text, integer, integer, integer) to service_role;

-- The gate: may this role call the model now? Also hands back the model settings.
create or replace function public.service_claude_gate(p_role text, p_user_id uuid default null, p_request_id text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  m public.agent_models;
  v_caps jsonb := coalesce((select value from public.app_settings where key = 'agent.spend_caps'), '{}'::jsonb);
  v_breaker jsonb := public.agent_circuit_breaker_state();
  v_thr integer := greatest(coalesce((v_breaker->>'failureThreshold')::int, 3), 1);
  v_cool integer := greatest(coalesce((v_breaker->>'cooldownMinutes')::int, 15), 1);
  v_spent integer;
  v_fails integer;
  v_last timestamptz;
  v_deny text;
begin
  select * into m from public.agent_models where role = p_role;
  if not found then
    return jsonb_build_object('allowed', false, 'reason', 'no_model');
  end if;

  if public.agent_is_killed(null) then
    v_deny := 'kill_switch';
  elsif not m.enabled then
    v_deny := 'role_disabled';
  end if;

  if v_deny is null then
    -- Circuit breaker per role, from the log: the last N provider calls all failed, recently.
    select count(*) filter (where outcome in ('error', 'timeout', 'rate_limited', 'overloaded')), max(created_at)
      into v_fails, v_last
      from (select outcome, created_at from public.ai_call_log
             where role = p_role and outcome in ('ok', 'error', 'timeout', 'rate_limited', 'overloaded')
             order by created_at desc limit v_thr) x;
    if v_fails >= v_thr and v_last > timezone('utc', now()) - make_interval(mins => v_cool) then
      v_deny := 'circuit_open';
    end if;
  end if;

  if v_deny is null and (v_caps->>'platform_day_kobo') is not null then
    select coalesce(sum(cost_kobo), 0) into v_spent from public.ai_call_log
     where created_at >= date_trunc('day', timezone('utc', now()));
    if v_spent >= (v_caps->>'platform_day_kobo')::int then v_deny := 'cap_platform'; end if;
  end if;
  if v_deny is null and p_user_id is not null and (v_caps->>'per_user_month_kobo') is not null then
    select coalesce(sum(cost_kobo), 0) into v_spent from public.ai_call_log
     where user_id = p_user_id and created_at >= date_trunc('month', timezone('utc', now()));
    if v_spent >= (v_caps->>'per_user_month_kobo')::int then v_deny := 'cap_user'; end if;
  end if;
  if v_deny is null and p_request_id is not null and (v_caps->>'per_mission_kobo') is not null then
    select coalesce(sum(cost_kobo), 0) into v_spent from public.ai_call_log where request_id = p_request_id;
    if v_spent >= (v_caps->>'per_mission_kobo')::int then v_deny := 'cap_mission'; end if;
  end if;

  return jsonb_build_object(
    'allowed', v_deny is null, 'reason', v_deny, 'model', m.model, 'fallback_model', m.fallback_model,
    'max_input_tokens', m.max_input_tokens, 'max_output_tokens', m.max_output_tokens,
    'temperature', m.temperature);
end;
$$;
revoke all on function public.service_claude_gate(text, uuid, text) from public, anon, authenticated;
grant execute on function public.service_claude_gate(text, uuid, text) to service_role;

-- Record one call. Ids, counts and codes only.
create or replace function public.service_claude_record(
  p_role text, p_model text, p_input integer, p_output integer, p_cached integer,
  p_latency_ms integer, p_outcome text, p_error_code text default null,
  p_user_id uuid default null, p_request_id text default null, p_conversation_id text default null,
  p_attempts integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cost jsonb;
  v_kobo integer;
  v_caps jsonb := coalesce((select value from public.app_settings where key = 'agent.spend_caps'), '{}'::jsonb);
  v_pct integer := coalesce((v_caps->>'alert_pct')::int, 80);
  v_spent integer;
begin
  v_cost := public.claude_cost_kobo(p_model, coalesce(p_input, 0), coalesce(p_output, 0), coalesce(p_cached, 0));
  v_kobo := coalesce((v_cost->>'cost_kobo')::int, 0);
  insert into public.ai_call_log (role, model, input_tokens, output_tokens, cached_tokens, latency_ms, cost_kobo,
                                  price_confirmed, outcome, error_code, user_id, request_id, conversation_id, attempts)
  values (p_role, p_model, greatest(coalesce(p_input, 0), 0), greatest(coalesce(p_output, 0), 0),
          greatest(coalesce(p_cached, 0), 0), p_latency_ms, v_kobo,
          coalesce((v_cost->>'confirmed')::boolean, false), p_outcome, left(p_error_code, 60),
          p_user_id, left(p_request_id, 80), left(p_conversation_id, 80), greatest(coalesce(p_attempts, 1), 1));

  if p_user_id is not null and p_outcome = 'ok' then
    insert into public.usage_events (user_id, request_id, type, units, est_cost_minor)
    values (p_user_id, left(p_request_id, 80), 'claude_call', 1, v_kobo);
  end if;

  -- Tell admin when the day's platform spend reaches the alert level (once a day).
  if (v_caps->>'platform_day_kobo') is not null then
    select coalesce(sum(cost_kobo), 0) into v_spent from public.ai_call_log
     where created_at >= date_trunc('day', timezone('utc', now()));
    if v_spent * 100 >= (v_caps->>'platform_day_kobo')::bigint * v_pct then
      perform public.notify_admins(
        'system', 'AI spend is near today''s cap',
        'Claude spending for today has reached ' || v_pct || ' percent of the daily cap. Open Agent to review.',
        'agent', null, '/admin/agent/',
        'agent_cap_alert:' || to_char(timezone('utc', now()), 'YYYY-MM-DD'), 'all', null, 'admin_operations');
    end if;
  end if;
  return jsonb_build_object('cost_kobo', v_kobo, 'price_confirmed', coalesce((v_cost->>'confirmed')::boolean, false));
end;
$$;
revoke all on function public.service_claude_record(text, text, integer, integer, integer, integer, text, text, uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.service_claude_record(text, text, integer, integer, integer, integer, text, text, uuid, text, text, integer) to service_role;

-- Admin: read everything, change it (admin_super only), and see the cost by role. -------------------
create or replace function public.admin_get_agent_config()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'models', coalesce((select jsonb_agg(to_jsonb(m) order by m.role) from public.agent_models m), '[]'::jsonb),
    'prices', coalesce((select jsonb_agg(to_jsonb(p) order by p.model) from public.agent_model_prices p), '[]'::jsonb),
    'fx', coalesce((select value from public.app_settings where key = 'agent.fx'), '{}'::jsonb),
    'caps', coalesce((select value from public.app_settings where key = 'agent.spend_caps'), '{}'::jsonb),
    'kill_switch', public.agent_kill_switch_state());
end;
$$;
revoke all on function public.admin_get_agent_config() from public, anon;
grant execute on function public.admin_get_agent_config() to authenticated;

create or replace function public.admin_set_agent_model(
  p_role text, p_model text, p_fallback text, p_max_input integer, p_max_output integer,
  p_temperature numeric, p_enabled boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  update public.agent_models
     set model = p_model, fallback_model = nullif(trim(coalesce(p_fallback, '')), ''),
         max_input_tokens = p_max_input, max_output_tokens = p_max_output,
         temperature = p_temperature, enabled = p_enabled, updated_at = timezone('utc', now())
   where role = p_role;
  if not found then
    raise exception 'role_not_found' using errcode = 'P0002';
  end if;
  insert into public.audit_log (actor, action, table_name, payload)
  values (auth.uid()::text, 'agent_model_changed', 'agent_models',
          jsonb_build_object('role', p_role, 'model', p_model, 'enabled', p_enabled));
end;
$$;
revoke all on function public.admin_set_agent_model(text, text, text, integer, integer, numeric, boolean) from public, anon;
grant execute on function public.admin_set_agent_model(text, text, text, integer, integer, numeric, boolean) to authenticated;

create or replace function public.admin_set_agent_price(
  p_model text, p_input numeric, p_output numeric, p_cached numeric, p_confirmed boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  insert into public.agent_model_prices (model, input_usd_per_mtok, output_usd_per_mtok, cached_input_usd_per_mtok, confirmed)
  values (p_model, p_input, p_output, coalesce(p_cached, 0), p_confirmed)
  on conflict (model) do update
    set input_usd_per_mtok = excluded.input_usd_per_mtok, output_usd_per_mtok = excluded.output_usd_per_mtok,
        cached_input_usd_per_mtok = excluded.cached_input_usd_per_mtok, confirmed = excluded.confirmed,
        updated_at = timezone('utc', now());
  insert into public.audit_log (actor, action, table_name, payload)
  values (auth.uid()::text, 'agent_price_changed', 'agent_model_prices',
          jsonb_build_object('model', p_model, 'confirmed', p_confirmed));
end;
$$;
revoke all on function public.admin_set_agent_price(text, numeric, numeric, numeric, boolean) from public, anon;
grant execute on function public.admin_set_agent_price(text, numeric, numeric, numeric, boolean) to authenticated;

create or replace function public.admin_set_agent_caps(p_caps jsonb, p_fx jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if coalesce((p_caps->>'per_user_month_kobo')::int, 0) < 0 or coalesce((p_caps->>'per_mission_kobo')::int, 0) < 0
     or coalesce((p_caps->>'platform_day_kobo')::int, 0) < 0
     or coalesce((p_caps->>'alert_pct')::int, 80) not between 1 and 100
     or coalesce((p_fx->>'usd_ngn')::numeric, 1) <= 0 then
    raise exception 'invalid_caps' using errcode = '22023';
  end if;
  insert into public.app_settings (key, value) values ('agent.spend_caps', jsonb_build_object(
    'per_user_month_kobo', (p_caps->>'per_user_month_kobo')::int, 'per_mission_kobo', (p_caps->>'per_mission_kobo')::int,
    'platform_day_kobo', (p_caps->>'platform_day_kobo')::int, 'alert_pct', coalesce((p_caps->>'alert_pct')::int, 80)))
  on conflict (key) do update set value = excluded.value;
  insert into public.app_settings (key, value) values ('agent.fx', jsonb_build_object(
    'usd_ngn', (p_fx->>'usd_ngn')::numeric, 'confirmed', coalesce((p_fx->>'confirmed')::boolean, false)))
  on conflict (key) do update set value = excluded.value;
  insert into public.audit_log (actor, action, table_name, payload)
  values (auth.uid()::text, 'agent_caps_changed', 'app_settings', '{}'::jsonb);
end;
$$;
revoke all on function public.admin_set_agent_caps(jsonb, jsonb) from public, anon;
grant execute on function public.admin_set_agent_caps(jsonb, jsonb) to authenticated;

create or replace function public.admin_ai_cost_summary(p_days integer default 7)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'role', role, 'model', model, 'calls', calls, 'failures', failures,
      'input_tokens', tin, 'output_tokens', tout, 'cost_kobo', cost, 'avg_latency_ms', lat) order by cost desc)
    from (
      select role, model, count(*) as calls,
             count(*) filter (where outcome <> 'ok') as failures,
             sum(input_tokens) as tin, sum(output_tokens) as tout, sum(cost_kobo) as cost,
             round(avg(latency_ms))::int as lat
        from public.ai_call_log
       where created_at >= timezone('utc', now()) - make_interval(days => greatest(least(coalesce(p_days, 7), 90), 1))
       group by role, model) s), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_ai_cost_summary(integer) from public, anon;
grant execute on function public.admin_ai_cost_summary(integer) to authenticated;
