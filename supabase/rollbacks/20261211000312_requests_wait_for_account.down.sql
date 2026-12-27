-- Rollback for 20261211000312. Waiting requests become cancelled and expired ones closed: the old code knows neither status.
-- The two enum values stay, unused: Postgres cannot remove an enum value.

drop trigger if exists requests_activate_on_link on public.requests;
drop trigger if exists missions_expire_request on public.missions;

do $patch$
declare
  v_def text := pg_get_functiondef('public.request_run_timers(integer)'::regprocedure);
begin
  execute replace(v_def, E'\n  perform public.request_run_waiting();', '');
end;
$patch$;

update public.requests set status = 'cancelled' where status::text = 'waiting_for_account';
update public.requests set status = 'closed' where status::text = 'expired';

CREATE OR REPLACE FUNCTION public.request_p81_result(p_request_id uuid, p_replayed boolean, p_deduped boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'request_id', r.id,
    'request_ref', r.request_ref,
    'mission_id', m.id,
    'lifecycle', r.lifecycle,
    'replayed', p_replayed,
    'deduped', p_deduped
  )
  from public.requests r
  left join public.missions m on m.request_id = r.id
  where r.id = p_request_id;
$function$
;

CREATE OR REPLACE FUNCTION public.request_create(p_channel text, p_buyer_user_id uuid, p_whatsapp_buyer_id uuid, p_whatsapp_identity_id uuid, p_payload jsonb, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.request_create_stub(p_channel text, p_buyer_user_id uuid, p_whatsapp_buyer_id uuid, p_whatsapp_identity_id uuid, p_category_slug text, p_area_slug text, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.request_items_check()
 RETURNS TABLE(request_id uuid, request_ref text, status text, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- Cast to text before comparison so the new enum value is not resolved at
  -- function-creation time within this transaction.
  select r.id, r.request_ref, r.status::text, r.created_at
  from public.requests r
  where r.status::text not in ('draft', 'cancelled', 'closed', 'needs_clarification')
  and not exists (
    select 1 from public.request_items ri where ri.request_id = r.id
  )
  order by r.created_at desc;
$function$
;

drop function if exists public.admin_waiting_threads(uuid[]);
drop function if exists public.requests_activate_on_link();
drop function if exists public.missions_expire_request();
drop function if exists public.request_run_waiting();
drop function if exists public.request_confirm_waiting(uuid, uuid, boolean);
drop function if exists public.request_activate_waiting(uuid);
drop function if exists public.request_waiting_message(uuid, text, text, text, text, jsonb);
drop function if exists public.request_waiting_deadline();
delete from public.app_settings where key = 'requests.waiting_expiry_days';
delete from public.whatsapp_templates where name in ('askalert_waiting_confirm', 'askalert_waiting_expired') and status = 'draft';
delete from public.request_lifecycle_transitions t where t.from_state = 'DRAFT' and t.to_state = 'EXPIRED';
alter table public.requests
  drop column if exists waiting_expires_at,
  drop column if exists waiting_asked_at,
  drop column if exists waiting_confirmed_at;

CREATE OR REPLACE FUNCTION public.admin_autopilot_takeover(p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_run public.autopilot_runs%rowtype;
  v_conv uuid;
  v_req public.requests%rowtype;
  v_team_line text := 'A team member from AskAlert joined this chat';
begin
  -- takeover_role_check
  if public.is_admin() and not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'read_only' using errcode = '42501';
  end if;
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

  -- autopilot_holds_thread
  update public.threads
     set human_controlled = true, human_controlled_at = timezone('utc', now()), human_controlled_by = auth.uid(),
         desk_status = 'human_active', updated_at = timezone('utc', now())
   where id in (select public.chat_hold_threads(c.id) from public.conversations c
                 where c.request_id = p_request_id and c.kind = 'buyer_concierge');

  -- Notify buyer via fanout when available.
  begin
    perform public.buyer_fanout_milestone(
      p_request_id,
      'admin_joined',
      jsonb_build_object('message', 'AskAlert team joined your chats and paused Autopilot.'),
      false
    );
  exception when others then
    perform public.ops_alert('admin_autopilot_takeover', sqlstate);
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
$function$
;
