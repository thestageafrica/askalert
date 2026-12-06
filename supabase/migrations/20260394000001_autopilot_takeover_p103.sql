-- Prompt 103: Autopilot negotiation + buyer/admin take-over on top of Assist (P102) and negotiation (P86).
-- Down: supabase/rollbacks/20260394000001_autopilot_takeover_p103.down.sql

-- ---------------------------------------------------------------------------
-- 1. Extend negotiation_sessions for per-vendor take-over
-- ---------------------------------------------------------------------------
alter table public.negotiation_sessions
  add column if not exists buyer_controlled boolean not null default false;

alter table public.negotiation_sessions
  add column if not exists control_note text;

-- ---------------------------------------------------------------------------
-- 2. autopilot_runs — request-level Autopilot session + control state
-- ---------------------------------------------------------------------------
create table if not exists public.autopilot_runs (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  buyer_user_id uuid not null references auth.users (id) on delete cascade,
  control_state text not null default 'AUTOPILOT_ACTIVE'
    check (control_state in (
      'AUTOPILOT_ACTIVE', 'PAUSED', 'BUYER_CONTROLLED', 'ADMIN_CONTROLLED', 'STOPPED'
    )),
  ceiling_minor int,
  target_minor int,
  priorities jsonb not null default '["price","speed"]'::jsonb,
  max_rounds int not null default 3 check (max_rounds between 1 and 8),
  allow_date_flexibility boolean not null default false,
  estimated_credits int not null default 0 check (estimated_credits >= 0),
  credits_spent int not null default 0 check (credits_spent >= 0),
  stop_reason text,
  saved_state jsonb not null default '{}'::jsonb,
  shortlist jsonb,
  confirmed_at timestamptz not null default timezone('utc', now()),
  started_at timestamptz not null default timezone('utc', now()),
  paused_at timestamptz,
  stopped_at timestamptz,
  updated_at timestamptz not null default timezone('utc', now()),
  unique (request_id)
);

create index if not exists autopilot_runs_buyer_idx
  on public.autopilot_runs (buyer_user_id, control_state);

create index if not exists autopilot_runs_state_idx
  on public.autopilot_runs (control_state, updated_at desc);

drop trigger if exists autopilot_runs_set_updated_at on public.autopilot_runs;
create trigger autopilot_runs_set_updated_at
before update on public.autopilot_runs
for each row execute function public.set_updated_at();

alter table public.autopilot_runs enable row level security;

drop policy if exists autopilot_runs_service on public.autopilot_runs;
create policy autopilot_runs_service on public.autopilot_runs
  for all to service_role using (true) with check (true);

drop policy if exists autopilot_runs_buyer on public.autopilot_runs;
create policy autopilot_runs_buyer on public.autopilot_runs
  for select to authenticated
  using (buyer_user_id = auth.uid());

drop policy if exists autopilot_runs_admin on public.autopilot_runs;
create policy autopilot_runs_admin on public.autopilot_runs
  for select to authenticated using (public.is_admin());

grant select on table public.autopilot_runs to authenticated;
grant select, insert, update, delete on table public.autopilot_runs to service_role;

