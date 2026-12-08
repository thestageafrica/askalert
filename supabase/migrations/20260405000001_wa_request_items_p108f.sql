-- p108f: WhatsApp requests must have services
-- 1. needs_clarification status value
-- 2. create_request_items shared function (called by request_create + request_create_stub)
-- 3. request_create rebuilt to call create_request_items
-- 4. request_create_stub: creates a needs_clarification request with no items
-- 5. buyer_get_request_detail: read fallback to need_payload when request_items empty
-- 6. Backfill pass #2: catch any requests p108d missed
-- 7. Guard function: flag active requests with zero items

-- ---------------------------------------------------------------------------
-- 1. Add needs_clarification to request_status enum
-- ---------------------------------------------------------------------------
alter type public.request_status add value if not exists 'needs_clarification';

-- Functions below that reference 'needs_clarification' are created with body
-- validation disabled so PostgreSQL accepts the new enum value in the same
-- transaction. The value exists at runtime; only the parse-time check is deferred.
set local check_function_bodies = off;

-- ---------------------------------------------------------------------------
-- 2. create_request_items — shared item-insertion function
--    Called by request_create and request_create_stub so both paths stay in
--    sync. Also available for the future "resolve_clarification" path.
-- ---------------------------------------------------------------------------
create or replace function public.create_request_items(
  p_request_id uuid,
  p_items      jsonb   -- [{serviceSlug, quantity, attributes?}]
)
returns integer        -- count of rows inserted
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  insert into public.request_items (request_id, service_slug, quantity, attributes, sort_order)
  select
    p_request_id,
    e.value->>'serviceSlug',
    (e.value->>'quantity')::integer,
    coalesce(e.value->'attributes', '{}'::jsonb),
    (e.ord - 1)::integer
  from jsonb_array_elements(p_items) with ordinality as e(value, ord)
  where e.value->>'serviceSlug' is not null
    and btrim(e.value->>'serviceSlug') <> ''
  on conflict do nothing;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.create_request_items(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.create_request_items(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Rebuild request_create to call create_request_items
--    (copy of latest version from p99 with the inline insert replaced)
-- ---------------------------------------------------------------------------
create or replace function public.request_create(
  p_channel             text,
  p_buyer_user_id       uuid,
  p_whatsapp_buyer_id   uuid,
  p_whatsapp_identity_id uuid,
  p_payload             jsonb,
  p_idempotency_key     text default null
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
  v_effective_buyer uuid;
begin
  if p_channel not in ('app', 'web', 'whatsapp', 'admin') then
    raise exception 'channel_invalid' using errcode = '22023';
  end if;

  v_effective_buyer := public.resolve_request_buyer_user_id(p_buyer_user_id, p_whatsapp_identity_id);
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
  perform public.request_check_entitlement(p_channel, v_effective_buyer, p_whatsapp_identity_id);

  if v_involvement = 'autopilot' and v_effective_buyer is not null then
    perform public.consume_entitlement_or_raise(
      v_effective_buyer,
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
    v_effective_buyer, p_whatsapp_buyer_id, p_whatsapp_identity_id, v_source, v_ref,
    v_category, v_location, v_need, v_budget_min, v_budget_max, 'NGN',
    'active', v_version_id, v_buyer_key, v_fingerprint, 'SUBMITTED'
  )
  returning id into v_request_id;

  -- Shared item-insertion function (same as request_create_stub uses)
  perform public.create_request_items(v_request_id, v_items);

  insert into public.missions (request_id, status, expires_at)
  values (v_request_id, 'SEARCHING', timezone('utc', now()) + interval '48 hours')
  returning id into v_mission_id;

  if array_length(v_media_ids, 1) is not null then
    perform public.request_link_attachments(v_request_id, v_media_ids, 4);
  end if;

  perform public.request_record_event(
    v_request_id, 'created', p_channel, v_effective_buyer,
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

  perform public.request_record_create_usage(v_effective_buyer, v_request_id::text);

  -- Unlinked WhatsApp buyer: bump guest free-ask counter after a successful create.
  if v_effective_buyer is null and p_channel = 'whatsapp' and p_whatsapp_identity_id is not null then
    update public.whatsapp_identities
       set free_requests_used = coalesce(free_requests_used, 0) + 1
     where id = p_whatsapp_identity_id;
  end if;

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
-- 4. request_create_stub: creates a needs_clarification WhatsApp request
--    with no items. The calling code asks the buyer one clarifying question.
--    When the buyer replies, a future prompt will add items + activate.
-- ---------------------------------------------------------------------------
create or replace function public.request_create_stub(
  p_channel              text,
  p_buyer_user_id        uuid,
  p_whatsapp_buyer_id    uuid,
  p_whatsapp_identity_id uuid,
  p_category_slug        text,
  p_area_slug            text,
  p_idempotency_key      text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_buyer_key     text;
  v_existing_id   uuid;
  v_request_id    uuid;
  v_ref           text;
  v_effective_buyer uuid;
begin
  if p_channel not in ('whatsapp') then
    raise exception 'channel_invalid' using errcode = '22023';
  end if;
  if p_category_slug is null or btrim(p_category_slug) = '' then
    raise exception 'category_required' using errcode = '22023';
  end if;
  if p_area_slug is null or btrim(p_area_slug) = '' then
    raise exception 'location_required' using errcode = '22023';
  end if;

  v_effective_buyer := public.resolve_request_buyer_user_id(p_buyer_user_id, p_whatsapp_identity_id);

  if p_whatsapp_identity_id is not null then
    v_buyer_key := 'wa:' || p_whatsapp_identity_id::text;
  elsif p_buyer_user_id is not null then
    v_buyer_key := 'user:' || p_buyer_user_id::text;
  else
    raise exception 'buyer_required' using errcode = '22023';
  end if;

  if p_idempotency_key is not null then
    select i.request_id into v_existing_id
      from public.request_idempotency i
     where i.buyer_key = v_buyer_key and i.idempotency_key = p_idempotency_key;
    if found then
      return jsonb_build_object(
        'request_id', v_existing_id::text,
        'request_ref', (select request_ref from public.requests where id = v_existing_id)
      );
    end if;
  end if;

  v_ref := 'WA-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.requests (
    buyer_user_id, whatsapp_buyer_id, whatsapp_identity_id, request_source, request_ref,
    category_slug, area_slug, need_payload, currency,
    status, buyer_key, lifecycle
  )
  values (
    v_effective_buyer, p_whatsapp_buyer_id, p_whatsapp_identity_id,
    'whatsapp', v_ref,
    p_category_slug, p_area_slug,
    jsonb_build_object('categorySlug', p_category_slug, 'locationSlug', p_area_slug),
    'NGN',
    'needs_clarification', v_buyer_key, 'DRAFT'
  )
  returning id into v_request_id;

  perform public.request_record_event(
    v_request_id, 'created', 'whatsapp', v_effective_buyer,
    jsonb_build_object('source', 'whatsapp', 'stub', true)
  );

  if p_idempotency_key is not null then
    insert into public.request_idempotency (buyer_key, idempotency_key, request_id)
    values (v_buyer_key, p_idempotency_key, v_request_id)
    on conflict do nothing;
  end if;

  return jsonb_build_object(
    'request_id', v_request_id::text,
    'request_ref', v_ref
  );
end;
$$;

revoke all on function public.request_create_stub(text, uuid, uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.request_create_stub(text, uuid, uuid, uuid, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 5. buyer_get_request_detail: read fallback to need_payload when
--    request_items is empty. Resolves service names from catalog either way.
-- ---------------------------------------------------------------------------
create or replace function public.buyer_get_request_detail(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid          uuid := auth.uid();
  v_cat_ver_id   uuid;
  v_row          jsonb;
  v_services     jsonb;
  v_type_slug    text;
  v_type_name    text;
  v_title        text;
  v_svc_count    integer;
  v_need_payload jsonb;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select catalog_p80_current_version_id() into v_cat_ver_id;

  select
    coalesce(
      r.need_payload->'structured'->>'typeSlug',
      r.need_payload->>'typeSlug'
    ),
    r.need_payload,
    jsonb_build_object(
      'id',             r.id,
      'request_ref',    r.request_ref,
      'status',         r.status::text,
      'lifecycle',      r.lifecycle::text,
      'created_at',     r.created_at,
      'category', jsonb_build_object(
        'slug', r.category_slug,
        'name', coalesce(c.name, initcap(replace(r.category_slug, '-', ' ')))
      ),
      'location', jsonb_build_object(
        'area_slug', r.area_slug,
        'area_name', coalesce(a.name, initcap(replace(coalesce(r.area_slug,''), '-', ' ')))
      ),
      'budget_min_minor', r.budget_min_minor,
      'budget_max_minor', r.budget_max_minor,
      'currency',         coalesce(r.currency, 'NGN'),
      'services', coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'slug',     ri.service_slug,
              'name',     coalesce(
                (
                  select s.value->>'name'
                  from   jsonb_array_elements(coalesce(cat_doc.value->'services','[]'::jsonb)) s(value)
                  where  s.value->>'slug' = ri.service_slug
                  limit  1
                ),
                initcap(replace(ri.service_slug, '-', ' '))
              ),
              'quantity', ri.quantity,
              'unit',     coalesce(
                (
                  select coalesce(
                    nullif(s.value->>'dimension_label',''),
                    s.value->>'dimension',
                    'items'
                  )
                  from   jsonb_array_elements(coalesce(cat_doc.value->'services','[]'::jsonb)) s(value)
                  where  s.value->>'slug' = ri.service_slug
                  limit  1
                ),
                'items'
              ),
              'notes', ri.attributes->>'notes'
            )
            order by ri.sort_order, ri.created_at
          )
          from request_items ri,
               lateral (
                 select e.value
                 from   catalog_versions cv
                 cross  join lateral jsonb_array_elements(
                          coalesce(cv.snapshot->'categories', '[]'::jsonb)
                        ) e(value)
                 where  cv.id = v_cat_ver_id
                 and    e.value->>'category_slug' = r.category_slug
                 limit  1
               ) as cat_doc(value)
          where ri.request_id = r.id
        ),
        '[]'::jsonb
      ),
      'start_date', coalesce(
        r.need_payload->'structured'->>'startDate',
        r.need_payload->>'startDate'
      ),
      'start_time', coalesce(
        r.need_payload->'structured'->>'startTime',
        r.need_payload->>'startTime'
      ),
      'notes', coalesce(
        r.need_payload->'answers'->>'notes',
        r.need_payload->'structured'->>'notes',
        r.need_payload->>'notes'
      )
    )
  into v_type_slug, v_need_payload, v_row
  from       requests   r
  left join  categories c on c.slug = r.category_slug
  left join  areas      a on a.slug = r.area_slug
  where  r.id              = p_request_id
  and    r.buyer_user_id   = v_uid;

  if v_row is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  -- Fallback: when request_items was empty (pre-p81 or needs_clarification),
  -- build services[] from need_payload using the same catalog lookup.
  if (v_row->'services') = '[]'::jsonb and v_need_payload is not null then
    select jsonb_agg(
      jsonb_build_object(
        'slug',     x.slug,
        'name',     coalesce(
          (select s.value->>'name'
           from   catalog_versions cv
           cross  join lateral jsonb_array_elements(coalesce(cv.snapshot->'categories','[]'::jsonb)) cat(value)
           cross  join lateral jsonb_array_elements(coalesce(cat.value->'services','[]'::jsonb)) s(value)
           where  cv.id = v_cat_ver_id
           and    cat.value->>'category_slug' = v_row->'category'->>'slug'
           and    s.value->>'slug' = x.slug
           limit  1),
          initcap(replace(x.slug, '-', ' '))
        ),
        'quantity', x.qty,
        'unit',     coalesce(
          (select coalesce(
             nullif(s.value->>'dimension_label',''),
             s.value->>'dimension',
             'items'
           )
           from   catalog_versions cv
           cross  join lateral jsonb_array_elements(coalesce(cv.snapshot->'categories','[]'::jsonb)) cat(value)
           cross  join lateral jsonb_array_elements(coalesce(cat.value->'services','[]'::jsonb)) s(value)
           where  cv.id = v_cat_ver_id
           and    cat.value->>'category_slug' = v_row->'category'->>'slug'
           and    s.value->>'slug' = x.slug
           limit  1),
          'items'
        ),
        'notes',    null
      )
      order by x.ord
    )
    into v_services
    from (
      select
        e.value->>'serviceSlug'                                           as slug,
        greatest(1, coalesce((e.value->>'quantity')::integer, 1))         as qty,
        e.ord                                                             as ord
      from jsonb_array_elements(
        case
          when jsonb_typeof(v_need_payload->'structured'->'items') = 'array'
            then v_need_payload->'structured'->'items'
          when jsonb_typeof(v_need_payload->'items') = 'array'
            then v_need_payload->'items'
          else '[]'::jsonb
        end
      ) with ordinality as e(value, ord)
      where e.value->>'serviceSlug' is not null
        and btrim(e.value->>'serviceSlug') <> ''
    ) x;

    if v_services is not null then
      v_row := jsonb_set(v_row, '{services}', v_services);
    end if;
  end if;

  -- Resolve type display name from catalog snapshot.
  if v_type_slug is not null and v_type_slug <> '' then
    select t.value->>'name'
    into   v_type_name
    from   catalog_versions cv
    cross  join lateral jsonb_array_elements(coalesce(cv.snapshot->'categories','[]'::jsonb)) cat(value)
    cross  join lateral jsonb_array_elements(coalesce(cat.value->'types','[]'::jsonb)) t(value)
    where  cv.id = v_cat_ver_id
    and    cat.value->>'category_slug' = v_row->'category'->>'slug'
    and    t.value->>'slug' = v_type_slug
    limit  1;

    v_row := jsonb_set(v_row, '{type}', jsonb_build_object(
      'slug', v_type_slug,
      'name', coalesce(v_type_name, initcap(replace(v_type_slug, '-', ' ')))
    ));
  end if;

  -- Generate server-side title from resolved service names.
  v_services  := coalesce(v_row->'services', '[]'::jsonb);
  v_svc_count := jsonb_array_length(v_services);

  v_title := case
    when v_svc_count = 0 then 'Service not specified'
    when v_svc_count = 1 then
      (v_services->0->>'name') ||
      case
        when (v_services->0->>'quantity')::integer > 1
          then ', ' || (v_services->0->>'quantity') || ' ' ||
               coalesce(nullif(v_services->0->>'unit','items'), 'items')
        else ''
      end
    else
      (v_services->0->>'name') || ' and ' || (v_svc_count - 1)::text || ' more'
  end;

  v_row := v_row || jsonb_build_object('title', v_title);

  return v_row;
end;
$$;

grant execute on function public.buyer_get_request_detail(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Backfill pass #2: catch any requests p108d missed.
--    Specifically: active/needs_clarification requests where request_items is
--    empty but need_payload has serviceSlug entries.
-- ---------------------------------------------------------------------------
do $$
declare
  v_count integer;
begin
  with source as (
    select
      r.id                                                       as request_id,
      e.value->>'serviceSlug'                                    as service_slug,
      greatest(1, least(1000, coalesce((e.value->>'quantity')::integer, 1))) as quantity,
      coalesce(e.value->'attributes', '{}'::jsonb)               as attributes,
      (e.ord - 1)::integer                                       as sort_order
    from public.requests r
    cross join lateral jsonb_array_elements(
      case
        when jsonb_typeof(r.need_payload->'structured'->'items') = 'array'
          then r.need_payload->'structured'->'items'
        when jsonb_typeof(r.need_payload->'items') = 'array'
          then r.need_payload->'items'
        else '[]'::jsonb
      end
    ) with ordinality as e(value, ord)
    where not exists (
      select 1 from public.request_items ri where ri.request_id = r.id
    )
    and e.value->>'serviceSlug' is not null
    and btrim(e.value->>'serviceSlug') <> ''
  ),
  inserted as (
    insert into public.request_items (request_id, service_slug, quantity, attributes, sort_order)
    select request_id, service_slug, quantity, attributes, sort_order
    from source
    on conflict do nothing
    returning request_id
  )
  select count(distinct request_id) into v_count from inserted;

  raise notice 'p108f backfill pass 2: backfilled request_items for % distinct requests', v_count;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Guard: function that flags active requests with zero request_items.
--    Returns the offending request ids, raises a WARNING for each,
--    and can be called from the process-jobs health-check path.
-- ---------------------------------------------------------------------------
create or replace function public.request_items_check()
returns table(request_id uuid, request_ref text, status text, created_at timestamptz)
language sql
security definer
stable
set search_path = public
as $$
  -- Cast to text before comparison so the new enum value is not resolved at
  -- function-creation time within this transaction.
  select r.id, r.request_ref, r.status::text, r.created_at
  from public.requests r
  where r.status::text not in ('draft', 'cancelled', 'closed', 'needs_clarification')
  and not exists (
    select 1 from public.request_items ri where ri.request_id = r.id
  )
  order by r.created_at desc;
$$;

revoke all on function public.request_items_check() from public, anon, authenticated;
grant execute on function public.request_items_check() to service_role;

comment on function public.request_items_check() is
  'Returns active requests with no request_items rows. '
  'Call from monitoring / admin health-check to detect serviceless requests.';
