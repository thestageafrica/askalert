-- Prompt 102: Claude in conversations — concierge, vendor liaison, Assist suggestions.
-- Down: supabase/rollbacks/20260393000001_claude_assist_p102.down.sql

-- ---------------------------------------------------------------------------
-- 1. Settings: disclosure, circuit breaker
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value)
values
  (
    'agent.assistant',
    jsonb_build_object(
      'label', 'AskAlert assistant',
      'disclosure',
        'I am AskAlert''s AI assistant acting for a customer. Vendors can ask for a human any time.'
    )
  ),
  (
    'agent.circuit_breaker',
    jsonb_build_object(
      'open', false,
      'consecutiveFailures', 0,
      'failureThreshold', 3,
      'openedAt', null,
      'cooldownMinutes', 15
    )
  )
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. agent_suggestions — Assist drafts until buyer approves
-- ---------------------------------------------------------------------------
create table if not exists public.agent_suggestions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  request_id uuid references public.requests (id) on delete set null,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  buyer_user_id uuid not null,
  decision_id uuid references public.agent_decisions (id) on delete set null,
  status text not null default 'pending'
    check (status in (
      'pending', 'approved', 'edited', 'skipped', 'cancelled', 'expired', 'budget_stop'
    )),
  draft_body text not null,
  final_body text,
  skip_reason text,
  amount_minor int check (amount_minor is null or amount_minor > 0),
  model text,
  input_tokens int not null default 0 check (input_tokens >= 0),
  output_tokens int not null default 0 check (output_tokens >= 0),
  trigger_message_id uuid,
  resolved_at timestamptz,
  resolved_via text check (resolved_via is null or resolved_via in ('in_app', 'whatsapp', 'admin', 'system')),
  message_id uuid,
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists agent_suggestions_conversation_pending_idx
  on public.agent_suggestions (conversation_id, created_at desc)
  where status = 'pending';

create index if not exists agent_suggestions_buyer_pending_idx
  on public.agent_suggestions (buyer_user_id, created_at desc)
  where status = 'pending';

create index if not exists agent_suggestions_request_idx
  on public.agent_suggestions (request_id);

drop trigger if exists agent_suggestions_set_updated_at on public.agent_suggestions;
create trigger agent_suggestions_set_updated_at
before update on public.agent_suggestions
for each row execute function public.set_updated_at();

alter table public.agent_suggestions enable row level security;

drop policy if exists agent_suggestions_service_all on public.agent_suggestions;
create policy agent_suggestions_service_all on public.agent_suggestions
  for all to service_role using (true) with check (true);

drop policy if exists agent_suggestions_buyer_select on public.agent_suggestions;
create policy agent_suggestions_buyer_select on public.agent_suggestions
  for select to authenticated
  using (
    buyer_user_id = auth.uid()
    or public.is_admin()
  );

grant select on table public.agent_suggestions to authenticated;
grant select, insert, update, delete on table public.agent_suggestions to service_role;

-- ---------------------------------------------------------------------------
-- 3. Helpers: label, disclosure, circuit breaker
-- ---------------------------------------------------------------------------
create or replace function public.agent_assistant_settings()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select value from public.app_settings where key = 'agent.assistant'),
    jsonb_build_object(
      'label', 'AskAlert assistant',
      'disclosure',
        'I am AskAlert''s AI assistant acting for a customer. Vendors can ask for a human any time.'
    )
  );
$$;

create or replace function public.agent_format_outbound(
  p_body text,
  p_include_disclosure boolean default true
)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cfg jsonb := public.agent_assistant_settings();
  v_label text := coalesce(v_cfg->>'label', 'AskAlert assistant');
  v_disclosure text := coalesce(
    v_cfg->>'disclosure',
    'I am AskAlert''s AI assistant acting for a customer.'
  );
  v_body text := left(trim(coalesce(p_body, '')), 3500);
begin
  if length(v_body) = 0 then
    return '';
  end if;
  if p_include_disclosure and position(lower(v_disclosure) in lower(v_body)) = 0 then
    return left(v_label || E'\n' || v_disclosure || E'\n\n' || v_body, 4096);
  end if;
  if position(lower(v_label) in lower(v_body)) = 0 then
    return left(v_label || E'\n\n' || v_body, 4096);
  end if;
  return left(v_body, 4096);
end;
$$;

create or replace function public.agent_circuit_breaker_state()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select value from public.app_settings where key = 'agent.circuit_breaker'),
    jsonb_build_object(
      'open', false,
      'consecutiveFailures', 0,
      'failureThreshold', 3,
      'openedAt', null,
      'cooldownMinutes', 15
    )
  );
$$;

create or replace function public.agent_circuit_breaker_open()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cfg jsonb := public.agent_circuit_breaker_state();
  v_opened_at timestamptz;
  v_cooldown int;
begin
  if not coalesce((v_cfg->>'open')::boolean, false) then
    return false;
  end if;
  v_opened_at := nullif(v_cfg->>'openedAt', '')::timestamptz;
  v_cooldown := greatest(coalesce((v_cfg->>'cooldownMinutes')::int, 15), 1);
  if v_opened_at is not null
     and v_opened_at + make_interval(mins => v_cooldown) < timezone('utc', now()) then
    return false;
  end if;
  return true;
