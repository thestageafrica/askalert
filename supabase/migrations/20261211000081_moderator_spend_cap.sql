-- The message checker gets its own daily spend cap, separate from the shared agent cap.
--   * Cap: app_settings 'moderator.spend_cap' {"day_kobo": ..., "alert_pct": 80}. Default 1,000,000 kobo (N10,000) a day,
--     about 2 to 3 times what 2,000 checked messages a day cost with Sonnet. Admin_super changes it (admin_set_moderator_cap).
--   * The checker's calls are counted only against its own cap. They no longer count towards the shared daily cap, and the
--     shared daily, per-user and per-mission caps no longer stop the checker.
--   * At 80 percent of its cap admins get an alert (once a day). At 100 percent the gate says 'cap_moderator'.
--   * 'cap_moderator' does what the 5-minute outage rule does, at once: the chat switches to rules only, admins are alerted, the
--     messages already waiting go to a person, and later messages are NOT sent to a person: the rules decide them. The probe
--     brings the checker back by itself when the cap resets (the next UTC day) or an admin raises it.
-- Down: supabase/rollbacks/20261211000081_moderator_spend_cap.down.sql
-- Rules: no personal data in alerts or logs; ids, counts and codes only.

insert into public.app_settings (key, value)
values ('moderator.spend_cap', jsonb_build_object('day_kobo', 1000000, 'alert_pct', 80))
on conflict (key) do nothing;

-- The gate (migration 68) with a branch for the moderator role.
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
  v_mod_cap jsonb := coalesce((select value from public.app_settings where key = 'moderator.spend_cap'), '{}'::jsonb);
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
    select count(*) filter (where outcome in ('error', 'timeout', 'rate_limited', 'overloaded')), max(created_at)
      into v_fails, v_last
      from (select outcome, created_at from public.ai_call_log
             where role = p_role and outcome in ('ok', 'error', 'timeout', 'rate_limited', 'overloaded')
             order by created_at desc limit v_thr) x;
    if v_fails >= v_thr and v_last > timezone('utc', now()) - make_interval(mins => v_cool) then
      v_deny := 'circuit_open';
    end if;
  end if;

  if p_role = 'moderator' then
    -- Its own cap only.
    if v_deny is null and (v_mod_cap->>'day_kobo') is not null then
      select coalesce(sum(cost_kobo), 0) into v_spent from public.ai_call_log
       where role = 'moderator' and created_at >= date_trunc('day', timezone('utc', now()));
      if v_spent >= (v_mod_cap->>'day_kobo')::int then v_deny := 'cap_moderator'; end if;
    end if;
  else
    if v_deny is null and (v_caps->>'platform_day_kobo') is not null then
      select coalesce(sum(cost_kobo), 0) into v_spent from public.ai_call_log
       where role <> 'moderator' and created_at >= date_trunc('day', timezone('utc', now()));
      if v_spent >= (v_caps->>'platform_day_kobo')::int then v_deny := 'cap_platform'; end if;
    end if;
    if v_deny is null and p_user_id is not null and (v_caps->>'per_user_month_kobo') is not null then
      select coalesce(sum(cost_kobo), 0) into v_spent from public.ai_call_log
       where user_id = p_user_id and role <> 'moderator' and created_at >= date_trunc('month', timezone('utc', now()));
      if v_spent >= (v_caps->>'per_user_month_kobo')::int then v_deny := 'cap_user'; end if;
    end if;
    if v_deny is null and p_request_id is not null and (v_caps->>'per_mission_kobo') is not null then
      select coalesce(sum(cost_kobo), 0) into v_spent from public.ai_call_log where request_id = p_request_id and role <> 'moderator';
      if v_spent >= (v_caps->>'per_mission_kobo')::int then v_deny := 'cap_mission'; end if;
    end if;
  end if;

  return jsonb_build_object(
    'allowed', v_deny is null, 'reason', v_deny, 'model', m.model, 'fallback_model', m.fallback_model,
    'max_input_tokens', m.max_input_tokens, 'max_output_tokens', m.max_output_tokens,
    'temperature', m.temperature);
end;
$$;
revoke all on function public.service_claude_gate(text, uuid, text) from public, anon, authenticated;
grant execute on function public.service_claude_gate(text, uuid, text) to service_role;

