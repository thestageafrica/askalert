-- =============================================================================
-- Findings H and I: one price reader, public.money_read, used by every SQL site that reads a price from text.
-- The functions below are the previous definitions with only the reading (and \b -> \y) changed.
-- Down: supabase/rollbacks/20261211000181_money_read_one_reader.down.sql
-- =============================================================================

-- SQL twin of packages/core/src/money-read.ts; both run packages/core/src/money-read.cases.json.
create or replace function public.money_words_value(p_run text)
returns numeric
language plpgsql
immutable
set search_path = public
as $$
declare
  v_tokens text[];
  v_total numeric := 0;
  v_cur numeric := 0;
  t text;
  i int;
  v_units constant jsonb := '{"one":1,"two":2,"three":3,"four":4,"five":5,"six":6,"seven":7,"eight":8,"nine":9,"ten":10,"eleven":11,"twelve":12,"thirteen":13,"fourteen":14,"fifteen":15,"sixteen":16,"seventeen":17,"eighteen":18,"nineteen":19,"twenty":20,"thirty":30,"forty":40,"fifty":50,"sixty":60,"seventy":70,"eighty":80,"ninety":90}';
begin
  v_tokens := array(select x from regexp_split_to_table(p_run, '[\s-]+') x where x not in ('', 'and', 'naira'));
  for i in 1 .. coalesce(array_length(v_tokens, 1), 0) loop
    t := v_tokens[i];
    if v_units ? t then v_cur := v_cur + (v_units->>t)::numeric;
    elsif t = 'half' then v_cur := v_cur + 0.5;
    elsif t = 'a' then
      if v_tokens[i + 1] is distinct from 'half' and v_cur = 0 and v_tokens[i - 1] is distinct from 'half' then v_cur := 1; end if;
    elsif t = 'hundred' then v_cur := (case when v_cur = 0 then 1 else v_cur end) * 100;
    elsif t = 'million' then v_total := v_total + (case when v_cur = 0 then 1 else v_cur end) * 1000000; v_cur := 0;
    else v_total := v_total + (case when v_cur = 0 then 1 else v_cur end) * 1000; v_cur := 0;
    end if;
  end loop;
  return v_total + v_cur;
end;
$$;
revoke all on function public.money_words_value(text) from public, anon, authenticated;
grant execute on function public.money_words_value(text) to service_role;

create or replace function public.money_read(p_text text)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  v text := lower(coalesce(p_text, ''));
  v_month constant text := '(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)';
  v_word constant text := '(?:seventeen|thirteen|fourteen|eighteen|nineteen|fifteen|sixteen|seventy|hundred|eleven|twelve|twenty|thirty|forty|fifty|sixty|eighty|ninety|thousand|million|grand|three|seven|eight|half|four|five|nine|one|two|six|ten|a|k)';
  v_first constant text := '(?:seventeen|thirteen|fourteen|eighteen|nineteen|fifteen|sixteen|seventy|eleven|twelve|twenty|thirty|forty|fifty|sixty|eighty|ninety|three|seven|eight|half|four|five|nine|one|two|six|ten|a)';
  v_pattern text;
  m text[];
  v_amounts bigint[] := '{}';
  v_naira numeric;
  v_factor numeric;
