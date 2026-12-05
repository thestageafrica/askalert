-- Prompt 85: agent kill switch, decision log, hub concierge turn (rules-first).
-- Down: supabase/rollbacks/20260378000001_agent_orchestrator_p85.down.sql

insert into public.app_settings (key, value)
values
  ('agent.kill_switch', '{"enabled": false, "conversationIds": []}'::jsonb),
  ('agent.default_model', '{"routine": "claude-haiku-4-5-20251001", "hard": "claude-sonnet-4-5-20250929"}'::jsonb)
on conflict (key) do nothing;

create table if not exists public.agent_decisions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default timezone('utc', now()),
  request_id uuid references public.requests (id) on delete set null,
  conversation_id uuid references public.conversations (id) on delete set null,
  user_id uuid,
  role text not null
    check (role in (
      'intake', 'buyer_concierge', 'vendor_liaison',
      'negotiator', 'summariser', 'moderator', 'orchestrator'
    )),
  mode text,
  outcome text not null
    check (outcome in (
      'replied', 'suggestion', 'blocked', 'handoff',
      'fallback', 'killed', 'budget_stop', 'error'
    )),
  model text,
  input_tokens int not null default 0 check (input_tokens >= 0),
  output_tokens int not null default 0 check (output_tokens >= 0),
  flags jsonb not null default '[]'::jsonb,
  summary text not null default '',
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists agent_decisions_created_idx
  on public.agent_decisions (created_at desc);
create index if not exists agent_decisions_request_idx
  on public.agent_decisions (request_id);
create index if not exists agent_decisions_conversation_idx
  on public.agent_decisions (conversation_id);

alter table public.agent_decisions enable row level security;

drop policy if exists agent_decisions_service_all on public.agent_decisions;
create policy agent_decisions_service_all on public.agent_decisions
  for all to service_role using (true) with check (true);

drop policy if exists agent_decisions_admin_select on public.agent_decisions;
create policy agent_decisions_admin_select on public.agent_decisions
  for select to authenticated
  using (public.is_admin());

grant select on table public.agent_decisions to authenticated;
grant select, insert, update, delete on table public.agent_decisions to service_role;

create or replace function public.agent_kill_switch_state()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select value from public.app_settings where key = 'agent.kill_switch'),
    '{"enabled": false, "conversationIds": []}'::jsonb
  );
$$;

create or replace function public.agent_is_killed(p_conversation_id uuid default null)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cfg jsonb := public.agent_kill_switch_state();
begin
  if coalesce((v_cfg ->> 'enabled')::boolean, false) then
    return true;
  end if;
  if p_conversation_id is null then
    return false;
  end if;
  return exists (
    select 1
      from jsonb_array_elements_text(coalesce(v_cfg -> 'conversationIds', '[]'::jsonb)) x
     where x = p_conversation_id::text
  );
end;
$$;

