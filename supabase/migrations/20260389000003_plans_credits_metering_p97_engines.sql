-- Prompt 97: wire engines/senders to consume_entitlement.

-- ---------------------------------------------------------------------------
-- 1. Patch request_create usage insert via helper (avoid double-count)
-- ---------------------------------------------------------------------------

create or replace function public.request_create(
  p_channel text,
  p_buyer_user_id uuid,
  p_whatsapp_buyer_id uuid,
  p_whatsapp_identity_id uuid,
  p_payload jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payload jsonb;
  v_category text;
  v_location text;
  v_type text;
  v_involvement text;
  v_source text;
  v_buyer_key text;
  v_elem jsonb;
  v_items jsonb := '[]'::jsonb;
  v_items_sorted jsonb;
  v_item_count integer;
  v_slugs text[] := array[]::text[];
  v_slug text;
  v_qty integer;
  v_text text;
  v_start date;
  v_end date;
  v_budget_min integer;
  v_budget_max integer;
  v_version_id uuid;
  v_version_number integer := 0;
  v_snapshot jsonb;
  v_category_json jsonb;
  v_geo jsonb;
  v_fingerprint text;
  v_existing_id uuid;
  v_recent integer;
  v_request_id uuid;
  v_mission_id uuid;
  v_ref text;
  v_structured jsonb;
  v_need jsonb;
  v_referral text;
  v_inspection boolean := false;
  v_media_ids uuid[] := array[]::uuid[];
  v_media_id uuid;
  v_start_time text;
  v_limit_hour integer;
  v_limit_day integer;
begin
  if p_channel not in ('app', 'web', 'whatsapp', 'admin') then
    raise exception 'channel_invalid' using errcode = '22023';
  end if;
  v_source := case p_channel when 'whatsapp' then 'whatsapp' when 'admin' then 'agent' else 'web' end;

  if p_whatsapp_identity_id is not null then
    v_buyer_key := 'wa:' || p_whatsapp_identity_id::text;
  elsif p_buyer_user_id is not null then
    v_buyer_key := 'user:' || p_buyer_user_id::text;
  else
    raise exception 'buyer_required' using errcode = '22023';
  end if;

  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'payload_invalid' using errcode = '22023';
  end if;
  v_payload := p_payload - 'catalogVersion';

  v_category := btrim(coalesce(v_payload->>'categorySlug', ''));
  if v_category = '' then
    raise exception 'category_required' using errcode = '22023';
  end if;
  v_location := btrim(coalesce(v_payload->>'locationSlug', ''));
  if v_location = '' then
    raise exception 'location_required' using errcode = '22023';
  end if;
  v_type := nullif(btrim(coalesce(v_payload->>'typeSlug', '')), '');
  v_involvement := coalesce(nullif(v_payload->>'involvement', ''), 'assist');
  if v_involvement not in ('match', 'relay', 'assist', 'autopilot') then
    raise exception 'involvement_invalid' using errcode = '22023';
  end if;
  v_start_time := nullif(btrim(coalesce(v_payload->>'startTime', '')), '');
  if v_start_time is not null and v_start_time !~ '^\d{2}:\d{2}$' then
    raise exception 'time_invalid' using errcode = '22023';
  end if;

  if char_length(coalesce(v_payload->>'title', '')) > 160
     or char_length(coalesce(v_payload->>'venueText', '')) > 240
     or char_length(coalesce(v_payload->>'notes', '')) > 1000
     or char_length(coalesce(v_payload->>'summary', '')) > 2000 then
    raise exception 'text_too_long' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(v_payload->'answers', '{}'::jsonb)) <> 'object' then
    raise exception 'payload_invalid' using errcode = '22023';
  end if;

  select v.id, v.version_number, v.snapshot
    into v_version_id, v_version_number, v_snapshot
    from public.catalog_versions v
   where v.id = public.catalog_p80_current_version_id();

  if v_version_id is not null then
    select e.value into v_category_json
      from jsonb_array_elements(coalesce(v_snapshot->'categories', '[]'::jsonb)) as e(value)
     where e.value->>'category_slug' = v_category
     limit 1;

    if v_category_json is null or v_category_json->>'status' = 'draft' then
      raise exception 'category_not_found' using errcode = '22023';
    end if;
    if v_category_json->>'status' = 'paused' then
      raise exception 'category_paused' using errcode = '22023';
    end if;
    if v_category_json->>'status' = 'archived' then
      raise exception 'category_archived' using errcode = '22023';
    end if;
    if v_type is not null and not exists (
      select 1 from jsonb_array_elements(coalesce(v_category_json->'types', '[]'::jsonb)) as t(value)
       where t.value->>'slug' = v_type and coalesce(t.value->>'status', 'active') = 'active'
    ) then
      raise exception 'type_not_found' using errcode = '22023';
    end if;
  end if;

  begin
    select snapshot into v_geo
      from public.geo_versions
     order by version_number desc
     limit 1;
    if v_geo is not null and exists (
      select 1 from jsonb_array_elements(coalesce(v_geo->'nodes', '[]'::jsonb)) as n(value)
       where n.value->>'slug' = v_location
         and coalesce(n.value->>'status', 'active') in ('paused', 'archived', 'draft')
    ) then
      raise exception 'location_paused' using errcode = '22023';
    end if;
  exception when undefined_table then
    null;
  end;

  if coalesce(jsonb_typeof(v_payload->'items'), '') <> 'array' then
    raise exception 'items_required' using errcode = '22023';
  end if;
  if jsonb_array_length(v_payload->'items') = 0 then
    raise exception 'items_required' using errcode = '22023';
  end if;
  if jsonb_array_length(v_payload->'items') > 30 then
    raise exception 'items_too_many' using errcode = '22023';
  end if;

  for v_elem in select e.value from jsonb_array_elements(v_payload->'items') as e(value) loop
    if jsonb_typeof(v_elem) <> 'object' then
      raise exception 'item_invalid' using errcode = '22023';
    end if;
    v_slug := btrim(coalesce(v_elem->>'serviceSlug', ''));
    if v_slug = '' or char_length(v_slug) > 80 then
      raise exception 'item_invalid' using errcode = '22023';
    end if;
    if v_slug = any(v_slugs) then
      raise exception 'duplicate_service' using errcode = '22023';
    end if;
    begin
      v_qty := (v_elem->>'quantity')::integer;
    exception when others then
      v_qty := null;
    end;
    if v_qty is null or v_qty < 1 or v_qty > 1000 then
      raise exception 'quantity_invalid' using errcode = '22023';
    end if;
    if jsonb_typeof(coalesce(v_elem->'attributes', '{}'::jsonb)) <> 'object' then
      raise exception 'item_invalid' using errcode = '22023';
    end if;
    if v_category_json is not null and not exists (
      select 1 from jsonb_array_elements(coalesce(v_category_json->'services', '[]'::jsonb)) as s(value)
       where s.value->>'slug' = v_slug and coalesce(s.value->>'status', 'active') = 'active'
    ) then
      raise exception 'service_not_found' using errcode = '22023';
    end if;
    if v_category_json is not null and exists (
      select 1 from jsonb_array_elements(coalesce(v_category_json->'services', '[]'::jsonb)) as s(value)
       where s.value->>'slug' = v_slug
         and (
           coalesce((s.value->>'requires_inspection')::boolean, false)
           or coalesce(s.value->>'inspection_mode', '') in ('required', 'offer')
         )
    ) then
      v_inspection := true;
    end if;

    v_slugs := array_append(v_slugs, v_slug);
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'serviceSlug', v_slug,
      'quantity', v_qty,
      'attributes', coalesce(v_elem->'attributes', '{}'::jsonb)
    ));
  end loop;
  v_item_count := jsonb_array_length(v_items);

  select coalesce(jsonb_agg(e.value order by e.value->>'serviceSlug'), '[]'::jsonb)
    into v_items_sorted
    from jsonb_array_elements(v_items) as e(value);

  v_text := nullif(btrim(coalesce(v_payload->>'startDate', '')), '');
  if v_text is not null then
    if v_text !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'date_invalid' using errcode = '22023';
    end if;
    begin
      v_start := v_text::date;
    exception when others then
      raise exception 'date_invalid' using errcode = '22023';
    end;
    if v_start < (timezone('Africa/Lagos', now()))::date then
      raise exception 'date_in_past' using errcode = '22023';
    end if;
  end if;
  v_text := nullif(btrim(coalesce(v_payload->>'endDate', '')), '');
  if v_text is not null then
    begin
      v_end := v_text::date;
    exception when others then
      raise exception 'date_invalid' using errcode = '22023';
    end;
    if v_start is not null and v_end < v_start then
      raise exception 'date_invalid' using errcode = '22023';
    end if;
  end if;

  v_budget_min := public.request_p81_minor(v_payload->'budgetMinMinor');
  v_budget_max := public.request_p81_minor(v_payload->'budgetMaxMinor');
  if v_budget_min is not null and v_budget_max is not null and v_budget_min > v_budget_max then
    raise exception 'budget_invalid' using errcode = '22023';
  end if;

  if v_payload ? 'attachmentMediaIds' then
    if jsonb_typeof(v_payload->'attachmentMediaIds') <> 'array' then
      raise exception 'attachment_invalid' using errcode = '22023';
    end if;
    for v_elem in select e.value from jsonb_array_elements(v_payload->'attachmentMediaIds') as e(value) loop
      begin
        v_media_id := (v_elem #>> '{}')::uuid;
      exception when others then
        raise exception 'attachment_invalid' using errcode = '22023';
      end;
      v_media_ids := array_append(v_media_ids, v_media_id);
    end loop;
  end if;

  if p_idempotency_key is not null then
    if char_length(btrim(p_idempotency_key)) = 0 or char_length(p_idempotency_key) > 500 then
      raise exception 'idempotency_key_invalid' using errcode = '22023';
    end if;
    select i.request_id into v_existing_id
      from public.request_idempotency i
     where i.buyer_key = v_buyer_key and i.idempotency_key = p_idempotency_key;
    if found then
      return public.request_p81_result(v_existing_id, true, false);
    end if;
  end if;

  v_fingerprint := md5(jsonb_build_object(
    'category', v_category,
    'type', v_type,
    'location', v_location,
    'start', v_start,
    'end', v_end,
    'budgetMin', v_budget_min,
    'budgetMax', v_budget_max,
    'items', v_items_sorted
  )::text);

  select r.id into v_existing_id
    from public.requests r
   where r.buyer_key = v_buyer_key
     and r.dedupe_key = v_fingerprint
     and r.status <> 'cancelled'
     and r.created_at > now() - interval '10 minutes'
   order by r.created_at desc
   limit 1;
  if found then
    return public.request_p81_result(v_existing_id, false, true);
  end if;

  select (lim ->> 'perHour')::integer, (lim ->> 'perDay')::integer
    into v_limit_hour, v_limit_day
    from (select public.request_abuse_limits() as lim) q;

  select count(*) into v_recent from public.requests r
   where r.buyer_key = v_buyer_key and r.created_at > now() - interval '1 hour';
  if v_recent >= v_limit_hour then
    raise exception 'too_many_requests' using errcode = '53400';
  end if;
  select count(*) into v_recent from public.requests r
   where r.buyer_key = v_buyer_key and r.created_at > now() - interval '24 hours';
  if v_recent >= v_limit_day then
    raise exception 'too_many_requests' using errcode = '53400';
  end if;

  if p_whatsapp_identity_id is not null then
    select nullif(referral_code_attributed, '') into v_referral
      from public.whatsapp_identities where id = p_whatsapp_identity_id;
  end if;
  v_referral := coalesce(nullif(btrim(coalesce(v_payload->>'referralCode', '')), ''), v_referral);

  if p_idempotency_key is not null then
    perform set_config('askalert.request_idempotency', p_idempotency_key, true);
  end if;
  perform public.request_check_entitlement(p_channel, p_buyer_user_id, p_whatsapp_identity_id);

  if v_involvement = 'autopilot' and p_buyer_user_id is not null then
    perform public.consume_entitlement_or_raise(
      p_buyer_user_id,
      'buyer',
      'autopilot_session',
      jsonb_build_object('channel', p_channel),
      'autopilot_session:' || coalesce(p_idempotency_key, gen_random_uuid()::text)
    );
  end if;

  v_structured := jsonb_strip_nulls(v_payload || jsonb_build_object(
    'categorySlug', v_category,
    'locationSlug', v_location,
    'typeSlug', v_type,
    'items', v_items,
    'involvement', v_involvement,
    'startDate', v_start,
    'endDate', v_end,
    'startTime', v_start_time,
    'budgetMinMinor', v_budget_min,
    'budgetMaxMinor', v_budget_max,
    'requiresInspection', case when v_inspection then true else null end,
    'referralCode', v_referral
  ));
  v_need := jsonb_strip_nulls(jsonb_build_object(
    'catalogVersion', v_version_number,
    'title', nullif(v_payload->>'title', ''),
    'categoryName', nullif(v_payload->>'categoryName', ''),
    'involvement', v_involvement,
    'answers', coalesce(v_payload->'answers', '{}'::jsonb),
    'summary', nullif(v_payload->>'summary', ''),
    'notes', nullif(v_payload->>'notes', ''),
    'referralCode', v_referral,
    'structured', v_structured
  ));

  v_ref := case when p_channel = 'whatsapp' then 'WA-' else 'ASK-' end
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.requests (
    buyer_user_id, whatsapp_buyer_id, whatsapp_identity_id, request_source, request_ref,
    category_slug, area_slug, need_payload, budget_min_minor, budget_max_minor, currency,
    status, catalog_version_id, buyer_key, dedupe_key, lifecycle
  )
  values (
    p_buyer_user_id, p_whatsapp_buyer_id, p_whatsapp_identity_id, v_source, v_ref,
    v_category, v_location, v_need, v_budget_min, v_budget_max, 'NGN',
    'active', v_version_id, v_buyer_key, v_fingerprint, 'SUBMITTED'
  )
  returning id into v_request_id;

  insert into public.request_items (request_id, service_slug, quantity, attributes, sort_order)
  select v_request_id, e.value->>'serviceSlug', (e.value->>'quantity')::integer, e.value->'attributes', e.ord - 1
    from jsonb_array_elements(v_items) with ordinality as e(value, ord);

  insert into public.missions (request_id, status, expires_at)
  values (v_request_id, 'SEARCHING', timezone('utc', now()) + interval '48 hours')
  returning id into v_mission_id;

  if array_length(v_media_ids, 1) is not null then
    perform public.request_link_attachments(v_request_id, v_media_ids, 4);
  end if;

  perform public.request_record_event(
    v_request_id, 'created', p_channel, p_buyer_user_id,
    jsonb_build_object(
      'catalogVersion', v_version_number,
      'items', v_item_count,
      'source', v_source,
      'requiresInspection', v_inspection,
      'referralAttributed', v_referral is not null
    )
  );

  update public.requests set lifecycle = 'MATCHING' where id = v_request_id;

  perform public.request_schedule_timers(v_request_id, v_mission_id);

  perform public.request_record_create_usage(p_buyer_user_id, v_request_id::text);

  if p_idempotency_key is not null then
    insert into public.request_idempotency (buyer_key, idempotency_key, request_id)
    values (v_buyer_key, p_idempotency_key, v_request_id)
    on conflict do nothing;
  end if;

  return public.request_p81_result(v_request_id, false, false);
end;
$$;

revoke all on function public.request_create(text, uuid, uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.request_create(text, uuid, uuid, uuid, jsonb, text) to service_role;

-- ---------------------------------------------------------------------------
-- 2. conversation_send meters relay_message to SENDER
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
begin
  if p_channel not in ('whatsapp', 'in_app', 'push', 'email') then
    raise exception 'invalid_channel';
  end if;

  select c.kind, c.status into v_kind, v_status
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

  if v_kind = 'buyer_vendor' and v_role in ('buyer', 'vendor', 'admin') then
    v_body := (public.conversation_hub_mask_body(p_body) ->> 'body');
    v_filtered := coalesce((public.conversation_hub_mask_body(p_body) ->> 'filtered')::boolean, false);
  else
    v_body := left(trim(coalesce(p_body, '')), 4096);
  end if;

  if length(trim(v_body)) = 0 then
    raise exception 'empty_body';
  end if;

  -- Meter SENDER allowance before costly relay / WhatsApp.
  if v_uid is not null and v_role in ('buyer', 'vendor') then
    v_mode := case when v_role = 'vendor' then 'vendor' else 'buyer' end;
    if p_channel = 'whatsapp' then
      v_ent := public.consume_entitlement_or_raise(
        v_uid, v_mode, 'send_whatsapp_service',
        jsonb_build_object('channel', p_channel, 'conversation_id', p_conversation_id),
        'relay_wa:' || p_conversation_id::text || ':' || gen_random_uuid()::text
      );
    else
      v_ent := public.consume_entitlement_or_raise(
        v_uid, v_mode, 'relay_message',
        jsonb_build_object('channel', p_channel, 'conversation_id', p_conversation_id),
        'relay:' || p_conversation_id::text || ':' || gen_random_uuid()::text
      );
    end if;
  end if;

  v_msg_channel := case p_channel when 'whatsapp' then 'whatsapp' else 'app' end;
  v_thread := public.conversation_whatsapp_thread_id(p_conversation_id);
  v_flags := jsonb_build_object(
    'hub_channel', p_channel,
    'masked', v_filtered,
    'sender_role', v_role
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

  return jsonb_build_object(
    'ok', true,
    'message_id', v_message_id,
    'seq', v_seq,
    'body', v_body,
    'filtered', v_filtered,
    'channel', p_channel,
    'entitlement', v_ent
  );
end;
$$;

revoke all on function public.conversation_send(uuid, text, text, text) from public;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. WhatsApp lead alert metering (in-app leads are NOT metered)
-- ---------------------------------------------------------------------------

create or replace function public.request_deliver_match_lead(
  p_match_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match public.request_matches;
  v_r public.requests;
  v_m public.missions;
  v_settings jsonb := public.request_outreach_settings();
  v_daily_cap integer;
  v_sent_today integer;
  v_identity uuid;
  v_lead jsonb;
  v_lead_id uuid;
  v_payload jsonb;
  v_ref text;
  v_summary text;
  v_wa_live boolean := public.requests_leads_live();
  v_ent jsonb;
  v_wa_allowed boolean := false;
begin
  select * into v_match from public.request_matches where id = p_match_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_match');
  end if;
  if v_match.status <> 'selected' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_match.status);
  end if;

  select * into v_r from public.requests where id = v_match.request_id;
  select * into v_m from public.missions where id = v_match.mission_id;

  v_daily_cap := greatest(coalesce((v_settings->>'dailyLeadCap')::int, 20), 1);
  select count(*)::int into v_sent_today
    from public.vendor_leads l
   where l.vendor_profile_id = v_match.vendor_profile_id
     and l.created_at >= date_trunc('day', timezone('utc', now()));
  if v_sent_today >= v_daily_cap then
    return jsonb_build_object(
      'ok', false,
      'reason', 'daily_cap',
      'sentToday', v_sent_today,
      'cap', v_daily_cap
    );
  end if;

  select vwl.identity_id into v_identity
    from public.vendor_whatsapp_links vwl
   where vwl.vendor_profile_id = v_match.vendor_profile_id
     and coalesce(vwl.alerts_paused, false) = false
   limit 1;

  v_summary := coalesce(
    nullif(btrim(v_r.need_payload->>'summary'), ''),
    nullif(btrim(v_r.need_payload->>'title'), ''),
    'New AskAlert request'
  );
  v_payload := public.request_sanitize_lead_payload(jsonb_build_object(
    'summary', v_summary,
    'categorySlug', v_r.category_slug,
    'areaSlug', v_r.area_slug,
    'budgetMinMinor', v_r.budget_min_minor,
    'budgetMaxMinor', v_r.budget_max_minor,
    'currency', coalesce(v_r.currency, 'NGN'),
    'deadline', v_m.expires_at,
    'requestId', v_r.id,
    'matchRank', v_match.rank,
    'wave', v_match.wave,
    'instantQuoteEligible', v_match.instant_quote_eligible,
    'instantQuoteAmountMinor', v_match.instant_quote_amount_minor,
    'photos', coalesce(v_r.need_payload->'attachments', '[]'::jsonb),
    'transcript', v_r.need_payload->>'transcript'
  ));

  v_ref := 'lead:' || v_match.request_id::text || ':' || v_match.vendor_profile_id::text;
  v_lead := public.create_vendor_lead(
    v_match.vendor_profile_id,
    case when v_wa_live then v_identity else null end,
    v_ref,
    v_payload,
    v_match.mission_id,
    v_match.request_id,
    coalesce(v_m.expires_at, timezone('utc', now()) + interval '24 hours')
  );
  v_lead_id := (v_lead->>'lead_id')::uuid;

  update public.vendor_leads
     set status = 'sent',
         updated_at = timezone('utc', now())
   where id = v_lead_id
     and status = 'pending_send';

  update public.request_matches
     set status = 'contacted', updated_at = timezone('utc', now())
   where id = v_match.id;

  update public.mission_candidates
     set status = 'contacted', contacted_at = timezone('utc', now())
   where mission_id = v_match.mission_id
     and vendor_profile_id = v_match.vendor_profile_id
     and status = 'selected';

  -- In-app lead delivery is NOT metered.
  insert into public.notifications (user_id, event_type, title, body, url, data)
  values (
    v_match.vendor_user_id::text,
    'vendor_lead',
    'New lead',
    left(v_summary, 120),
    '/vendor/leads/',
    jsonb_build_object(
      'request_id', v_match.request_id,
      'lead_id', v_lead_id,
      'channel', 'in_app'
    )
  );

  insert into public.lead_delivery_attempts (
    lead_id, request_id, vendor_profile_id, channel, status, reason, details
  ) values (
    v_lead_id, v_match.request_id, v_match.vendor_profile_id,
    'in_app', 'sent', 'notification',
    jsonb_build_object('wave', v_match.wave, 'rank', v_match.rank)
  );

  if v_wa_live and v_identity is not null and v_match.vendor_user_id is not null then
    v_ent := public.consume_entitlement(
      v_match.vendor_user_id::uuid,
      'vendor',
      'whatsapp_lead_alert',
      jsonb_build_object(
        'kind', 'lead_alert',
        'request_id', v_match.request_id::text,
        'lead_id', v_lead_id::text
      ),
      'wa_lead_alert:' || v_lead_id::text
    );
    v_wa_allowed := coalesce(v_ent->>'outcome', '') in ('allow', 'warn');
  end if;

  if v_wa_live and v_identity is not null and v_wa_allowed then
    insert into public.lead_delivery_attempts (
      lead_id, request_id, vendor_profile_id, channel, status, reason, details
    ) values (
      v_lead_id, v_match.request_id, v_match.vendor_profile_id,
      'whatsapp', 'attempted', 'queued_for_outbox',
      jsonb_build_object('identityId', v_identity, 'entitlement', v_ent)
    );
  elsif v_wa_live and v_identity is not null and not v_wa_allowed then
    insert into public.lead_delivery_attempts (
      lead_id, request_id, vendor_profile_id, channel, status, reason, details
    ) values (
      v_lead_id, v_match.request_id, v_match.vendor_profile_id,
      'whatsapp', 'skipped', 'entitlement_blocked',
      jsonb_build_object('entitlement', v_ent)
    );
  elsif not v_wa_live then
    insert into public.lead_delivery_attempts (
      lead_id, request_id, vendor_profile_id, channel, status, reason, details
    ) values (
      v_lead_id, v_match.request_id, v_match.vendor_profile_id,
      'whatsapp', 'skipped', 'leads_not_live',
      jsonb_build_object('message', 'In-app lead created; WhatsApp outreach gated')
    );
  end if;

  perform public.request_record_event(
    v_match.request_id, 'lead_sent', 'system', null,
    jsonb_build_object(
      'leadId', v_lead_id,
      'vendorProfileId', v_match.vendor_profile_id,
      'wave', v_match.wave,
      'channel', case
        when v_wa_live and v_identity is not null and v_wa_allowed then 'in_app+whatsapp'
        else 'in_app'
      end,
      'whatsappLive', v_wa_live
    )
  );

  return jsonb_build_object(
    'ok', true,
    'live', true,
    'whatsappLive', v_wa_live,
    'whatsappMetered', v_wa_allowed,
    'leadId', v_lead_id,
    'wave', v_match.wave,
    'whatsappIdentity', case when v_wa_live and v_wa_allowed then v_identity else null end
  );
end;
$$;

revoke all on function public.request_deliver_match_lead(uuid) from public, anon, authenticated;
grant execute on function public.request_deliver_match_lead(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Quotes: rate-limit only (instant_quote / quote_submit)
-- ---------------------------------------------------------------------------

create or replace function public.vendor_send_quote_internal(
  p_lead_id uuid,
  p_kind text,
  p_amount_minor integer,
  p_breakdown jsonb default '{}'::jsonb,
  p_message text default '',
  p_request_item_id uuid default null,
  p_valid_hours integer default 48,
  p_channel text default 'app',
  p_vendor_user_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := coalesce(p_vendor_user_id, auth.uid());
  v_lead public.vendor_leads;
  v_vp public.vendor_profiles;
  v_quote_id uuid;
  v_offer_id uuid;
  v_valid_until timestamptz;
  v_msg text := left(btrim(coalesce(p_message, '')), 2000);
  v_breakdown jsonb := coalesce(p_breakdown, '{}'::jsonb);
  v_hours integer := greatest(coalesce(p_valid_hours, 48), 1);
  v_channel text := lower(coalesce(p_channel, 'app'));
  v_action text;
begin
  if v_uid is null and p_channel <> 'system' then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if p_kind not in ('instant', 'rate_card', 'custom', 'inspection_offer') then
    raise exception 'bad_quote_kind' using errcode = '22023';
  end if;
  if p_amount_minor is null or p_amount_minor < 0 then
    raise exception 'bad_amount' using errcode = '22023';
  end if;
  if v_channel not in ('app', 'whatsapp', 'system') then
    raise exception 'bad_channel' using errcode = '22023';
  end if;

  select * into v_lead from public.vendor_leads where id = p_lead_id for update;
  if not found then
    raise exception 'lead_not_found' using errcode = 'P0002';
  end if;
  if v_lead.status not in ('sent', 'viewed', 'quoted') then
    raise exception 'lead_not_open' using errcode = '22023';
  end if;

  select * into v_vp from public.vendor_profiles where id = v_lead.vendor_profile_id;
  if not found then
    raise exception 'vendor_not_found' using errcode = 'P0002';
  end if;
  if p_channel <> 'system' and v_vp.user_id <> v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  if v_uid is not null then
    v_action := case when p_kind = 'instant' then 'instant_quote' else 'quote_submit' end;
    perform public.consume_entitlement_or_raise(
      v_uid,
      'vendor',
      v_action,
      jsonb_build_object('lead_id', p_lead_id::text, 'kind', p_kind),
      v_action || ':' || p_lead_id::text || ':' || coalesce(p_kind, 'custom') || ':' || extract(epoch from clock_timestamp())::text
    );
  end if;

  v_valid_until := timezone('utc', now()) + make_interval(hours => v_hours);

  insert into public.quotes (
    request_id, mission_id, request_item_id, lead_id,
    vendor_profile_id, vendor_user_id, kind,
    amount_minor, breakdown, message, valid_until,
    status, revision, created_by_channel
  )
  values (
    v_lead.request_id,
    v_lead.mission_id,
    p_request_item_id,
    v_lead.id,
    v_lead.vendor_profile_id,
    v_vp.user_id,
    p_kind,
    p_amount_minor,
    v_breakdown,
    v_msg,
    v_valid_until,
  case when p_kind = 'instant' and p_channel = 'system' then 'sent' else 'sent' end,
    1,
    v_channel
  )
  returning id into v_quote_id;

  insert into public.quote_revisions (
    quote_id, revision, amount_minor, breakdown, message, created_by_channel
  )
  values (v_quote_id, 1, p_amount_minor, v_breakdown, v_msg, v_channel);

  insert into public.offers (
    mission_id,
    vendor_profile_id,
    vendor_user_id,
    amount_minor,
    currency,
    message,
    status,
    rank_reason
  )
  values (
    v_lead.mission_id,
    v_lead.vendor_profile_id,
    v_vp.user_id,
    p_amount_minor,
    'NGN',
    v_msg,
    'pending',
    p_kind
  )
  returning id into v_offer_id;

  update public.quotes
     set offer_id = v_offer_id
   where id = v_quote_id;

  update public.vendor_leads
     set status = 'quoted',
         quoted_amount_minor = p_amount_minor,
         updated_at = timezone('utc', now())
   where id = v_lead.id;

  update public.mission_candidates
     set status = 'responded',
         responded_at = coalesce(responded_at, timezone('utc', now())),
         updated_at = timezone('utc', now())
   where mission_id = v_lead.mission_id
     and vendor_profile_id = v_lead.vendor_profile_id;

  update public.request_matches
     set status = 'responded', updated_at = timezone('utc', now())
   where request_id = v_lead.request_id
     and vendor_profile_id = v_lead.vendor_profile_id
     and status in ('contacted', 'nudged', 'selected');

  perform public.vendor_touch_outreach_metrics(v_lead.vendor_profile_id, 'quote_sent');
  perform public.request_record_event(
    v_lead.request_id, 'quote_received', v_channel, v_vp.user_id,
    jsonb_build_object(
      'quoteId', v_quote_id,
      'offerId', v_offer_id,
      'leadId', v_lead.id,
      'kind', p_kind,
      'amountMinor', p_amount_minor
    )
  );

  return jsonb_build_object(
    'quote_id', v_quote_id,
    'offer_id', v_offer_id,
    'status', 'sent',
    'valid_until', v_valid_until
  );
exception
  when unique_violation then
    raise exception 'quote_already_open' using errcode = '23505';
end;
$$;

revoke all on function public.vendor_send_quote_internal(uuid, text, integer, jsonb, text, uuid, integer, text, uuid) from public;
grant execute on function public.vendor_send_quote_internal(uuid, text, integer, jsonb, text, uuid, integer, text, uuid) to service_role;