-- Record one call (migration 68), with the shared alert leaving the checker out and its own 80 percent alert.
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
  v_mod_cap jsonb := coalesce((select value from public.app_settings where key = 'moderator.spend_cap'), '{}'::jsonb);
  v_mod_pct integer := coalesce((v_mod_cap->>'alert_pct')::int, 80);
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

  if p_role = 'moderator' then
    if (v_mod_cap->>'day_kobo') is not null then
      select coalesce(sum(cost_kobo), 0) into v_spent from public.ai_call_log
       where role = 'moderator' and created_at >= date_trunc('day', timezone('utc', now()));
      if v_spent * 100 >= (v_mod_cap->>'day_kobo')::bigint * v_mod_pct then
        begin
          perform public.notify_admins(
            'system', 'Message checker spend is near its daily cap',
            'The message checker has used ' || v_mod_pct || ' percent of its own daily cap. At the cap, chat messages go through the rules only until the cap resets.',
            'moderator', null, '/messages-review/',
            'moderator_cap_alert:' || to_char(timezone('utc', now()), 'YYYY-MM-DD'), 'all', 'warn', 'admin_operations');
        exception when others then null;
        end;
      end if;
    end if;
  elsif (v_caps->>'platform_day_kobo') is not null then
    select coalesce(sum(cost_kobo), 0) into v_spent from public.ai_call_log
     where role <> 'moderator' and created_at >= date_trunc('day', timezone('utc', now()));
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

-- The cap was hit: switch to rules only at once and tell admins. Same end state as the 5-minute outage rule.
-- Nothing is released: what was waiting for the checker waits for a person. Later messages are decided by the rules.
create or replace function public.moderation_report_cap()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s jsonb;
  v_now timestamptz := timezone('utc', now());
begin
  if public.moderator_configured_mode() = 'off' then
    return jsonb_build_object('rules_only', false, 'changed', false);
  end if;
  select value into s from public.app_settings where key = 'moderator.state' for update;
  s := coalesce(s, '{}'::jsonb);
  if coalesce((s->>'rules_only')::boolean, false) then
    return jsonb_build_object('rules_only', true, 'changed', false);
  end if;
  s := jsonb_build_object('rules_only', true, 'first_failure_at', null, 'since', v_now, 'last_probe_at', s->'last_probe_at', 'reason', 'cap');
  update public.app_settings set value = s where key = 'moderator.state';
  begin
    perform public.notify_admins('system', 'Message checker hit its spend cap: rules only',
      'The message checker reached its own daily spend cap. Chat messages now go through the rules only until the cap resets or is raised. Waiting messages are with a person.',
      'moderator', null, '/messages-review/', 'mod_cap:' || to_char(v_now, 'YYYYMMDDHH24MI'), 'role', 'critical', 'admin_super');
    perform public.notify_admins('system', 'Message checker hit its spend cap: rules only',
      'The message checker reached its own daily spend cap. Chat messages now go through the rules only.',
      'moderator', null, '/messages-review/', 'mod_cap_ops:' || to_char(v_now, 'YYYYMMDDHH24MI'), 'role', 'critical', 'admin_operations');
  exception when others then null;
  end;
  perform public.moderation_to_person(id, 'cap') from public.moderation_reviews where state = 'pending_model';
  return jsonb_build_object('rules_only', true, 'changed', true);
end;
$$;
revoke all on function public.moderation_report_cap() from public, anon, authenticated;
grant execute on function public.moderation_report_cap() to service_role;

-- Admin: read and change the moderator's own cap (admin_super).
create or replace function public.admin_set_moderator_cap(p_day_kobo integer, p_alert_pct integer default 80)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_day_kobo is null or p_day_kobo < 0 or p_alert_pct is null or p_alert_pct not between 1 and 100 then
    raise exception 'invalid_cap' using errcode = '22023';
  end if;
  insert into public.app_settings (key, value) values ('moderator.spend_cap', jsonb_build_object('day_kobo', p_day_kobo, 'alert_pct', p_alert_pct))
  on conflict (key) do update set value = excluded.value;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'moderator_cap', 'app_settings', null, jsonb_build_object('day_kobo', p_day_kobo, 'alert_pct', p_alert_pct));
  return jsonb_build_object('ok', true, 'day_kobo', p_day_kobo, 'alert_pct', p_alert_pct);
end;
$$;
revoke all on function public.admin_set_moderator_cap(integer, integer) from public, anon;
grant execute on function public.admin_set_moderator_cap(integer, integer) to authenticated;

create or replace function public.admin_get_moderator_cap()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_cap jsonb := coalesce((select value from public.app_settings where key = 'moderator.spend_cap'), '{}'::jsonb);
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return v_cap || jsonb_build_object('spent_today_kobo',
    (select coalesce(sum(cost_kobo), 0) from public.ai_call_log where role = 'moderator' and created_at >= date_trunc('day', timezone('utc', now()))));
end;
$$;
revoke all on function public.admin_get_moderator_cap() from public, anon;
grant execute on function public.admin_get_moderator_cap() to authenticated;