create or replace function public.admin_set_agent_kill_switch(
  p_enabled boolean,
  p_conversation_ids uuid[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_value jsonb;
begin
  if not public.is_admin() or not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_value := jsonb_build_object(
    'enabled', coalesce(p_enabled, false),
    'conversationIds', to_jsonb(coalesce(p_conversation_ids, '{}'::uuid[]))
  );
  insert into public.app_settings (key, value)
  values ('agent.kill_switch', v_value)
  on conflict (key) do update set value = excluded.value, updated_at = timezone('utc', now());

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text,
    'agent_kill_switch_updated',
    'app_settings',
    null,
    v_value
  );

  return v_value;
end;
$$;

create or replace function public.agent_record_decision(
  p_role text,
  p_outcome text,
  p_request_id uuid default null,
  p_conversation_id uuid default null,
  p_user_id uuid default null,
  p_mode text default null,
  p_model text default null,
  p_input_tokens int default 0,
  p_output_tokens int default 0,
  p_flags jsonb default '[]'::jsonb,
  p_summary text default '',
  p_metadata jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  -- Callable from other security-definer RPCs (buyer negotiation, hub turns).
  -- Direct clients are limited by GRANT EXECUTE (service_role / admin list paths).

  insert into public.agent_decisions (
    request_id, conversation_id, user_id, role, mode, outcome,
    model, input_tokens, output_tokens, flags, summary, metadata
  )
  values (
    p_request_id, p_conversation_id, p_user_id, p_role, p_mode, p_outcome,
    p_model, greatest(coalesce(p_input_tokens, 0), 0), greatest(coalesce(p_output_tokens, 0), 0),
    coalesce(p_flags, '[]'::jsonb), coalesce(p_summary, ''), coalesce(p_metadata, '{}'::jsonb)
  )
  returning id into v_id;

  if p_user_id is not null and coalesce(p_input_tokens, 0) + coalesce(p_output_tokens, 0) > 0 then
    insert into public.usage_events (user_id, request_id, type, units, est_cost_minor)
    values (
      p_user_id,
      p_request_id::text,
      'ai_tokens',
      greatest(coalesce(p_input_tokens, 0) + coalesce(p_output_tokens, 0), 1),
      0
    );
  end if;

  if p_user_id is not null and p_outcome in ('replied', 'suggestion') then
    insert into public.usage_events (user_id, request_id, type, units, est_cost_minor)
    values (
      p_user_id,
      p_request_id::text,
      'ai_suggestion',
      1,
      0
    );
  end if;

  return v_id;
end;
$$;

-- Rules-first concierge for hub inbound (no model). Used by process-jobs / verify.
create or replace function public.agent_hub_concierge_turn(
  p_conversation_id uuid,
  p_question text,
  p_send boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conv public.conversations%rowtype;
  v_req public.requests%rowtype;
  v_quotes int := 0;
  v_contacted int := 0;
  v_booking text;
  v_body text;
  v_kind text := 'status';
  v_handoff boolean := false;
  v_decision uuid;
  v_msg jsonb;
  v_q text := lower(trim(coalesce(p_question, '')));
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_conv from public.conversations where id = p_conversation_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_conversation');
  end if;

  if public.agent_is_killed(p_conversation_id) then
    v_decision := public.agent_record_decision(
      'buyer_concierge', 'killed', v_conv.request_id, p_conversation_id, null,
      null, null, 0, 0, '[]'::jsonb, 'Kill switch on'
    );
    return jsonb_build_object('ok', true, 'killed', true, 'decision_id', v_decision);
  end if;

  if v_conv.status = 'taken_over' then
    v_decision := public.agent_record_decision(
      'buyer_concierge', 'blocked', v_conv.request_id, p_conversation_id, null,
      null, null, 0, 0, '["taken_over"]'::jsonb, 'Human takeover active'
    );
    return jsonb_build_object('ok', true, 'taken_over', true, 'decision_id', v_decision);
  end if;

  if v_conv.request_id is not null then
    select * into v_req from public.requests where id = v_conv.request_id;
    select count(*)::int into v_quotes
      from public.quotes q
     where q.request_id = v_conv.request_id
       and q.status not in ('draft', 'withdrawn');
    select count(*)::int into v_contacted
      from public.vendor_leads l
     where l.request_id = v_conv.request_id;
    select b.status::text into v_booking
      from public.bookings b
      join public.missions m on m.id = b.mission_id
     where m.request_id = v_conv.request_id
     order by b.created_at desc
     limit 1;
  end if;

  if v_q ~ '(human|person|talk to|customer care|angry|refund)' then
    v_kind := 'handoff';
    v_handoff := true;
    v_body := 'I am connecting you to a team member. They will continue from here.';
  elsif v_q ~ '(crypto|bitcoin|lottery|homework|weather|football|politics)' then
    v_kind := 'off_topic';
    v_body := 'I can only help with your AskAlert request, quotes and booking.';
  else
    v_body := format(
      'Request %s · status: %s · %s vendor%s contacted · %s quote%s%s.',
      coalesce(v_req.request_ref, 'open'),
      lower(replace(coalesce(v_req.lifecycle::text, 'matching'), '_', ' ')),
      v_contacted,
      case when v_contacted = 1 then '' else 's' end,
      v_quotes,
      case when v_quotes = 1 then '' else 's' end,
      case when v_booking is not null then format(' · booking: %s', v_booking) else '' end
    );
  end if;

  if p_send and not v_handoff then
    v_msg := public.conversation_send(
      p_conversation_id,
      v_body,
      'in_app',
      'agent'
    );
  end if;

  v_decision := public.agent_record_decision(
    'buyer_concierge',
    case when v_handoff then 'handoff' else 'replied' end,
    v_conv.request_id,
    p_conversation_id,
    v_req.buyer_user_id,
    coalesce(v_req.need_payload->>'involvement', 'assist'),
    'rules',
    0,
    0,
    case when v_handoff then '["handoff"]'::jsonb else '[]'::jsonb end,
    left(v_body, 240),
    jsonb_build_object('kind', v_kind, 'quote_count', v_quotes)
  );

  return jsonb_build_object(
    'ok', true,
    'kind', v_kind,
    'body', v_body,
    'handoff', v_handoff,
    'decision_id', v_decision,
    'sent', v_msg
  );
end;
$$;

create or replace function public.admin_list_agent_decisions(
  p_limit int default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.created_at desc), '[]'::jsonb)
    into v_rows
    from (
      select *
        from public.agent_decisions
       order by created_at desc
       limit greatest(1, least(coalesce(p_limit, 50), 200))
    ) t;
  return jsonb_build_object(
    'kill_switch', public.agent_kill_switch_state(),
    'decisions', coalesce(v_rows, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.agent_kill_switch_state() from public;
grant execute on function public.agent_kill_switch_state() to authenticated, service_role;
revoke all on function public.agent_is_killed(uuid) from public;
grant execute on function public.agent_is_killed(uuid) to authenticated, service_role;
revoke all on function public.admin_set_agent_kill_switch(boolean, uuid[]) from public;
grant execute on function public.admin_set_agent_kill_switch(boolean, uuid[]) to authenticated;
revoke all on function public.agent_record_decision(text, text, uuid, uuid, uuid, text, text, int, int, jsonb, text, jsonb) from public;
grant execute on function public.agent_record_decision(text, text, uuid, uuid, uuid, text, text, int, int, jsonb, text, jsonb) to service_role;
revoke all on function public.agent_hub_concierge_turn(uuid, text, boolean) from public;
grant execute on function public.agent_hub_concierge_turn(uuid, text, boolean) to service_role;
revoke all on function public.admin_list_agent_decisions(int) from public;
grant execute on function public.admin_list_agent_decisions(int) to authenticated;