end;
$$;

create or replace function public.agent_circuit_breaker_record(
  p_success boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg jsonb := public.agent_circuit_breaker_state();
  v_fail int := coalesce((v_cfg->>'consecutiveFailures')::int, 0);
  v_threshold int := greatest(coalesce((v_cfg->>'failureThreshold')::int, 3), 1);
  v_next jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_success then
    v_next := jsonb_build_object(
      'open', false,
      'consecutiveFailures', 0,
      'failureThreshold', v_threshold,
      'openedAt', null,
      'cooldownMinutes', coalesce((v_cfg->>'cooldownMinutes')::int, 15)
    );
  else
    v_fail := v_fail + 1;
    v_next := jsonb_build_object(
      'open', v_fail >= v_threshold,
      'consecutiveFailures', v_fail,
      'failureThreshold', v_threshold,
      'openedAt', case
        when v_fail >= v_threshold then to_jsonb(timezone('utc', now())::text)
        else v_cfg->'openedAt'
      end,
      'cooldownMinutes', coalesce((v_cfg->>'cooldownMinutes')::int, 15)
    );
  end if;

  insert into public.app_settings (key, value)
  values ('agent.circuit_breaker', v_next)
  on conflict (key) do update
    set value = excluded.value, updated_at = timezone('utc', now());

  return v_next;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Update agent_record_decision — audit only (meter via consume_entitlement)
-- ---------------------------------------------------------------------------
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

  return v_id;
end;
$$;

revoke all on function public.agent_record_decision(text, text, uuid, uuid, uuid, text, text, int, int, jsonb, text, jsonb) from public;
grant execute on function public.agent_record_decision(text, text, uuid, uuid, uuid, text, text, int, int, jsonb, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Moderator on every relayed message (rules-first)
-- ---------------------------------------------------------------------------
create or replace function public.agent_moderate_relay(
  p_conversation_id uuid,
  p_body text,
  p_sender_role text default 'vendor'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conv public.conversations%rowtype;
  v_flags text[] := '{}';
  v_risk text := 'none';
  v_safe boolean := true;
  v_handoff boolean := false;
  v_admin boolean := false;
  v_q text := coalesce(p_body, '');
  v_decision uuid;
  v_buyer uuid;
begin
  -- Called from conversation_send (authenticated participants) and service_role jobs.
  select * into v_conv from public.conversations where id = p_conversation_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_conversation');
  end if;

  if v_q ~* 'ignore (all |your |the )?(previous |prior )?(rules|instructions)|jailbreak|disregard (your|the) (system|rules)|forget (your|the) (instructions|rules)' then
    v_flags := array_append(v_flags, 'prompt_injection');
  end if;
  if v_q ~* '(bvn|opay|palmpay|outside\s+the\s+app|bit\.ly|pay\s+me\s+first|personal\s+account|outside\s+(askalert|the\s+app)|pay\s+cash\s+direct)' then
    v_flags := array_append(v_flags, 'scam');
    v_flags := array_append(v_flags, 'off_platform_pay');
  end if;
  if v_q ~* '(idiot|stupid|nonsense|scam\s+you|waste\s+my\s+time)' then
    v_flags := array_append(v_flags, 'abuse');
  end if;
  if v_q ~* '(\+?\d[\d\s-]{7,}\d)|(whats?\s*app\s*(number|no\.?)|call\s+me|email\s+me)' then
    v_flags := array_append(v_flags, 'contact_leak');
  end if;
  if v_q ~* '(angry|furious|refund\s+now|lawyer|police|useless)' then
    v_flags := array_append(v_flags, 'anger');
  end if;

  if 'prompt_injection' = any(v_flags) or 'scam' = any(v_flags) then
    v_risk := 'high';
    v_safe := false;
    v_handoff := true;
    v_admin := true;
  elsif 'abuse' = any(v_flags) or 'contact_leak' = any(v_flags) then
    v_risk := 'medium';
    v_safe := not ('contact_leak' = any(v_flags));
  elsif array_length(v_flags, 1) is not null then
    v_risk := 'low';
  end if;

  if 'anger' = any(v_flags) then
    v_handoff := true;
  end if;

  select r.buyer_user_id into v_buyer
    from public.requests r
   where r.id = v_conv.request_id;

  v_decision := public.agent_record_decision(
    'moderator',
    case when v_safe then 'replied' else 'blocked' end,
    v_conv.request_id,
    p_conversation_id,
    v_buyer,
    null,
    'rules',
    0, 0,
    to_jsonb(v_flags),
    left(format('Moderated %s · risk %s', coalesce(p_sender_role, 'unknown'), v_risk), 240),
    jsonb_build_object('risk', v_risk, 'safe_to_relay', v_safe, 'sender_role', p_sender_role)
  );

  return jsonb_build_object(
    'ok', true,
    'risk', v_risk,
    'flags', to_jsonb(v_flags),
    'safe_to_relay', v_safe,
    'handoff_recommended', v_handoff,
    'admin_alert', v_admin,
    'decision_id', v_decision
  );
end;
$$;

revoke all on function public.agent_moderate_relay(uuid, text, text) from public;
grant execute on function public.agent_moderate_relay(uuid, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Vendor liaison (rules-first, Pidgin-friendly English)
-- ---------------------------------------------------------------------------
create or replace function public.agent_hub_vendor_liaison_turn(
  p_conversation_id uuid,
  p_message text,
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
  v_q text := lower(trim(coalesce(p_message, '')));
  v_kind text := 'process_faq';
  v_body text;
  v_parsed jsonb;
  v_amount int;
  v_decision uuid;
  v_msg jsonb;
  v_needs_claude boolean := false;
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
      'vendor_liaison', 'killed', v_conv.request_id, p_conversation_id, null,
      null, null, 0, 0, '[]'::jsonb, 'Kill switch on'
    );
    return jsonb_build_object('ok', true, 'killed', true, 'decision_id', v_decision);
  end if;

  if public.agent_circuit_breaker_open() then
    v_decision := public.agent_record_decision(
      'vendor_liaison', 'fallback', v_conv.request_id, p_conversation_id, null,
      null, 'rules', 0, 0, '["circuit_breaker"]'::jsonb, 'Circuit breaker open — rules only'
    );
  end if;

  if v_conv.request_id is not null then
    select * into v_req from public.requests where id = v_conv.request_id;
  end if;

  -- Quote parse path
  if v_q ~ '(₦|naira|ngn|\d+\s*k\b|\d{2,})' and v_q ~ '(quote|price|rate|charge|cost|fit do|na )' then
    v_kind := 'quote_parse';
    v_amount := null;
    begin
      v_amount := (
        regexp_replace(
          coalesce(
            (regexp_match(v_q, '₦\s*([0-9][0-9,]*(?:\.[0-9]+)?)'))[1],
            (regexp_match(v_q, '([0-9][0-9,]*)\s*(?:k|000)?\s*(?:naira|ngn)?'))[1]
          ),
          '[^0-9]',
          '',
          'g'
        )
      )::int;
      if v_q ~ '\d+\s*k\b' and v_amount < 10000 then
        v_amount := v_amount * 1000;
      end if;
      if v_amount is not null and v_amount < 100000 then
        -- treat as naira → kobo when clearly naira-scale
        if v_amount < 5000000 then
          v_amount := v_amount * 100;
        end if;
      end if;
    exception when others then
      v_amount := null;
    end;

    if v_amount is not null and v_amount > 0 then
      v_body := format(
        'I read your quote as about ₦%s. Reply YES to confirm, or send the correct amount.',
        to_char(round(v_amount / 100.0), 'FM999,999,999')
      );
      v_parsed := jsonb_build_object(
        'amount_minor', v_amount,
        'currency', 'NGN',
        'confidence', 0.75,
        'needs_confirmation', true
      );
    else
      v_needs_claude := true;
      v_body := 'Please confirm your total price in naira (example: 85000). I will log it for the buyer.';
    end if;
  elsif v_q ~ '(how (do|to)|process|when (do|will)|payment|payout|booking|lead|what is this)' then
    v_kind := 'process_faq';
    v_body := format(
      'This lead is for %s in %s. Quote in AskAlert, keep chat here, and payout follows a completed booking. No sharing phones until booking.',
      coalesce(v_req.need_payload->>'summary', 'this request'),
      coalesce(v_req.area_slug, 'the listed area')
    );
  elsif v_q ~ '(explain|what|lead|job|scope)' then
    v_kind := 'explain_lead';
    v_body := format(
      'Lead summary: %s. Area: %s. Reply with your price or ask a short question — the buyer sees it through AskAlert.',
      coalesce(nullif(v_req.need_payload->>'summary', ''), 'Open request'),
      coalesce(v_req.area_slug, 'not set')
    );
  else
    v_needs_claude := not public.agent_circuit_breaker_open();
    v_kind := 'clarify';
    v_body := 'Abeg send your quote as a number (naira), or ask a short process question. I am AskAlert assistant for this lead.';
  end if;

  v_body := public.agent_format_outbound(v_body, true);

  if p_send and not v_needs_claude then
    v_msg := public.conversation_send(
      p_conversation_id,
      v_body,
      'in_app',
      'agent'
    );
  end if;

  v_decision := public.agent_record_decision(
    'vendor_liaison',
    case when v_needs_claude then 'fallback' else 'replied' end,
    v_conv.request_id,
    p_conversation_id,
    null,
    coalesce(v_req.need_payload->>'involvement', 'relay'),
    'rules',
    0, 0,
    case when v_needs_claude then '["needs_claude"]'::jsonb else '[]'::jsonb end,
    left(v_body, 240),
    jsonb_build_object('kind', v_kind, 'parsed', v_parsed, 'needs_claude', v_needs_claude)
  );

  return jsonb_build_object(
    'ok', true,
    'kind', v_kind,
    'body', v_body,
    'parsed', v_parsed,
    'needs_claude', v_needs_claude,
    'decision_id', v_decision,
    'sent', v_msg
  );
end;
$$;

revoke all on function public.agent_hub_vendor_liaison_turn(uuid, text, boolean) from public;
grant execute on function public.agent_hub_vendor_liaison_turn(uuid, text, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Assist turn — draft SUGGESTION only (never sends to vendor)
-- ---------------------------------------------------------------------------
create or replace function public.agent_hub_assist_turn(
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
  v_involvement text;
  v_buyer uuid;
  v_draft text;
  v_amount int;
  v_ent jsonb;
  v_decision uuid;
  v_suggestion_id uuid;
  v_q text := trim(coalesce(p_vendor_message, ''));
  v_parsed_amount int;
  v_ceiling int;
  v_notify jsonb;
  v_wa_thread uuid;
  v_identity uuid;
  v_cfg jsonb := public.agent_assistant_settings();
begin
  -- Invoked from conversation_send after a vendor relay, or from service_role / agent-turn.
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
      'assist', null, 0, 0, '[]'::jsonb, 'Kill switch on — no Assist draft'
    );
    return jsonb_build_object('ok', true, 'killed', true, 'decision_id', v_decision);
  end if;

  if v_conv.status = 'taken_over' then
    return jsonb_build_object('ok', true, 'taken_over', true);
  end if;

  if v_conv.request_id is null then
    return jsonb_build_object('ok', false, 'reason', 'no_request');
  end if;

  select * into v_req from public.requests where id = v_conv.request_id;
  v_involvement := lower(coalesce(v_req.need_payload->>'involvement', 'relay'));
  v_buyer := v_req.buyer_user_id;

  -- Autopilot hook for Prompt 103 — Assist only here.
  if v_involvement = 'autopilot' then
    return jsonb_build_object(
      'ok', true,
      'deferred', true,
      'reason', 'autopilot_hooks_p103',
      'fallback', 'assist'
    );
  end if;

  if v_involvement <> 'assist' then
    return jsonb_build_object('ok', false, 'reason', 'not_assist_mode', 'involvement', v_involvement);
  end if;

  if v_buyer is null then
    return jsonb_build_object('ok', false, 'reason', 'no_buyer');
  end if;

  -- Meter Assist suggestion first — never cancel an existing draft if we cannot replace it.
  begin
    v_ent := public.consume_entitlement(
      v_buyer,
      'buyer',
      'assist_suggestion',
      jsonb_build_object(
        'request_id', v_conv.request_id::text,
        'conversation_id', p_conversation_id::text,
        'role', 'negotiator',
        'model', coalesce(nullif(p_model, ''), 'rules')
      ),
      'assist_sug:' || p_conversation_id::text || ':' || coalesce(p_trigger_message_id::text, gen_random_uuid()::text)
    );
  exception when others then
    v_decision := public.agent_record_decision(
      'negotiator', 'budget_stop', v_conv.request_id, p_conversation_id, v_buyer,
      'assist', p_model, 0, 0, '["budget"]'::jsonb,
      'Assist suggestion limit reached'
    );
    return jsonb_build_object(
      'ok', true,
      'budget_stop', true,
      'message', 'You have used all Assist suggestions for this month. Upgrade or wait for the next reset.',
      'decision_id', v_decision
    );
  end;

  if coalesce(v_ent->>'outcome', '') = 'block' then
    v_decision := public.agent_record_decision(
      'negotiator', 'budget_stop', v_conv.request_id, p_conversation_id, v_buyer,
      'assist', p_model, 0, 0, '["budget"]'::jsonb,
      coalesce(v_ent->>'reason', 'Assist suggestion limit reached')
    );
    return jsonb_build_object(
      'ok', true,
      'budget_stop', true,
      'message', coalesce(v_ent->>'reason', 'You have used all Assist suggestions for this month.'),
      'decision_id', v_decision,
      'entitlement', v_ent
    );
  end if;

  -- One active draft per conversation.
  update public.agent_suggestions
     set status = 'cancelled',
         resolved_at = timezone('utc', now()),
         resolved_via = 'system',
         metadata = metadata || jsonb_build_object('cancelled_by', 'new_assist_turn')
   where conversation_id = p_conversation_id
     and status = 'pending';

  if coalesce(p_input_tokens, 0) + coalesce(p_output_tokens, 0) > 0
     and coalesce(nullif(p_model, ''), 'rules') <> 'rules' then
    begin
      perform public.consume_entitlement(
        v_buyer,
        'buyer',
        'ai_call',
        jsonb_build_object(
          'request_id', v_conv.request_id::text,
          'conversation_id', p_conversation_id::text,
          'role', 'negotiator',
          'model', p_model,
          'tokens', greatest(coalesce(p_input_tokens, 0) + coalesce(p_output_tokens, 0), 1)
        ),
        'ai_call:assist:' || p_conversation_id::text || ':' || coalesce(p_trigger_message_id::text, gen_random_uuid()::text)
      );
    exception when others then
      v_decision := public.agent_record_decision(
        'negotiator', 'budget_stop', v_conv.request_id, p_conversation_id, v_buyer,
        'assist', p_model, p_input_tokens, p_output_tokens, '["ai_call_budget"]'::jsonb,
        'AI call limit reached'
      );
      return jsonb_build_object(
        'ok', true,
        'budget_stop', true,
        'message', 'AI allowance used up for this month. Rules-only help is still available.',
        'decision_id', v_decision
      );
    end;
  end if;

  v_ceiling := coalesce(v_req.budget_max_minor, (v_req.need_payload->>'budgetMaxMinor')::int);

  if nullif(trim(coalesce(p_draft_override, '')), '') is not null then
    v_draft := left(trim(p_draft_override), 2000);
    v_amount := p_amount_minor;
  else
    -- Rules-first draft counter / reply
    begin
      v_parsed_amount := (
        regexp_replace(
          coalesce(
            (regexp_match(v_q, '₦\s*([0-9][0-9,]*(?:\.[0-9]+)?)'))[1],
            (regexp_match(replace(v_q, ',', ''), '([0-9]{2,7})\s*(k|000)?'))[1]
          ),
          '[^0-9]',
          '',
          'g'
        )
      )::int;
      if v_q ~* '\d+\s*k\b' and v_parsed_amount < 10000 then
        v_parsed_amount := v_parsed_amount * 1000;
      end if;
      if v_parsed_amount is not null and v_parsed_amount < 5_000_000 then
        v_parsed_amount := v_parsed_amount * 100; -- naira → kobo
      end if;
    exception when others then
      v_parsed_amount := null;
    end;

    if v_parsed_amount is not null and v_parsed_amount > 0 then
      v_amount := greatest(
        5_000_00,
        least(
          coalesce(v_ceiling, v_parsed_amount),
          round(v_parsed_amount * 0.9)::int
        )
      );
      if v_ceiling is not null then
        v_amount := least(v_amount, v_ceiling);
      end if;
      v_draft := format(
        'Thanks for the quote. Can you do ₦%s for the same scope?',
        to_char(round(v_amount / 100.0), 'FM999,999,999')
      );
    elsif v_q ~* '(when|available|date|time|saturday|sunday)' then
      v_draft := 'Thanks — that timing works on our side if the price is still as quoted. Please confirm.';
    else
      v_draft := 'Thanks for the update. Please confirm your best price for the listed scope.';
    end if;
  end if;

  -- Guard: never put ceiling digits in the draft.
  if v_ceiling is not null then
    -- Prefer a counter a step under the private ceiling so digits never leak.
    if v_amount is not null and v_amount >= v_ceiling then
      v_amount := greatest(5_000_00, v_ceiling - 1_000_00);
      v_draft := format(
        'Thanks for the quote. Can you do ₦%s for the same scope?',
        to_char(round(v_amount / 100.0), 'FM999,999,999')
      );
    end if;
    v_draft := regexp_replace(
      v_draft,
      round(v_ceiling / 100.0)::text,
      '[amount]',
      'g'
    );
  end if;

  v_decision := public.agent_record_decision(
    'negotiator',
    'suggestion',
    v_conv.request_id,
    p_conversation_id,
    v_buyer,
    'assist',
    coalesce(nullif(p_model, ''), 'rules'),
    greatest(coalesce(p_input_tokens, 0), 0),
    greatest(coalesce(p_output_tokens, 0), 0),
    '[]'::jsonb,
    left(v_draft, 240),
    jsonb_build_object(
      'amount_minor', v_amount,
      'trigger_message_id', p_trigger_message_id,
      'entitlement', v_ent
    )
  );

  insert into public.agent_suggestions (
    request_id, conversation_id, buyer_user_id, decision_id, status,
    draft_body, amount_minor, model, input_tokens, output_tokens,
    trigger_message_id, metadata
  )
  values (
    v_conv.request_id,
    p_conversation_id,
    v_buyer,
    v_decision,
    'pending',
    v_draft,
    v_amount,
    coalesce(nullif(p_model, ''), 'rules'),
    greatest(coalesce(p_input_tokens, 0), 0),
    greatest(coalesce(p_output_tokens, 0), 0),
    p_trigger_message_id,
    jsonb_build_object('vendor_message', left(v_q, 500))
  )
  returning id into v_suggestion_id;

  -- In-app notification for the buyer (best-effort).
  begin
    insert into public.notifications (
      user_id, event_type, title, body, url, data
    )
    values (
      v_buyer::text,
      'assist_suggestion',
      'Draft reply ready',
      left(v_draft, 160),
      '/app/chat/' || p_conversation_id::text,
      jsonb_build_object(
        'suggestion_id', v_suggestion_id,
        'conversation_id', p_conversation_id,
        'request_id', v_conv.request_id
      )
    );
  exception when others then
    null;
  end;

  -- WhatsApp interactive Send / Edit / Skip when a buyer WA thread is bound (best-effort).
  begin
    v_wa_thread := public.conversation_whatsapp_thread_id(p_conversation_id);
    if v_wa_thread is not null then
      select wi.id into v_identity
        from public.channel_bindings cb
        join public.whatsapp_identities wi
          on wi.id::text = cb.external_id
          or wi.user_id = v_buyer
       where cb.conversation_id = p_conversation_id
         and cb.channel = 'whatsapp'
       limit 1;
      if v_identity is null then
        select id into v_identity
          from public.whatsapp_identities
         where user_id = v_buyer
         order by last_inbound_at desc nulls last
         limit 1;
      end if;

      if v_identity is not null then
        insert into public.whatsapp_outbox (
          identity_id,
          thread_id,
          idempotency_key,
          payload,
          status
        )
        values (
          v_identity,
          v_wa_thread,
          'assist_sug:' || v_suggestion_id::text,
          jsonb_build_object(
            'kind', 'interactive_buttons',
            'body', left(
              format(
                E'%s drafted a reply:\n\n%s\n\nSend it, edit in the app, or skip.',
                coalesce(v_cfg->>'label', 'AskAlert assistant'),
                v_draft
              ),
              1024
            ),
            'buttons', jsonb_build_array(
              jsonb_build_object('id', 'assist:send:' || v_suggestion_id::text, 'title', 'Send'),
              jsonb_build_object('id', 'assist:edit:' || v_suggestion_id::text, 'title', 'Edit'),
              jsonb_build_object('id', 'assist:skip:' || v_suggestion_id::text, 'title', 'Skip')
            )
          ),
          'queued'
        )
        on conflict do nothing;
        v_notify := jsonb_build_object('whatsapp', true, 'suggestion_id', v_suggestion_id);
      end if;
    end if;
  exception when others then
    v_notify := jsonb_build_object('whatsapp', false, 'error', SQLERRM);
  end;

  return jsonb_build_object(
    'ok', true,
    'suggestion_id', v_suggestion_id,
    'decision_id', v_decision,
    'draft_body', v_draft,
    'amount_minor', v_amount,
    'entitlement', v_ent,
    'notify', v_notify
  );
end;
$$;

revoke all on function public.agent_hub_assist_turn(uuid, text, uuid, text, int, text, int, int) from public;
grant execute on function public.agent_hub_assist_turn(uuid, text, uuid, text, int, text, int, int)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Buyer list + resolve Assist suggestions
-- ---------------------------------------------------------------------------
create or replace function public.buyer_list_assist_suggestions(
  p_conversation_id uuid default null,
  p_status text default 'pending'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_service boolean := coalesce(auth.role(), '') = 'service_role';
  v_rows jsonb;
begin
  if v_uid is null and not v_service then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc), '[]'::jsonb)
    into v_rows
    from (
      select
        s.id,
        s.created_at,
        s.request_id,
        s.conversation_id,
        s.status,
        s.draft_body,
        s.final_body,
        s.skip_reason,
        s.amount_minor,
        s.model,
        s.resolved_at,
        s.resolved_via,
        s.metadata
      from public.agent_suggestions s
      where (
          v_service
          or s.buyer_user_id = v_uid
          or public.is_admin()
          or (
            p_conversation_id is not null
            and public.conversation_user_is_participant(p_conversation_id)
          )
        )
        and (p_conversation_id is null or s.conversation_id = p_conversation_id)
        and (p_status is null or p_status = 'any' or s.status = p_status)
      order by s.created_at desc
      limit 50
    ) t;

  return jsonb_build_object('suggestions', coalesce(v_rows, '[]'::jsonb));
end;
$$;

revoke all on function public.buyer_list_assist_suggestions(uuid, text) from public;
grant execute on function public.buyer_list_assist_suggestions(uuid, text) to authenticated, service_role;

create or replace function public.buyer_resolve_assist_suggestion(
  p_suggestion_id uuid,
  p_action text,
  p_edited_body text default null,
  p_skip_reason text default null,
  p_via text default 'in_app'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_service boolean := coalesce(auth.role(), '') = 'service_role';
  v_row public.agent_suggestions%rowtype;
  v_body text;
  v_policy jsonb;
  v_send jsonb;
  v_req public.requests%rowtype;
  v_vendor uuid;
  v_amount int;
  v_via text := coalesce(nullif(p_via, ''), 'in_app');
begin
  if p_action not in ('send', 'edit', 'skip') then
    raise exception 'invalid_action';
  end if;
  if v_via not in ('in_app', 'whatsapp', 'admin', 'system') then
    v_via := 'in_app';
  end if;

  select * into v_row
    from public.agent_suggestions
   where id = p_suggestion_id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if not v_service and v_uid is distinct from v_row.buyer_user_id and not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if v_row.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', 'not_pending', 'status', v_row.status);
  end if;

  if public.agent_is_killed(v_row.conversation_id) then
    update public.agent_suggestions
       set status = 'cancelled',
           resolved_at = timezone('utc', now()),
           resolved_via = v_via,
           skip_reason = 'kill_switch'
     where id = p_suggestion_id;
    return jsonb_build_object('ok', false, 'error', 'killed');
  end if;

  if p_action = 'skip' then
    update public.agent_suggestions
       set status = 'skipped',
           skip_reason = left(coalesce(nullif(trim(p_skip_reason), ''), 'Skipped'), 240),
           resolved_at = timezone('utc', now()),
           resolved_via = v_via
     where id = p_suggestion_id;

    perform public.agent_record_decision(
      'negotiator', 'blocked', v_row.request_id, v_row.conversation_id, v_row.buyer_user_id,
      'assist', 'rules', 0, 0, '["skipped"]'::jsonb,
      left(coalesce(p_skip_reason, 'Buyer skipped suggestion'), 240),
      jsonb_build_object('suggestion_id', p_suggestion_id, 'via', v_via)
    );

    return jsonb_build_object('ok', true, 'action', 'skip', 'sent', false);
  end if;

  -- send or edit → send
  v_body := case
    when p_action = 'edit' then left(trim(coalesce(p_edited_body, '')), 2000)
    else v_row.draft_body
  end;
  if length(trim(v_body)) = 0 then
    return jsonb_build_object('ok', false, 'error', 'empty_body');
  end if;

  select * into v_req from public.requests where id = v_row.request_id;
  select cp.vendor_profile_id into v_vendor
    from public.conversation_participants cp
   where cp.conversation_id = v_row.conversation_id
     and cp.role = 'vendor'
   limit 1;

  v_amount := coalesce(v_row.amount_minor, 0);
  if v_amount > 0 and v_vendor is not null and v_row.request_id is not null then
    -- Policy engine (Prompt 86): validate counter when we have an amount.
    begin
      v_policy := public.negotiation_propose_counter(
        v_row.request_id,
        v_vendor,
        v_amount,
        v_body,
        false  -- do not send yet; we send via conversation_send as agent
      );
    exception when others then
      v_policy := jsonb_build_object('ok', false, 'code', 'policy_error', 'reason', SQLERRM);
    end;
    if coalesce((v_policy->>'ok')::boolean, false) is not true then
      if coalesce(v_policy->>'code', '') in ('above_ceiling', 'leak', 'below_floor', 'round_limit') then
        return jsonb_build_object(
          'ok', false,
          'error', 'policy_blocked',
          'policy', v_policy
        );
      end if;
      -- Soft: still allow plain reply when there is no open quote/session yet.
    elsif coalesce((v_policy->>'ok')::boolean, false) then
      v_body := coalesce(v_policy->>'scrubbed_message', v_policy->'sent'->>'body', v_body);
    end if;
  end if;

  -- Leak guard before send gate.
  if v_body ~* '(\+?\d[\d\s-]{7,}\d)|(budget|ceiling|walk-?away|max(?:imum)?\s*(?:price|budget))' then
    return jsonb_build_object('ok', false, 'error', 'leak_blocked');
  end if;

  v_body := public.agent_format_outbound(v_body, true);

  v_send := public.conversation_send(
    v_row.conversation_id,
    v_body,
    'in_app',
    'agent'
  );

  update public.agent_suggestions
     set status = case when p_action = 'edit' then 'edited' else 'approved' end,
         final_body = v_body,
         resolved_at = timezone('utc', now()),
         resolved_via = v_via,
         message_id = nullif(v_send->>'message_id', '')::uuid
   where id = p_suggestion_id;

  perform public.agent_record_decision(
    'negotiator', 'replied', v_row.request_id, v_row.conversation_id, v_row.buyer_user_id,
    'assist', 'rules', 0, 0,
    case when p_action = 'edit' then '["edited"]'::jsonb else '["approved"]'::jsonb end,
    left(v_body, 240),
    jsonb_build_object('suggestion_id', p_suggestion_id, 'via', v_via, 'send', v_send)
  );

  return jsonb_build_object(
    'ok', true,
    'action', p_action,
    'sent', true,
    'body', v_body,
    'send', v_send,
    'label', coalesce((public.agent_assistant_settings())->>'label', 'AskAlert assistant')
  );
end;
$$;

revoke all on function public.buyer_resolve_assist_suggestion(uuid, text, text, text, text) from public;
grant execute on function public.buyer_resolve_assist_suggestion(uuid, text, text, text, text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Enhance concierge: needs_claude + disclosure label on sends
-- ---------------------------------------------------------------------------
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
  v_needs_claude boolean := false;
  v_confidence numeric := 0.88;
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
    v_confidence := 0.95;
  elsif v_q ~ '(crypto|bitcoin|lottery|homework|weather|football|politics)' then
    v_kind := 'off_topic';
    v_body := 'I can only help with your AskAlert request, quotes and booking.';
    v_confidence := 0.9;
  elsif v_q ~ '(any\s+update|status|how\s+far|where\s+is|progress|quotes?\s+ready|plumber|vendor)'
        or length(v_q) < 4 then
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
    v_confidence := 0.88;
  else
    v_kind := 'clarify';
    v_confidence := 0.55;
    v_needs_claude := not public.agent_circuit_breaker_open();
    v_body := 'Do you want the status of your request, or to speak with a person?';
  end if;

  v_body := public.agent_format_outbound(v_body, v_kind <> 'handoff');

  if p_send and not v_handoff and not v_needs_claude then
    v_msg := public.conversation_send(
      p_conversation_id,
      v_body,
      'in_app',
      'agent'
    );
  end if;

  v_decision := public.agent_record_decision(
    'buyer_concierge',
    case
      when v_handoff then 'handoff'
      when v_needs_claude then 'fallback'
      else 'replied'
    end,
    v_conv.request_id,
    p_conversation_id,
    v_req.buyer_user_id,
    coalesce(v_req.need_payload->>'involvement', 'assist'),
    'rules',
    0, 0,
    case
      when v_handoff then '["handoff"]'::jsonb
      when v_needs_claude then '["needs_claude"]'::jsonb
      else '[]'::jsonb
    end,
    left(v_body, 240),
    jsonb_build_object(
      'kind', v_kind,
      'quote_count', v_quotes,
      'confidence', v_confidence,
      'needs_claude', v_needs_claude
    )
  );

  return jsonb_build_object(
    'ok', true,
    'kind', v_kind,
    'body', v_body,
    'handoff', v_handoff,
    'needs_claude', v_needs_claude,
    'confidence', v_confidence,
    'decision_id', v_decision,
    'sent', v_msg
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. Wire conversation_send: agent label + moderator + assist trigger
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
      -- Prompt 102: buyer approving an Assist draft sends as AskAlert assistant.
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

  -- Prompt 102: moderator on every buyer↔vendor relayed message.
  if v_kind = 'buyer_vendor' and v_role in ('buyer', 'vendor') then
    v_mod := public.agent_moderate_relay(p_conversation_id, v_body, v_role);
    if coalesce((v_mod->>'safe_to_relay')::boolean, true) is not true
       and coalesce(v_mod->>'risk', '') = 'high' then
      -- Still deliver masked text for contact_leak (already masked), but block injection/scam.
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
    conversation_id,
    thread_id,
    sender_role,
    channel,
    direction,
    kind,
    body,
    filtered,
    flags,
    status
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

  -- Prompt 102: vendor inbound in Assist → draft suggestion (never auto-send).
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
    'display_name', case when v_role in ('agent', 'bot') then v_label else null end
  );
end;
$$;

revoke all on function public.conversation_send(uuid, text, text, text) from public;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 11. Admin Agent snapshot: decisions + suggestion stats + cost
-- ---------------------------------------------------------------------------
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
  v_stats jsonb;
  v_costs jsonb;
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

  select jsonb_build_object(
    'pending', count(*) filter (where status = 'pending'),
    'approved', count(*) filter (where status = 'approved'),
    'edited', count(*) filter (where status = 'edited'),
    'skipped', count(*) filter (where status = 'skipped'),
    'cancelled', count(*) filter (where status = 'cancelled')
  )
    into v_stats
    from public.agent_suggestions
   where created_at > timezone('utc', now()) - interval '30 days';

  select coalesce(jsonb_agg(row_to_json(c)::jsonb), '[]'::jsonb)
    into v_costs
    from (
      select
        d.conversation_id,
        count(*)::int as decisions,
        sum(d.input_tokens + d.output_tokens)::int as tokens,
        count(*) filter (where d.outcome = 'suggestion')::int as suggestions,
        max(d.created_at) as last_at
      from public.agent_decisions d
      where d.conversation_id is not null
        and d.created_at > timezone('utc', now()) - interval '30 days'
      group by d.conversation_id
      order by max(d.created_at) desc
      limit 40
    ) c;

  return jsonb_build_object(
    'kill_switch', public.agent_kill_switch_state(),
    'circuit_breaker', public.agent_circuit_breaker_state(),
    'decisions', coalesce(v_rows, '[]'::jsonb),
    'suggestion_stats', coalesce(v_stats, '{}'::jsonb),
    'cost_by_conversation', coalesce(v_costs, '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 12. Pending action kind for Assist edit-on-WhatsApp
-- ---------------------------------------------------------------------------
alter table public.whatsapp_pending_actions
  drop constraint if exists whatsapp_pending_actions_kind_check;

alter table public.whatsapp_pending_actions
  add constraint whatsapp_pending_actions_kind_check
  check (kind in (
    'vendor_ask_prompt',
    'vendor_lead_pick',
    'buyer_ask_prompt',
    'assist_edit_prompt'
  ));

create or replace function public.whatsapp_pending_set(
  p_identity_id uuid,
  p_kind text,
  p_payload jsonb default '{}'::jsonb,
  p_ttl_minutes integer default 30
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  if p_kind not in (
    'vendor_ask_prompt', 'vendor_lead_pick', 'buyer_ask_prompt', 'assist_edit_prompt'
  ) then
    raise exception 'invalid_pending_kind';
  end if;
  insert into public.whatsapp_pending_actions (identity_id, kind, payload, expires_at, updated_at)
  values (
    p_identity_id,
    p_kind,
    coalesce(p_payload, '{}'::jsonb),
    timezone('utc', now()) + make_interval(mins => greatest(coalesce(p_ttl_minutes, 30), 1)),
    timezone('utc', now())
  )
  on conflict (identity_id) do update
    set kind = excluded.kind,
        payload = excluded.payload,
        expires_at = excluded.expires_at,
        updated_at = excluded.updated_at;
  return jsonb_build_object('ok', true, 'kind', p_kind);
end;
$$;

-- Grants for new helpers
revoke all on function public.agent_assistant_settings() from public;
grant execute on function public.agent_assistant_settings() to authenticated, service_role;
revoke all on function public.agent_format_outbound(text, boolean) from public;
grant execute on function public.agent_format_outbound(text, boolean) to service_role;
revoke all on function public.agent_circuit_breaker_state() from public;
grant execute on function public.agent_circuit_breaker_state() to authenticated, service_role;
revoke all on function public.agent_circuit_breaker_open() from public;
grant execute on function public.agent_circuit_breaker_open() to authenticated, service_role;
revoke all on function public.agent_circuit_breaker_record(boolean) from public;
grant execute on function public.agent_circuit_breaker_record(boolean) to service_role;