begin
  -- Things that look like numbers and are not money are blanked first.
  foreach v_pattern in array array[
    '(?:https?://|www\.)\S+|\S+@\S+',
    '(?<![\d,.])(?:\+\d[\d\s-]{8,}\d|234[\s-]?[789][01]\d[\d\s-]{6,}\d|0[789][01]\d[\s-]?\d{3}[\s-]?\d{4})(?!\d|,\d)',
    '(?<![\d,])(?:19|20)\d\d[-/](?:1[0-2]|0?[1-9])(?:[-/]\d{1,2})?(?!\d)',
    '(?<![\d,])\d{1,2}[/.-]\d{1,2}[/.-](?:19|20)?\d\d(?!\d)',
    '(?<![\d,.])\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?' || v_month || '(?![a-z])(?:,?\s*(?:19|20)\d\d)?',
    '(?<![a-z])' || v_month || '\s+(?:(?:19|20)\d\d|\d{1,2}(?:st|nd|rd|th)?)(?!\d|,\d|[a-z])',
    '(?<![\d,])\d{1,2}(?::\d\d)(?!\d)|(?<![\d,.])\d{1,2}\s?[ap]\.?m(?![a-z])\.?',
    '(?<![\d,.])\d+(?:st|nd|rd|th)(?![a-z])',
    '(?:#|(?<![a-z])(?:ref|reference|invoice|order|booking|receipt|id|code|account|acct)(?![a-z])\.?(?:\s*(?:no\.?|number|#|is))?\s*[:#-]?)\s*[a-z]{0,5}-?\d[\d-]*(?!\d|,\d|[a-z])',
    '(?<![a-z0-9])(?!ngn\d|n\d)[a-z]{1,8}[-_]?\d{2,}[a-z0-9-]*',
    '(?<![\d,.])\d[\d,]*(?:\.\d+)?\s*(?:litres?|liters?|kg|km|metres?|meters?|sqm|pieces?|pcs|units?|guests?|pax|people|heads?|persons?|rooms?|days?|hours?|hrs?|weeks?|months?|years?|percent|plates?|cartons?|bags?|kva)(?![a-z])|\d+(?:\.\d+)?\s*%'
  ] loop
    v := regexp_replace(v, v_pattern, ' ~ ', 'g');
  end loop;

  -- Number words.
  for m in
    select regexp_matches(v, '((?<![a-z0-9])(?<!\d\s)' || v_first || '(?![a-z])(?:(?:\s+|-)(?:and\s+)?' || v_word || '(?![a-z]))*(\s*naira(?![a-z]))?)', 'g')
  loop
    continue when m[1] !~ '(?<![a-z])(?:thousand|million|grand|k)(?![a-z])' and m[2] is null;
    v_naira := public.money_words_value(m[1]);
    continue when v_naira < 1000 and m[2] is null;
    if v_naira > 0 and v_naira <= 21000000 then v_amounts := v_amounts || round(v_naira * 100)::bigint; end if;
    v := replace(v, m[1], ' ~ ');
  end loop;

  -- Figures: sign, whole, fraction, gap, scale, naira.
  for m in
    select regexp_matches(v, '(?:(₦|ngn|(?<![a-z])n(?=\d))\s*)?(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?!\d)(?:(\s*)(k|m|thousand|million|grand)(?![a-z0-9-]))?(\s*naira(?![a-z]))?', 'g')
  loop
    v_naira := (replace(m[2], ',', '') || coalesce(m[3], ''))::numeric;
    v_factor := case when m[5] in ('m', 'million') then 1000000 when m[5] is not null then 1000 else 1 end;
    -- "10 m" of cable is not ten million unless the text says it is money.
    continue when m[5] = 'm' and coalesce(m[4], '') <> '' and m[1] is null and m[6] is null;
    continue when m[1] is null and m[5] is null and m[6] is null and position(',' in m[2]) = 0
                  and (v_naira < 1000 or v_naira between 1990 and 2099);
    v_naira := v_naira * v_factor;
    if v_naira > 0 and v_naira <= 21000000 then v_amounts := v_amounts || round(v_naira * 100)::bigint; end if;
  end loop;

  v_amounts := array(select distinct x from unnest(v_amounts) x order by 1);
  return jsonb_build_object(
    'status', case coalesce(array_length(v_amounts, 1), 0) when 0 then 'none' when 1 then 'one' else 'ambiguous' end,
    'amount_minor', case when array_length(v_amounts, 1) = 1 then v_amounts[1] end,
    'amounts', to_jsonb(v_amounts)
  );
end;
$$;
revoke all on function public.money_read(text) from public, anon, authenticated;
grant execute on function public.money_read(text) to service_role;

CREATE OR REPLACE FUNCTION public.agent_hub_assist_turn_pre74(p_conversation_id uuid, p_vendor_message text, p_trigger_message_id uuid DEFAULT NULL::uuid, p_draft_override text DEFAULT NULL::text, p_amount_minor integer DEFAULT NULL::integer, p_model text DEFAULT 'rules'::text, p_input_tokens integer DEFAULT 0, p_output_tokens integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  v_money jsonb;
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
    v_money := public.money_read(v_q);
    v_parsed_amount := (v_money->>'amount_minor')::int;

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
    elsif v_money->>'status' = 'ambiguous' then
      v_draft := 'Thanks. Please confirm one total price for the listed scope.';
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
$function$;

CREATE OR REPLACE FUNCTION public.agent_hub_autopilot_turn_core(p_conversation_id uuid, p_vendor_message text, p_trigger_message_id uuid DEFAULT NULL::uuid, p_draft_override text DEFAULT NULL::text, p_amount_minor integer DEFAULT NULL::integer, p_model text DEFAULT 'rules'::text, p_input_tokens integer DEFAULT 0, p_output_tokens integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_conv public.conversations%rowtype;
  v_req public.requests%rowtype;
  v_run public.autopilot_runs%rowtype;
  v_vendor uuid;
  v_session_id uuid;
  v_money jsonb;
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
  v_money := public.money_read(v_q);
  if p_amount_minor is not null and p_amount_minor > 0 then
    v_parsed := p_amount_minor;
  else
    v_parsed := (v_money->>'amount_minor')::int;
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
  elsif length(v_q) > 0 and p_amount_minor is null and v_money->>'status' <> 'one'
        and not (v_q ~* '\y(no|cannot|can''t|refuse|not possible|final price)\y' and v_session.round >= 1) then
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
  if v_q ~* '\y(no|cannot|can''t|refuse|not possible|final price)\y' and v_session.round >= 1 then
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
$function$;

CREATE OR REPLACE FUNCTION public.agent_hub_vendor_liaison_turn(p_conversation_id uuid, p_message text, p_send boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if (public.money_read(v_q)->>'status' <> 'none' or v_q ~ '\d{2,}') and v_q ~ '(quote|price|rate|charge|cost|fit do|na )' then
    v_kind := 'quote_parse';
    v_amount := null;
    v_amount := (public.money_read(v_q)->>'amount_minor')::int;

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
$function$;
