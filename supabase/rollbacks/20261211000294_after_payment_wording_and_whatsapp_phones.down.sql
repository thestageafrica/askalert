-- Down for 20261211000294: the earlier wording, and the WhatsApp phone pass removed (numbers are masked again).
drop function if exists public.whatsapp_relay_phone_pass(text, uuid, uuid);

create or replace function public.mask_street_address(p_text text)
returns text
language plpgsql
immutable
set search_path = public
as $fn$
declare
  t text := p_text;
  mark constant text := '[address shared after booking]';
  -- Words that are never part of a street name: units, time, money and everyday words.
  stop constant text := '(?:minutes?|mins?|hours?|hrs|days?|weeks?|months?|years?|bedrooms?|bed|rooms?|am|pm|naira|units?|pieces|pcs|inch|inches|metres?|meters?|km|times|to|of|for|on|in|the|a|an|and|or|before|after|per|x|seater|bags?|litres?|liters?|hp|kva|people|guests|plates|way|is|are|be|at|by|from|with|this|that|my|your|our|their|his|her|we|i|you|it|will|can|should|not|no|more|left|each|extra|flash|hard|test|million|thousand|k|good|bad|new|old|big|small|main|same|whole|every|other|next|which|what|one|two|some|any|side)';
  nm text;
  cap constant text := '(?:(?!(?:The|This|That|My|Your|Our|A|An|No|On|In|At|By|Bad|Good|Is|Very|So|Too|Not|One|Any|Which|What|Same|Every|Each|Either|Other|Main|Please|Come|We|I|You|All|Half|Long|Real|Google|Flash|Hard|Test|Stay|Get|Keep|Be|Are|Will|Can|Its|It)\y)[A-Z][a-zA-Z''’\-]*\s+){1,3}';
  -- Amounts and durations after a number mean it is not a unit number.
  not_amount constant text := '(?!\s*(?:k\y|m\y|naira|million|thousand|,\d|\.\d|:\d|%|sqm|units?\y|pieces|pcs|hours?|days?|weeks?|months?|bags?|inch|per\y|x\y|times|am\y|pm\y|minutes?|mins|bed|rooms?))';
begin
  if t is null or btrim(t) = '' then
    return t;
  end if;
  nm := '(?:(?!' || stop || '\y)[a-z][a-z''’.\-]*)';

  -- "12 Admiralty Way", "No. 5 Bola Ajibola Street", "plot 3/4 Adewale close"
  t := regexp_replace(t,
    '(^|[^0-9a-z₦$.,:/\-])(?:(?:no|number|house|plot)\.?\s*#?\s*)?\d{1,4}[a-h]?(?:\s*/\s*\d{1,4})?\s*,?\s+(?:' || nm || '\s+){1,4}(?:street|str|st|close|crescent|cresent|road|rd|avenue|ave|drive|way|lane|boulevard|estate|terrace)\y\.?',
    '\1' || mark, 'gi');
  -- "Road 5", "Close 12"
  t := regexp_replace(t, '\y(?:road|avenue|street|crescent)\s+\d{1,3}[a-h]?\y' || not_amount, mark, 'gi');
  t := regexp_replace(t, '\yClose\s+\d{1,3}[A-H]?\y' || not_amount, mark, 'g');
  -- "house number 5", "plot 14", "block 4", "flat 3B"
  t := regexp_replace(t, '\y(?:flat|apartment|apt|suite|block|blk|house\s+(?:no\.?|number)|house\s*#|house)\s*[#.]?\s*\d{1,3}[a-h]?\y' || not_amount, mark, 'gi');
  t := regexp_replace(t, '\yplot\s*[#.]?\s*\d{1,4}[a-h]?\y' || not_amount, mark, 'gi');
  t := regexp_replace(t, '\y(?:[Bb]lock|BLOCK|[Ff]lat|FLAT)\s+[A-H]\y(?![a-zA-Z''])', mark, 'g');
  -- Named streets without a number: "Bola Ajibola street"
  t := regexp_replace(t, '\y(?:' || nm || '\s+){1,3}(?:street|crescent|avenue)\y', mark, 'gi');
  -- With capitals, the wider endings: "Admiralty Way", "Chevy View Estate"
  t := regexp_replace(t, '\y' || cap || '(?:Road|Rd|Close|Way|Drive|Lane|Estate|Boulevard)\y', mark, 'g');
  -- Well-known Lekki and Victoria Island roads typed in small letters
  t := regexp_replace(t,
    '\y(?:admiralty\s+(?:way|road)|adeola\s+odeku|ahmadu\s+bello\s+way|ozumba\s+mbadiwe|akin\s+adesola|adetokunbo\s+ademola|fola\s+osibo|freedom\s+way|bishop\s+aboyade\s+cole|ligali\s+ayorinde|idowu\s+taylor|saka\s+tinubu|ajose\s+adeogun|sanusi\s+fafunwa)\y',
    mark, 'gi');
  -- Landmarks: "opposite the Total filling station", "behind Shoprite", "Jakande bus stop"
  t := regexp_replace(t,
    '\y(?:opposite|behind|beside|adjacent(?:\s+to)?|next\s+(?:door\s+)?to)\s+(?:the\s+)?(?:' || nm || '\s+){0,3}(?:church|mosque|filling\s+station|petrol\s+station|police\s+station|bus\s*stop|school|bank|market|mall|plaza|hotel|hospital|pharmacy|supermarket|roundabout|junction|estate|tower|clinic|restaurant)\y',
    mark, 'gi');
  t := regexp_replace(t,
    '\y(?:[Oo]pposite|[Bb]ehind|[Bb]eside)\s+(?!(?:The|Schedule|Me|Him|Her|Us|Them|I|You)\y)[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*',
    mark, 'g');
  t := regexp_replace(t, '\y(?:' || nm || '\s+){1,2}bus\s*stop\y', mark, 'gi');

  -- One placeholder for one address written in several parts.
  return regexp_replace(t,
    '(\[address shared after booking\])(?:[\s,;\-]*(?:(?:off|in|at)\s+)?\[address shared after booking\])+', '\1', 'g');
end;
$fn$;

create or replace function public.buyer_milestone_copy(p_milestone text)
returns jsonb
language sql
immutable
as $$
  select case
    when p_milestone = 'vendors_contacted' then jsonb_build_object(
      'title', 'Vendors contacted',
      'body', 'We asked vendors for quotes. Contact details stay private until you book.',
      'event_type', 'vendor_replied')
    else public.buyer_milestone_copy_base(p_milestone)
  end;
$$;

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