-- ---------------------------------------------------------------------------
-- 3. Estimate + confirm Autopilot
-- ---------------------------------------------------------------------------
create or replace function public.buyer_estimate_autopilot_cost(p_request_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.requests%rowtype;
  v_wallet public.credit_wallets;
  v_session int := public.entitlement_credit_cost('autopilot_session');
  v_ai int := public.entitlement_credit_cost('ai_call');
  v_expected_ai int := 6;
  v_estimated int;
  v_features jsonb;
  v_sub public.subscriptions;
  v_allowed boolean := false;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_req from public.requests where id = p_request_id;
  if not found or v_req.buyer_user_id is distinct from v_uid then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_sub := public.ensure_plan_assignment(v_uid, 'buyer');
  v_features := public.plan_features_for_subscription(v_sub);
  v_allowed := coalesce((v_features->>'autopilotEnabled')::boolean, false);
  v_wallet := public.ensure_credit_wallet(v_uid, 'buyer');
  v_estimated := greatest(v_session, 0) + greatest(v_ai, 0) * v_expected_ai;

  return jsonb_build_object(
    'ok', true,
    'allowed', v_allowed,
    'estimated_credits', v_estimated,
    'breakdown', jsonb_build_object(
      'autopilot_session', v_session,
      'ai_calls', v_ai * v_expected_ai,
      'expected_ai_calls', v_expected_ai
    ),
    'wallet_balance_minor', v_wallet.balance_minor,
    'remaining_after', greatest(v_wallet.balance_minor - v_estimated, 0),
    'message', case
      when not v_allowed then 'Autopilot needs Starter (or credits). You can use Assist instead.'
      else format(
        'About %s credits for this Autopilot session (session + AI turns). You have %s credits left.',
        v_estimated,
        v_wallet.balance_minor
      )
    end
  );
end;
$$;

revoke all on function public.buyer_estimate_autopilot_cost(uuid) from public;
grant execute on function public.buyer_estimate_autopilot_cost(uuid) to authenticated;

create or replace function public.buyer_confirm_autopilot(
  p_request_id uuid,
  p_settings jsonb default '{}'::jsonb,
  p_confirm boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.requests%rowtype;
  v_estimate jsonb;
  v_ent jsonb;
  v_run public.autopilot_runs%rowtype;
  v_clean jsonb;
  v_ceiling int;
  v_target int;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_req from public.requests where id = p_request_id for update;
  if not found or v_req.buyer_user_id is distinct from v_uid then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_estimate := public.buyer_estimate_autopilot_cost(p_request_id);
  if coalesce((v_estimate->>'allowed')::boolean, false) is not true
     and (v_estimate->>'wallet_balance_minor')::int < coalesce((v_estimate->>'estimated_credits')::int, 1) then
    return jsonb_build_object(
      'ok', false,
      'code', 'plan_blocked',
      'estimate', v_estimate,
      'message', coalesce(v_estimate->>'message', 'Autopilot is not available on your plan.')
    );
  end if;

  if not coalesce(p_confirm, false) then
    return jsonb_build_object(
      'ok', true,
      'needs_confirmation', true,
      'estimate', v_estimate,
      'message', 'Confirm to start Autopilot with these settings.'
    );
  end if;

  -- Persist negotiation settings (ceiling etc.) before metering.
  v_clean := public.buyer_upsert_negotiation_settings(
    p_request_id,
    coalesce(p_settings, '{}'::jsonb) || jsonb_build_object(
      'ceilingMinor', coalesce(
        (p_settings->>'ceilingMinor')::int,
        v_req.budget_max_minor
      )
    )
  );
  v_ceiling := (v_clean->>'ceilingMinor')::int;
  v_target := (v_clean->>'targetMinor')::int;

  begin
    v_ent := public.consume_entitlement(
      v_uid,
      'buyer',
      'autopilot_session',
      jsonb_build_object('request_id', p_request_id::text),
      'autopilot_session:' || p_request_id::text || ':' || gen_random_uuid()::text
    );
  exception when others then
    return jsonb_build_object(
      'ok', false,
      'code', 'credits_out',
      'message', 'Not enough Autopilot credits. Continue in Assist or take over messaging yourself.',
      'estimate', v_estimate
    );
  end;

  if coalesce(v_ent->>'outcome', '') = 'block' then
    return jsonb_build_object(
      'ok', false,
      'code', 'credits_out',
      'message', coalesce(v_ent->>'reason', 'Not enough Autopilot credits.'),
      'estimate', v_estimate,
      'entitlement', v_ent
    );
  end if;

  update public.requests
     set need_payload = coalesce(need_payload, '{}'::jsonb) || jsonb_build_object('involvement', 'autopilot'),
         updated_at = timezone('utc', now())
   where id = p_request_id;

  insert into public.autopilot_runs (
    request_id, buyer_user_id, control_state,
    ceiling_minor, target_minor, priorities, max_rounds,
    allow_date_flexibility, estimated_credits, credits_spent, saved_state
  )
  values (
    p_request_id,
    v_uid,
    'AUTOPILOT_ACTIVE',
    v_ceiling,
    v_target,
    coalesce(v_clean->'priorities', '["price","speed"]'::jsonb),
    coalesce((v_clean->>'maxRounds')::int, 3),
    coalesce((v_clean->>'allowDateFlexibility')::boolean, false),
    coalesce((v_estimate->>'estimated_credits')::int, 0),
    coalesce(public.entitlement_credit_cost('autopilot_session'), 0),
    jsonb_build_object('settings', v_clean)
  )
  on conflict (request_id) do update
    set control_state = 'AUTOPILOT_ACTIVE',
        ceiling_minor = excluded.ceiling_minor,
        target_minor = excluded.target_minor,
        priorities = excluded.priorities,
        max_rounds = excluded.max_rounds,
        allow_date_flexibility = excluded.allow_date_flexibility,
        estimated_credits = excluded.estimated_credits,
        credits_spent = public.autopilot_runs.credits_spent
          + coalesce(public.entitlement_credit_cost('autopilot_session'), 0),
        stop_reason = null,
        stopped_at = null,
        paused_at = null,
        shortlist = null,
        saved_state = excluded.saved_state,
        confirmed_at = timezone('utc', now()),
        updated_at = timezone('utc', now())
  returning * into v_run;

  insert into public.agent_decisions (
    request_id, user_id, role, mode, outcome, model, flags, summary, metadata
  )
  values (
    p_request_id, v_uid, 'negotiator', 'autopilot', 'replied', 'rules',
    '["autopilot_start"]'::jsonb,
    'Autopilot confirmed',
    jsonb_build_object('run_id', v_run.id, 'estimated_credits', v_run.estimated_credits)
  );

  return jsonb_build_object(
    'ok', true,
    'run_id', v_run.id,
    'control_state', v_run.control_state,
    'estimate', v_estimate,
    'entitlement', v_ent,
    'settings', v_clean,
    'message', 'Autopilot is on. AskAlert will negotiate within your ceiling — you approve the final deal.'
  );
end;
$$;

revoke all on function public.buyer_confirm_autopilot(uuid, jsonb, boolean) from public;
grant execute on function public.buyer_confirm_autopilot(uuid, jsonb, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Buyer control: pause / resume / stop / take-over / hand-back
-- ---------------------------------------------------------------------------
create or replace function public.buyer_autopilot_control(
  p_request_id uuid,
  p_action text,
  p_vendor_profile_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_run public.autopilot_runs%rowtype;
  v_action text := lower(trim(coalesce(p_action, '')));
  v_conv uuid;
  v_summary text;
  v_session public.negotiation_sessions%rowtype;
  v_alias text;
  v_vendor_line text := 'The buyer is now replying directly';
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_run from public.autopilot_runs where request_id = p_request_id for update;
  if not found or v_run.buyer_user_id is distinct from v_uid then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if v_action not in ('pause', 'resume', 'stop', 'take_over_vendor', 'take_over_all', 'hand_back') then
    raise exception 'bad_action' using errcode = '22023';
  end if;

  if v_run.control_state = 'ADMIN_CONTROLLED' and v_action <> 'stop' then
    return jsonb_build_object('ok', false, 'code', 'admin_controlled', 'message', 'AskAlert team has this request.');
  end if;
  if v_run.control_state = 'STOPPED' and v_action not in ('hand_back') then
    return jsonb_build_object('ok', false, 'code', 'stopped', 'message', 'Autopilot already stopped. Confirm again to restart.');
  end if;

  if v_action = 'pause' then
    if v_run.control_state <> 'AUTOPILOT_ACTIVE' then
      return jsonb_build_object('ok', false, 'code', 'bad_state', 'control_state', v_run.control_state);
    end if;
    update public.autopilot_runs
       set control_state = 'PAUSED', paused_at = timezone('utc', now())
     where id = v_run.id;
    -- Cancel in-flight Assist drafts on this request.
    update public.agent_suggestions
       set status = 'cancelled', updated_at = timezone('utc', now())
     where request_id = p_request_id and status = 'pending';
    return jsonb_build_object('ok', true, 'control_state', 'PAUSED');
  end if;

  if v_action = 'resume' then
    if v_run.control_state <> 'PAUSED' then
      return jsonb_build_object('ok', false, 'code', 'bad_state', 'control_state', v_run.control_state);
    end if;
    update public.autopilot_runs
       set control_state = 'AUTOPILOT_ACTIVE', paused_at = null
     where id = v_run.id;
    return jsonb_build_object('ok', true, 'control_state', 'AUTOPILOT_ACTIVE');
  end if;

  if v_action = 'stop' then
    update public.autopilot_runs
       set control_state = 'STOPPED',
           stop_reason = 'buyer_stop',
           stopped_at = timezone('utc', now())
     where id = v_run.id;
    update public.agent_suggestions
       set status = 'cancelled', updated_at = timezone('utc', now())
     where request_id = p_request_id and status = 'pending';
    return jsonb_build_object('ok', true, 'control_state', 'STOPPED', 'stop_reason', 'buyer_stop');
  end if;

  if v_action = 'take_over_vendor' then
    if p_vendor_profile_id is null then
      raise exception 'vendor_required' using errcode = '22023';
    end if;
    update public.negotiation_sessions
       set buyer_controlled = true,
           control_note = 'buyer_takeover',
           updated_at = timezone('utc', now())
     where request_id = p_request_id and vendor_profile_id = p_vendor_profile_id
    returning * into v_session;

    if not found then
      -- Ensure a session row so later Autopilot skips this vendor.
      perform public.negotiation_ensure_session(p_request_id, p_vendor_profile_id, null);
      update public.negotiation_sessions
         set buyer_controlled = true, control_note = 'buyer_takeover'
       where request_id = p_request_id and vendor_profile_id = p_vendor_profile_id
      returning * into v_session;
    end if;

    update public.agent_suggestions s
       set status = 'cancelled', updated_at = timezone('utc', now())
      from public.conversations c
     where s.conversation_id = c.id
       and s.status = 'pending'
       and c.request_id = p_request_id
       and exists (
         select 1 from public.conversation_participants cp
          where cp.conversation_id = c.id and cp.vendor_profile_id = p_vendor_profile_id
       );

    select c.id into v_conv
      from public.conversations c
     where c.request_id = p_request_id and c.kind = 'buyer_vendor'
       and exists (
         select 1 from public.conversation_participants cp
          where cp.conversation_id = c.id and cp.vendor_profile_id = p_vendor_profile_id
       )
     limit 1;

    select coalesce(nullif(vp.business_name, ''), vp.display_name, 'Vendor') into v_alias
      from public.vendor_profiles vp where vp.id = p_vendor_profile_id;

    v_summary := format(
      'Summary for %s: Status %s, round %s. Their latest offer ₦%s. Last counter ₦%s. You are replying directly now. Masking still applies.',
      coalesce(v_alias, 'Vendor'),
      coalesce(v_session.state, 'OPENING'),
      coalesce(v_session.round, 0),
      to_char(round(coalesce(v_session.last_vendor_amount_minor, 0) / 100.0), 'FM999,999,999'),
      to_char(round(coalesce(v_session.last_buyer_amount_minor, 0) / 100.0), 'FM999,999,999')
    );

    -- Neutral vendor line + buyer summary (direct insert; buyer JWT cannot send as system).
    if v_conv is not null then
      insert into public.messages (
        conversation_id, sender_role, channel, direction, kind, body, status, flags
      ) values
        (v_conv, 'system', 'app', 'out', 'system', v_vendor_line, 'sent',
         '{"hub_channel":"in_app","system":"buyer_takeover"}'::jsonb),
        (v_conv, 'system', 'app', 'out', 'system', v_summary, 'sent',
         '{"hub_channel":"in_app","system":"buyer_takeover_summary"}'::jsonb);
      update public.conversations set updated_at = timezone('utc', now()) where id = v_conv;
    end if;

    insert into public.agent_decisions (
      request_id, conversation_id, user_id, role, mode, outcome, flags, summary, metadata
    ) values (
      p_request_id, v_conv, v_uid, 'negotiator', 'autopilot', 'handoff',
      '["buyer_takeover_vendor"]'::jsonb, left(v_summary, 240),
      jsonb_build_object('vendor_profile_id', p_vendor_profile_id)
    );

    return jsonb_build_object(
      'ok', true,
      'control_state', v_run.control_state,
      'vendor_controlled', true,
      'vendor_profile_id', p_vendor_profile_id,
      'summary', v_summary,
      'vendor_line', v_vendor_line
    );
  end if;

  if v_action = 'take_over_all' then
    update public.autopilot_runs
       set control_state = 'BUYER_CONTROLLED',
           saved_state = coalesce(saved_state, '{}'::jsonb) || jsonb_build_object(
             'prior_state', control_state,
             'ceiling_minor', ceiling_minor,
             'target_minor', target_minor
           )
     where id = v_run.id;

    update public.negotiation_sessions
       set buyer_controlled = true, control_note = 'buyer_takeover_all'
     where request_id = p_request_id and state not in ('AGREED', 'WITHDRAWN', 'EXPIRED');

    update public.agent_suggestions
       set status = 'cancelled', updated_at = timezone('utc', now())
     where request_id = p_request_id and status = 'pending';

    for v_conv in
      select c.id
        from public.conversations c
       where c.request_id = p_request_id and c.kind = 'buyer_vendor'
    loop
      insert into public.messages (
        conversation_id, sender_role, channel, direction, kind, body, status, flags
      ) values (
        v_conv, 'system', 'app', 'out', 'system', v_vendor_line, 'sent',
        '{"hub_channel":"in_app","system":"buyer_takeover_all"}'::jsonb
      );
      update public.conversations set updated_at = timezone('utc', now()) where id = v_conv;
    end loop;

    return jsonb_build_object(
      'ok', true,
      'control_state', 'BUYER_CONTROLLED',
      'vendor_line', v_vendor_line,
      'message', 'You are in control of every vendor chat. Hand back any time.'
    );
  end if;

  -- hand_back
  if v_action = 'hand_back' then
    if v_run.control_state not in ('BUYER_CONTROLLED', 'PAUSED', 'STOPPED') then
      -- Also allow handing back a single vendor while request stays active.
      if p_vendor_profile_id is not null then
        update public.negotiation_sessions
           set buyer_controlled = false,
               control_note = 'hand_back',
               updated_at = timezone('utc', now())
         where request_id = p_request_id and vendor_profile_id = p_vendor_profile_id;
        -- Refresh ceiling from current settings into saved state.
        update public.autopilot_runs
           set ceiling_minor = coalesce(
                 (public.negotiation_settings_for(p_request_id)->>'ceilingMinor')::int,
                 ceiling_minor
               ),
               target_minor = coalesce(
                 (public.negotiation_settings_for(p_request_id)->>'targetMinor')::int,
                 target_minor
               ),
               control_state = case
                 when control_state in ('STOPPED', 'ADMIN_CONTROLLED') then control_state
                 else 'AUTOPILOT_ACTIVE'
               end,
               stop_reason = case when control_state = 'STOPPED' then stop_reason else null end
         where id = v_run.id
        returning * into v_run;
        return jsonb_build_object(
          'ok', true,
          'control_state', v_run.control_state,
          'vendor_profile_id', p_vendor_profile_id,
          'handed_back_vendor', true
        );
      end if;
      return jsonb_build_object('ok', false, 'code', 'bad_state', 'control_state', v_run.control_state);
    end if;

    update public.negotiation_sessions
       set buyer_controlled = false, control_note = 'hand_back'
     where request_id = p_request_id and buyer_controlled = true;

    update public.autopilot_runs
       set control_state = 'AUTOPILOT_ACTIVE',
           ceiling_minor = coalesce(
             (public.negotiation_settings_for(p_request_id)->>'ceilingMinor')::int,
             ceiling_minor
           ),
           target_minor = coalesce(
             (public.negotiation_settings_for(p_request_id)->>'targetMinor')::int,
             target_minor
           ),
           stop_reason = null,
           stopped_at = null,
           paused_at = null,
           saved_state = coalesce(saved_state, '{}'::jsonb) || jsonb_build_object(
             'handed_back_at', timezone('utc', now())
           )
     where id = v_run.id
    returning * into v_run;

    return jsonb_build_object(
      'ok', true,
      'control_state', 'AUTOPILOT_ACTIVE',
      'message', 'Autopilot resumed from your saved state with the updated ceiling.'
    );
  end if;

  return jsonb_build_object('ok', false, 'code', 'unhandled');
end;
$$;

revoke all on function public.buyer_autopilot_control(uuid, text, uuid) from public;
grant execute on function public.buyer_autopilot_control(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Admin take-over (all channels) + notify buyer
-- ---------------------------------------------------------------------------
create or replace function public.admin_autopilot_takeover(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_run public.autopilot_runs%rowtype;
  v_conv uuid;
  v_req public.requests%rowtype;
  v_team_line text := 'A team member from AskAlert joined this chat';
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  select * into v_req from public.requests where id = p_request_id;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;

  select * into v_run from public.autopilot_runs where request_id = p_request_id for update;
  if found then
    update public.autopilot_runs
       set control_state = 'ADMIN_CONTROLLED',
           stop_reason = 'admin_takeover',
           saved_state = coalesce(saved_state, '{}'::jsonb) || jsonb_build_object(
             'admin_id', auth.uid(),
             'taken_at', timezone('utc', now())
           )
     where id = v_run.id;
  else
    insert into public.autopilot_runs (
      request_id, buyer_user_id, control_state, stop_reason, estimated_credits
    ) values (
      p_request_id, v_req.buyer_user_id, 'ADMIN_CONTROLLED', 'admin_takeover', 0
    );
  end if;

  update public.agent_suggestions
     set status = 'cancelled', updated_at = timezone('utc', now())
   where request_id = p_request_id and status = 'pending';

  for v_conv in
    select c.id from public.conversations c where c.request_id = p_request_id
  loop
    update public.conversations
       set status = 'taken_over',
           taken_over_by = auth.uid(),
           taken_over_at = timezone('utc', now())
     where id = v_conv;
    insert into public.messages (
      conversation_id, sender_role, channel, direction, kind, body, status, flags
    ) values (
      v_conv, 'admin', 'app', 'out', 'system',
      'AskAlert team' || E'\n\n' || v_team_line,
      'sent',
      jsonb_build_object('hub_channel', 'in_app', 'system', 'admin_takeover', 'display_name', 'AskAlert team')
    );
    update public.conversations set updated_at = timezone('utc', now()) where id = v_conv;
  end loop;

  -- Notify buyer via fanout when available.
  begin
    perform public.buyer_fanout_milestone(
      p_request_id,
      'admin_joined',
      jsonb_build_object('message', 'AskAlert team joined your chats and paused Autopilot.'),
      false
    );
  exception when others then
    null;
  end;

  insert into public.agent_decisions (
    request_id, user_id, role, mode, outcome, flags, summary, metadata
  ) values (
    p_request_id, auth.uid(), 'orchestrator', 'autopilot', 'handoff',
    '["admin_takeover"]'::jsonb, 'Admin took over Autopilot',
    jsonb_build_object('label', 'AskAlert team')
  );

  return jsonb_build_object(
    'ok', true,
    'control_state', 'ADMIN_CONTROLLED',
    'label', 'AskAlert team',
    'message', 'Agent stopped on all channels. Buyer notified.'
  );
end;
$$;

revoke all on function public.admin_autopilot_takeover(uuid) from public;
grant execute on function public.admin_autopilot_takeover(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Autopilot turn — draft, policy-check, SEND (never accept for buyer)
-- ---------------------------------------------------------------------------
create or replace function public.agent_hub_autopilot_turn(
  p_conversation_id uuid,
  p_vendor_message text,
  p_trigger_message_id uuid default null,
  p_draft_override text default null,
  p_amount_minor int default null,
  p_model text default 'rules',
  p_input_tokens int default 0,
  p_output_tokens int default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conv public.conversations%rowtype;
  v_req public.requests%rowtype;
  v_run public.autopilot_runs%rowtype;
  v_vendor uuid;
  v_session_id uuid;
  v_session public.negotiation_sessions%rowtype;
  v_settings jsonb;
  v_ceiling int;
  v_target int;
  v_amount int;
  v_draft text;
  v_ent jsonb;
  v_decision uuid;
  v_last_vendor int;
  v_quote public.quotes%rowtype;
  v_parsed int;
  v_q text := trim(coalesce(p_vendor_message, ''));
  v_naira numeric;
  v_loop boolean := false;
  v_recent_amounts int[];
  v_stop_reason text;
  v_prev_claims text := current_setting('request.jwt.claims', true);
begin
  select * into v_conv from public.conversations where id = p_conversation_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_conversation');
  end if;
  if v_conv.kind <> 'buyer_vendor' then
    return jsonb_build_object('ok', false, 'reason', 'not_buyer_vendor');
  end if;
  if public.agent_is_killed(p_conversation_id) then
    v_decision := public.agent_record_decision(
      'negotiator', 'killed', v_conv.request_id, p_conversation_id, null,
      'autopilot', null, 0, 0, '[]'::jsonb, 'Kill switch on — Autopilot stopped'
    );
    update public.autopilot_runs
       set control_state = 'STOPPED', stop_reason = 'kill_switch', stopped_at = timezone('utc', now())
     where request_id = v_conv.request_id and control_state = 'AUTOPILOT_ACTIVE';
    return jsonb_build_object('ok', true, 'killed', true, 'decision_id', v_decision);
  end if;
  if v_conv.status = 'taken_over' then
    return jsonb_build_object('ok', true, 'taken_over', true);
  end if;
  if v_conv.request_id is null then
    return jsonb_build_object('ok', false, 'reason', 'no_request');
  end if;

  select * into v_req from public.requests where id = v_conv.request_id;
  select * into v_run from public.autopilot_runs where request_id = v_conv.request_id for update;
  if not found or v_run.control_state <> 'AUTOPILOT_ACTIVE' then
    return jsonb_build_object(
      'ok', true,
      'skipped', true,
      'reason', 'not_active',
      'control_state', v_run.control_state
    );
  end if;

  select cp.vendor_profile_id into v_vendor
    from public.conversation_participants cp
   where cp.conversation_id = p_conversation_id and cp.vendor_profile_id is not null
   limit 1;
  if v_vendor is null then
    return jsonb_build_object('ok', false, 'reason', 'no_vendor');
  end if;

  select * into v_quote
    from public.quotes
   where request_id = v_conv.request_id and vendor_profile_id = v_vendor
     and status in ('sent', 'viewed', 'countered')
   order by created_at desc
   limit 1;

  v_session_id := public.negotiation_ensure_session(v_conv.request_id, v_vendor, v_quote.id);
  select * into v_session from public.negotiation_sessions where id = v_session_id for update;

  if v_session.buyer_controlled then
    return jsonb_build_object('ok', true, 'skipped', true, 'reason', 'vendor_buyer_controlled');
  end if;
  if v_session.state in ('AGREED', 'WITHDRAWN', 'EXPIRED', 'STALLED') then
    return jsonb_build_object('ok', true, 'skipped', true, 'reason', 'session_closed', 'state', v_session.state);
  end if;

  v_settings := public.negotiation_settings_for(v_conv.request_id);
  v_ceiling := coalesce(v_run.ceiling_minor, (v_settings->>'ceilingMinor')::int);
  v_target := coalesce(v_run.target_minor, (v_settings->>'targetMinor')::int);
  v_last_vendor := coalesce(v_session.last_vendor_amount_minor, v_quote.amount_minor);

  -- Parse vendor offer when present.
  v_parsed := null;
  if p_amount_minor is not null and p_amount_minor > 0 then
    v_parsed := p_amount_minor;
  else
    begin
      v_naira := nullif(regexp_replace(v_q, '[^0-9.]', '', 'g'), '')::numeric;
      if v_naira is not null then
        if v_naira < 5000000 then
          v_parsed := round(v_naira * 100)::int;
        else
          v_parsed := round(v_naira)::int;
        end if;
      end if;
    exception when others then
      v_parsed := null;
    end;
  end if;

  if v_parsed is not null and v_parsed > 0 then
    -- Record vendor revision without auto-AGREE (Autopilot never accepts for the buyer).
    update public.negotiation_sessions
       set state = case
             when state in ('AGREED', 'WITHDRAWN', 'EXPIRED') then state
             else 'VENDOR_REVISED'
           end,
           last_vendor_amount_minor = v_parsed,
           updated_at = timezone('utc', now())
     where id = v_session_id
       and state not in ('AGREED', 'WITHDRAWN', 'EXPIRED');
    insert into public.negotiation_events (
      session_id, actor, event, from_state, to_state, amount_minor, payload
    ) values (
      v_session_id, 'vendor', 'vendor_revise', v_session.state, 'VENDOR_REVISED', v_parsed,
      jsonb_build_object('quote_id', v_quote.id, 'autopilot', true)
    );
    select * into v_session from public.negotiation_sessions where id = v_session_id;
    v_last_vendor := v_parsed;

    -- Within target → shortlist path; never auto-accept.
    if v_target is not null and v_parsed <= v_target then
      update public.autopilot_runs
         set stop_reason = 'within_target',
             saved_state = coalesce(saved_state, '{}'::jsonb) || jsonb_build_object(
               'within_target_vendor', v_vendor,
               'amount_minor', v_parsed
             )
       where id = v_run.id;
      return jsonb_build_object(
        'ok', true,
        'stopped', true,
        'stop_reason', 'within_target',
        'amount_minor', v_parsed,
        'message', 'Offer is within your target. Review the shortlist — Autopilot never accepts for you.',
        'needs_shortlist', true,
        'accepted_for_buyer', false
      );
    end if;
  elsif length(v_q) > 0 and v_q !~* '\d' then
    -- Unclear non-price reply: ask for a clear number (still labelled assistant).
    v_draft := public.agent_format_outbound(
      'Thanks — please send your best price as a number (naira) for the listed scope.',
      true
    );
    -- Bill the buyer even when a vendor JWT triggered this turn.
    perform set_config(
      'request.jwt.claims',
      jsonb_build_object('role', 'service_role', 'sub', v_req.buyer_user_id::text)::text,
      true
    );
    begin
      v_ent := public.consume_entitlement(
        v_req.buyer_user_id, 'buyer', 'ai_call',
        jsonb_build_object(
          'request_id', v_conv.request_id::text,
          'conversation_id', p_conversation_id::text,
          'role', 'negotiator',
          'model', coalesce(nullif(p_model, ''), 'rules')
        ),
        'autopilot_ai:' || p_conversation_id::text || ':' || coalesce(p_trigger_message_id::text, gen_random_uuid()::text)
      );
    exception when others then
      perform set_config('request.jwt.claims', coalesce(v_prev_claims, ''), true);
      update public.autopilot_runs
         set control_state = 'STOPPED', stop_reason = 'credits_out', stopped_at = timezone('utc', now())
       where id = v_run.id;
      return jsonb_build_object(
        'ok', true,
        'budget_stop', true,
        'stop_reason', 'credits_out',
        'message', 'Autopilot credits ran out. Continue in Assist or take over this chat.'
      );
    end;
    perform set_config('request.jwt.claims', coalesce(v_prev_claims, ''), true);
    if coalesce(v_ent->>'outcome', '') = 'block' then
      update public.autopilot_runs
         set control_state = 'STOPPED', stop_reason = 'credits_out', stopped_at = timezone('utc', now())
       where id = v_run.id;
      return jsonb_build_object(
        'ok', true,
        'budget_stop', true,
        'stop_reason', 'credits_out',
        'message', coalesce(v_ent->>'reason', 'Autopilot credits ran out.'),
        'offer_assist', true
      );
    end if;
    insert into public.messages (
      conversation_id, sender_role, channel, direction, kind, body, status, flags
    ) values (
      p_conversation_id, 'agent', 'app', 'out', 'text', v_draft, 'sent',
      jsonb_build_object(
        'hub_channel', 'in_app',
        'display_name', coalesce((public.agent_assistant_settings())->>'label', 'AskAlert assistant'),
        'assistant', true,
        'autopilot', true
      )
    );
    update public.conversations set updated_at = timezone('utc', now()) where id = p_conversation_id;
    return jsonb_build_object(
      'ok', true,
      'sent', true,
      'confirm_price', true,
      'body', v_draft
    );
  end if;

  if v_last_vendor is null or v_last_vendor <= 0 then
    return jsonb_build_object('ok', true, 'skipped', true, 'reason', 'no_vendor_amount');
  end if;

  -- Stop: stall / refuse / loop
  if v_q ~* '\b(no|cannot|can''t|refuse|not possible|final price)\b' and v_session.round >= 1 then
    update public.negotiation_sessions
       set state = 'WITHDRAWN', closed_at = timezone('utc', now())
     where id = v_session_id;
    insert into public.negotiation_events (session_id, actor, event, from_state, to_state, payload)
    values (v_session_id, 'vendor', 'vendor_refuse', v_session.state, 'WITHDRAWN', '{}'::jsonb);
    return jsonb_build_object('ok', true, 'stopped', true, 'stop_reason', 'vendor_refused');
  end if;

  if v_session.rounds_without_movement >= 3 then
    update public.negotiation_sessions
       set state = 'STALLED', updated_at = timezone('utc', now())
     where id = v_session_id;
    return jsonb_build_object('ok', true, 'stopped', true, 'stop_reason', 'no_movement');
  end if;

  select array_agg(e.amount_minor order by e.created_at)
    into v_recent_amounts
    from (
      select amount_minor, created_at
        from public.negotiation_events
       where session_id = v_session_id and event = 'buyer_counter' and amount_minor is not null
       order by created_at desc
       limit 3
    ) e;
  if v_recent_amounts is not null
     and array_length(v_recent_amounts, 1) >= 3
     and v_recent_amounts[1] = v_recent_amounts[2]
     and v_recent_amounts[2] = v_recent_amounts[3] then
    v_loop := true;
  end if;
  if v_loop then
    update public.autopilot_runs
       set control_state = 'STOPPED', stop_reason = 'loop', stopped_at = timezone('utc', now())
     where id = v_run.id;
    return jsonb_build_object(
      'ok', true,
      'stopped', true,
      'stop_reason', 'loop',
      'message', 'Autopilot paused — repeating counters. Take over or switch to Assist.'
    );
  end if;

  -- Draft counter (rules or override). Never exceed ceiling.
  if p_draft_override is not null and length(trim(p_draft_override)) > 0 then
    v_draft := trim(p_draft_override);
    v_amount := coalesce(p_amount_minor, v_last_vendor);
  else
    -- Step toward target; clamp to ceiling − ₦1,000 so digits never match ceiling.
    v_amount := greatest(
      500000,
      least(
        coalesce(v_ceiling, v_last_vendor),
        round(
          v_last_vendor
          - (v_last_vendor - coalesce(v_target, round(coalesce(v_ceiling, v_last_vendor) * 0.9)::int))
            * least(0.35 + (v_session.round + 1) * 0.1, 0.7)
        )::int
      )
    );
    if v_ceiling is not null and v_amount >= v_ceiling then
      v_amount := greatest(500000, v_ceiling - 100000);
    end if;
    v_draft := format(
      'Thanks for the quote. Can you do ₦%s for the same scope?',
      to_char(round(v_amount / 100.0), 'FM999,999,999')
    );
    if v_q ~* 'abeg|wetin|naf|how much|pidgin' then
      v_draft := format(
        'Thanks o. Abeg, fit you do ₦%s for the same work?',
        to_char(round(v_amount / 100.0), 'FM999,999,999')
      );
    end if;
  end if;

  if v_ceiling is not null and v_amount > v_ceiling then
    v_decision := public.agent_record_decision(
      'negotiator', 'blocked', v_conv.request_id, p_conversation_id, v_req.buyer_user_id,
      'autopilot', p_model, 0, 0, '["above_ceiling"]'::jsonb, 'Blocked above ceiling'
    );
    return jsonb_build_object('ok', false, 'code', 'above_ceiling', 'decision_id', v_decision);
  end if;

  if v_draft ~* '(\+?\d[\d\s-]{7,}\d)|(ceiling|walk-?away|max(?:imum)?\s*(?:price|budget))' then
    return jsonb_build_object('ok', false, 'code', 'leak', 'reason', 'Outbound blocked by policy.');
  end if;
  -- Scrub ceiling/target naira digits if they slipped in.
  if v_ceiling is not null then
    v_draft := regexp_replace(
      v_draft,
      to_char(round(v_ceiling / 100.0), 'FM999,999,999'),
      '[amount]',
      'gi'
    );
  end if;

  -- Meter AI / Autopilot turn (service claims so vendor-triggered turns can bill the buyer).
  perform set_config(
    'request.jwt.claims',
    jsonb_build_object('role', 'service_role', 'sub', v_req.buyer_user_id::text)::text,
    true
  );
  begin
    v_ent := public.consume_entitlement(
      v_req.buyer_user_id, 'buyer', 'ai_call',
      jsonb_build_object(
        'request_id', v_conv.request_id::text,
        'conversation_id', p_conversation_id::text,
        'role', 'negotiator',
        'model', coalesce(nullif(p_model, ''), 'rules')
      ),
      'autopilot_ai:' || p_conversation_id::text || ':' || coalesce(p_trigger_message_id::text, gen_random_uuid()::text)
    );
  exception when others then
    perform set_config('request.jwt.claims', coalesce(v_prev_claims, ''), true);
    update public.autopilot_runs
       set control_state = 'STOPPED', stop_reason = 'credits_out', stopped_at = timezone('utc', now())
     where id = v_run.id;
    return jsonb_build_object(
      'ok', true,
      'budget_stop', true,
      'stop_reason', 'credits_out',
      'message', 'Autopilot credits ran out. Continue in Assist or take over this chat.',
      'offer_assist', true
    );
  end;
  perform set_config('request.jwt.claims', coalesce(v_prev_claims, ''), true);
  if coalesce(v_ent->>'outcome', '') = 'block' then
    update public.autopilot_runs
       set control_state = 'STOPPED', stop_reason = 'credits_out', stopped_at = timezone('utc', now())
     where id = v_run.id;
    return jsonb_build_object(
      'ok', true,
      'budget_stop', true,
      'stop_reason', 'credits_out',
      'message', coalesce(v_ent->>'reason', 'Autopilot credits ran out.'),
      'offer_assist', true
    );
  end if;

  v_draft := public.agent_format_outbound(v_draft, true);

  -- Floor check (same as P86).
  if v_last_vendor is not null
     and v_amount < greatest(500000, (v_last_vendor * 0.4)::int) then
    return jsonb_build_object('ok', false, 'code', 'below_floor', 'reason', 'Counter is unrealistically low.');
  end if;
  if v_session.round + 1 > coalesce((v_settings->>'maxRounds')::int, v_run.max_rounds, 3) then
    return jsonb_build_object('ok', false, 'code', 'round_limit', 'reason', 'Round limit reached.');
  end if;

  -- Record counter as agent (security definer; works even when vendor JWT triggered the turn).
  update public.negotiation_sessions
     set state = 'COUNTERED',
         round = round + 1,
         last_buyer_amount_minor = v_amount,
         rounds_without_movement = case
           when last_buyer_amount_minor is not null and last_buyer_amount_minor = v_amount
             then rounds_without_movement + 1
           else 0
         end,
         updated_at = timezone('utc', now())
   where id = v_session_id;

  insert into public.negotiation_events (
    session_id, actor, event, from_state, to_state, amount_minor, payload
  ) values (
    v_session_id, 'agent', 'buyer_counter', v_session.state, 'COUNTERED', v_amount,
    jsonb_build_object('message', left(v_draft, 500), 'autopilot', true)
  );

  insert into public.messages (
    conversation_id, sender_role, channel, direction, kind, body, status, flags
  ) values (
    p_conversation_id, 'agent', 'app', 'out', 'text', v_draft, 'sent',
    jsonb_build_object(
      'hub_channel', 'in_app',
      'display_name', coalesce((public.agent_assistant_settings())->>'label', 'AskAlert assistant'),
      'assistant', true,
      'autopilot', true,
      'amount_minor', v_amount
    )
  );
  update public.conversations set updated_at = timezone('utc', now()) where id = p_conversation_id;

  update public.autopilot_runs
     set credits_spent = credits_spent + coalesce(public.entitlement_credit_cost('ai_call'), 0),
         saved_state = coalesce(saved_state, '{}'::jsonb) || jsonb_build_object(
           'last_counter_minor', v_amount,
           'last_vendor_minor', v_last_vendor,
           'session_id', v_session_id
         )
   where id = v_run.id;

  v_decision := public.agent_record_decision(
    'negotiator', 'replied', v_conv.request_id, p_conversation_id, v_req.buyer_user_id,
    'autopilot', coalesce(nullif(p_model, ''), 'rules'),
    coalesce(p_input_tokens, 0), coalesce(p_output_tokens, 0),
    '["autopilot_send"]'::jsonb,
    left(format('Autopilot counter %s kobo', v_amount), 240),
    jsonb_build_object(
      'session_id', v_session_id,
      'amount_minor', v_amount,
      'ceiling_present', v_ceiling is not null,
      'trigger_message_id', p_trigger_message_id
    )
  );

  if (select round from public.negotiation_sessions where id = v_session_id)
       >= coalesce((v_settings->>'maxRounds')::int, v_run.max_rounds, 3) then
    v_stop_reason := 'round_limit';
  end if;

  return jsonb_build_object(
    'ok', true,
    'sent', true,
    'amount_minor', v_amount,
    'body', v_draft,
    'session_id', v_session_id,
    'decision_id', v_decision,
    'entitlement', v_ent,
    'stop_reason', v_stop_reason,
    'accepted_for_buyer', false
  );
end;
$$;

revoke all on function public.agent_hub_autopilot_turn(uuid, text, uuid, text, int, text, int, int) from public;
grant execute on function public.agent_hub_autopilot_turn(uuid, text, uuid, text, int, text, int, int)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Shortlist + buyer approve (deal lock via negotiation_agree_deal)
-- ---------------------------------------------------------------------------
create or replace function public.autopilot_present_shortlist(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_run public.autopilot_runs%rowtype;
  v_short jsonb;
  v_service boolean := coalesce(auth.role(), '') = 'service_role';
begin
  select * into v_run from public.autopilot_runs where request_id = p_request_id for update;
  if not found then
    raise exception 'autopilot_not_found' using errcode = 'P0002';
  end if;
  if not v_service and (v_uid is null or v_run.buyer_user_id is distinct from v_uid) and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_short := public.request_build_shortlist(p_request_id);
  update public.autopilot_runs
     set shortlist = v_short->'options',
         stop_reason = coalesce(stop_reason, 'shortlist_ready'),
         saved_state = coalesce(saved_state, '{}'::jsonb) || jsonb_build_object(
           'shortlist_at', timezone('utc', now())
         )
   where id = v_run.id;

  begin
    perform public.buyer_fanout_milestone(
      p_request_id,
      'shortlist_ready',
      jsonb_build_object(
        'options', v_short->'options',
        'message', 'Autopilot shortlisted 2–3 options. Approve one to lock the deal.'
      ),
      false
    );
  exception when others then
    null;
  end;

  return jsonb_build_object(
    'ok', true,
    'options', v_short->'options',
    'message', 'Pick one option to lock price, scope and date. Autopilot never accepts for you.'
  );
end;
$$;

revoke all on function public.autopilot_present_shortlist(uuid) from public;
grant execute on function public.autopilot_present_shortlist(uuid) to authenticated, service_role;

create or replace function public.buyer_approve_autopilot_option(
  p_request_id uuid,
  p_quote_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_run public.autopilot_runs%rowtype;
  v_deal jsonb;
  v_quote public.quotes%rowtype;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_run from public.autopilot_runs where request_id = p_request_id for update;
  if not found or v_run.buyer_user_id is distinct from v_uid then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_quote from public.quotes where id = p_quote_id and request_id = p_request_id;
  if not found then
    raise exception 'quote_not_found' using errcode = 'P0002';
  end if;

  if v_run.ceiling_minor is not null and v_quote.amount_minor > v_run.ceiling_minor then
    return jsonb_build_object(
      'ok', false,
      'code', 'above_ceiling',
      'message', 'That option is above your walk-away limit.'
    );
  end if;

  -- Atomic deal + booking (P86). Second accept loses the race.
  v_deal := public.negotiation_agree_deal(p_quote_id);

  update public.autopilot_runs
     set control_state = 'STOPPED',
         stop_reason = 'buyer_approved',
         stopped_at = timezone('utc', now()),
         saved_state = coalesce(saved_state, '{}'::jsonb) || jsonb_build_object(
           'approved_quote_id', p_quote_id,
           'deal', v_deal
         )
   where id = v_run.id;

  return jsonb_build_object(
    'ok', true,
    'deal', v_deal,
    'control_state', 'STOPPED',
    'message', 'Deal locked. Booking and payment request are ready.'
  );
end;
$$;

revoke all on function public.buyer_approve_autopilot_option(uuid, uuid) from public;
grant execute on function public.buyer_approve_autopilot_option(uuid, uuid) to authenticated;

create or replace function public.buyer_get_autopilot_status(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_run public.autopilot_runs%rowtype;
  v_estimate jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into v_run from public.autopilot_runs where request_id = p_request_id;
  if not found then
    v_estimate := public.buyer_estimate_autopilot_cost(p_request_id);
    return jsonb_build_object('ok', true, 'active', false, 'estimate', v_estimate);
  end if;
  if v_run.buyer_user_id is distinct from v_uid and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'ok', true,
    'active', v_run.control_state = 'AUTOPILOT_ACTIVE',
    'control_state', v_run.control_state,
    'stop_reason', v_run.stop_reason,
    'ceiling_minor', v_run.ceiling_minor,
    'target_minor', v_run.target_minor,
    'estimated_credits', v_run.estimated_credits,
    'credits_spent', v_run.credits_spent,
    'shortlist', v_run.shortlist,
    'saved_state', v_run.saved_state,
    'started_at', v_run.started_at
  );
end;
$$;

revoke all on function public.buyer_get_autopilot_status(uuid) from public;
grant execute on function public.buyer_get_autopilot_status(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Quote trigger → Autopilot turn
-- ---------------------------------------------------------------------------
create or replace function public.autopilot_on_quote_received()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_run public.autopilot_runs%rowtype;
  v_conv uuid;
  v_msg text;
begin
  select * into v_run
    from public.autopilot_runs
   where request_id = new.request_id and control_state = 'AUTOPILOT_ACTIVE';
  if not found then
    return new;
  end if;

  -- Link negotiation session + seed last vendor amount.
  perform public.negotiation_ensure_session(new.request_id, new.vendor_profile_id, new.id);
  update public.negotiation_sessions
     set last_vendor_amount_minor = coalesce(last_vendor_amount_minor, new.amount_minor),
         conversation_id = coalesce(conversation_id, (
           select c.id from public.conversations c
            where c.request_id = new.request_id and c.kind = 'buyer_vendor'
              and exists (
                select 1 from public.conversation_participants cp
                 where cp.conversation_id = c.id and cp.vendor_profile_id = new.vendor_profile_id
              )
            limit 1
         ))
   where request_id = new.request_id and vendor_profile_id = new.vendor_profile_id
     and buyer_controlled is not true;

  select c.id into v_conv
    from public.conversations c
   where c.request_id = new.request_id and c.kind = 'buyer_vendor'
     and exists (
       select 1 from public.conversation_participants cp
        where cp.conversation_id = c.id and cp.vendor_profile_id = new.vendor_profile_id
     )
   limit 1;

  if v_conv is null then
    begin
      v_conv := (
        (public.conversation_ensure_buyer_vendor(new.request_id, new.vendor_profile_id))
        ->> 'conversation_id'
      )::uuid;
    exception when others then
      v_conv := null;
    end;
  end if;

  if v_conv is null then
    return new;
  end if;

  v_msg := coalesce(nullif(trim(new.message), ''), format('Quote %s naira', round(new.amount_minor / 100.0)));
  begin
    perform public.agent_hub_autopilot_turn(
      v_conv, v_msg, null, null, new.amount_minor, 'rules', 0, 0
    );
  exception when others then
    null;
  end;
  return new;
end;
$$;

drop trigger if exists autopilot_on_quote_received on public.quotes;
create trigger autopilot_on_quote_received
after insert on public.quotes
for each row
when (new.status = 'sent')
execute function public.autopilot_on_quote_received();

-- ---------------------------------------------------------------------------
-- 9. Wire conversation_send: Autopilot on vendor inbound (Assist unchanged)
-- ---------------------------------------------------------------------------
create or replace function public.conversation_send(
  p_conversation_id uuid,
  p_body text,
  p_channel text default 'in_app',
  p_sender_role text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_kind text;
  v_status text;
  v_role text;
  v_body text;
  v_filtered boolean := false;
  v_msg_channel text;
  v_thread uuid;
  v_message_id uuid;
  v_seq bigint;
  v_flags jsonb;
  v_mode text;
  v_ent jsonb;
  v_notify jsonb;
  v_meter_uid uuid;
  v_mod jsonb;
  v_assist jsonb;
  v_autopilot jsonb;
  v_involvement text;
  v_request_id uuid;
  v_label text := coalesce((public.agent_assistant_settings())->>'label', 'AskAlert assistant');
begin
  if p_channel not in ('whatsapp', 'in_app', 'push', 'email') then
    raise exception 'invalid_channel';
  end if;

  select c.kind, c.status, c.request_id into v_kind, v_status, v_request_id
  from public.conversations c
  where c.id = p_conversation_id;
  if not found then
    raise exception 'conversation_not_found';
  end if;

  if p_sender_role is not null then
    if coalesce(auth.role(), '') = 'service_role' then
      v_role := p_sender_role;
    elsif p_sender_role = 'system' and public.is_admin() then
      v_role := 'system';
    elsif p_sender_role = 'agent'
      and v_uid is not null
      and exists (
        select 1
          from public.conversation_participants cp
         where cp.conversation_id = p_conversation_id
           and cp.role = 'buyer'
           and cp.user_id = v_uid
      ) then
      v_role := 'agent';
    else
      raise exception 'forbidden_sender';
    end if;
  else
    select cp.role into v_role
    from public.conversation_participants cp
    left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
    where cp.conversation_id = p_conversation_id
      and (cp.user_id = v_uid or vp.user_id = v_uid)
    order by case cp.role when 'admin' then 1 when 'buyer' then 2 when 'vendor' then 3 else 4 end
    limit 1;

    if v_role is null and public.is_admin() then
      v_role := 'admin';
    end if;
    if v_role is null then
      raise exception 'not_participant';
    end if;
  end if;

  if v_status = 'taken_over' and v_role in ('bot', 'agent') then
    raise exception 'conversation_taken_over';
  end if;

  if v_role in ('bot', 'agent') and v_request_id is not null then
    if exists (
      select 1 from public.autopilot_runs r
       where r.request_id = v_request_id
         and r.control_state in ('ADMIN_CONTROLLED', 'STOPPED')
    ) and coalesce(auth.role(), '') <> 'service_role' then
      raise exception 'conversation_taken_over';
    end if;
  end if;

  v_meter_uid := v_uid;
  if v_meter_uid is null and coalesce(auth.role(), '') = 'service_role' and v_role in ('buyer', 'vendor') then
    select coalesce(cp.user_id, vp.user_id) into v_meter_uid
      from public.conversation_participants cp
      left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
     where cp.conversation_id = p_conversation_id
       and cp.role = v_role
     limit 1;
  end if;

  if v_meter_uid is not null and v_role in ('buyer', 'vendor')
     and not public.conversation_relay_rate_ok(v_meter_uid) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  if v_kind = 'buyer_vendor' and v_role in ('buyer', 'vendor', 'admin') then
    v_body := (public.conversation_hub_mask_body(p_body) ->> 'body');
    v_filtered := coalesce((public.conversation_hub_mask_body(p_body) ->> 'filtered')::boolean, false);
  elsif v_role in ('agent', 'bot') then
    v_body := public.agent_format_outbound(p_body, true);
  else
    v_body := left(trim(coalesce(p_body, '')), 4096);
  end if;

  if length(trim(v_body)) = 0 then
    raise exception 'empty_body';
  end if;

  if v_kind = 'buyer_vendor' and v_role in ('buyer', 'vendor') then
    v_mod := public.agent_moderate_relay(p_conversation_id, v_body, v_role);
    if coalesce((v_mod->>'safe_to_relay')::boolean, true) is not true
       and coalesce(v_mod->>'risk', '') = 'high' then
      if (v_mod->'flags') @> '"prompt_injection"'::jsonb
         or (v_mod->'flags') @> '"scam"'::jsonb then
        return jsonb_build_object(
          'ok', false,
          'error', 'moderator_blocked',
          'moderator', v_mod
        );
      end if;
    end if;
  end if;

  if v_meter_uid is not null and v_role in ('buyer', 'vendor') then
    v_mode := case when v_role = 'vendor' then 'vendor' else 'buyer' end;
    if v_kind = 'buyer_vendor' or p_channel <> 'whatsapp' then
      v_ent := public.consume_entitlement_or_raise(
        v_meter_uid, v_mode, 'relay_message',
        jsonb_build_object('channel', p_channel, 'conversation_id', p_conversation_id),
        'relay:' || p_conversation_id::text || ':' || gen_random_uuid()::text
      );
    else
      v_ent := public.consume_entitlement_or_raise(
        v_meter_uid, v_mode, 'send_whatsapp_service',
        jsonb_build_object('channel', p_channel, 'conversation_id', p_conversation_id),
        'relay_wa:' || p_conversation_id::text || ':' || gen_random_uuid()::text
      );
    end if;
  end if;

  v_msg_channel := case p_channel when 'whatsapp' then 'whatsapp' else 'app' end;
  v_thread := public.conversation_whatsapp_thread_id(p_conversation_id);
  v_flags := jsonb_build_object(
    'hub_channel', p_channel,
    'masked', v_filtered,
    'sender_role', v_role,
    'display_name', case when v_role in ('agent', 'bot') then v_label else null end,
    'assistant', v_role in ('agent', 'bot')
  );

  insert into public.messages (
    conversation_id, thread_id, sender_role, channel, direction, kind, body, filtered, flags, status
  )
  values (
    p_conversation_id,
    v_thread,
    case v_role when 'bot' then 'bot' else v_role end,
    v_msg_channel,
    case when v_role in ('buyer', 'vendor') then 'in' else 'out' end,
    'text',
    v_body,
    v_filtered,
    v_flags,
    case
      when v_role in ('bot', 'agent', 'admin') and p_channel = 'whatsapp' then 'queued'
      else 'received'
    end
  )
  returning id, seq into v_message_id, v_seq;

  update public.conversations
  set updated_at = timezone('utc', now())
  where id = p_conversation_id;

  if v_kind = 'buyer_vendor' and v_role in ('buyer', 'vendor') then
    v_notify := public.conversation_notify_relay(
      p_conversation_id, v_message_id, v_role, v_body, v_filtered
    );
  end if;

  if v_kind = 'buyer_vendor' and v_role = 'vendor' and v_request_id is not null then
    select lower(coalesce(r.need_payload->>'involvement', 'relay')) into v_involvement
      from public.requests r where r.id = v_request_id;
    if v_involvement = 'assist' then
      begin
        v_assist := public.agent_hub_assist_turn(
          p_conversation_id, v_body, v_message_id, null, null, 'rules', 0, 0
        );
      exception when others then
        v_assist := jsonb_build_object('ok', false, 'error', SQLERRM);
      end;
    elsif v_involvement = 'autopilot' then
      begin
        v_autopilot := public.agent_hub_autopilot_turn(
          p_conversation_id, v_body, v_message_id, null, null, 'rules', 0, 0
        );
      exception when others then
        v_autopilot := jsonb_build_object('ok', false, 'error', SQLERRM);
      end;
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'message_id', v_message_id,
    'seq', v_seq,
    'body', v_body,
    'filtered', v_filtered,
    'channel', p_channel,
    'entitlement', v_ent,
    'notify', v_notify,
    'moderator', v_mod,
    'assist', v_assist,
    'autopilot', v_autopilot,
    'display_name', case when v_role in ('agent', 'bot') then v_label else null end
  );
end;
$$;

revoke all on function public.conversation_send(uuid, text, text, text) from public;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;
