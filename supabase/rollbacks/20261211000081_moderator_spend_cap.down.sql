-- Down for 20261211000081: the gate and the record function as migration 68 had them (one shared cap, no moderator cap).
drop function if exists public.admin_get_moderator_cap();
drop function if exists public.admin_set_moderator_cap(integer, integer);
drop function if exists public.moderation_report_cap();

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

delete from public.app_settings where key = 'moderator.spend_cap';
