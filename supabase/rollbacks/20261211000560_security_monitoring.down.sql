-- Undo 560: the security log, detectors and blocks. Turn off the Supabase hook "Before user created" first. The log is lost.

CREATE OR REPLACE FUNCTION public.request_second_step()
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'authenticated' then
    return;
  end if;
  -- The admin app must learn that a person is staff before it can ask them for the second step.
  if coalesce(current_setting('request.path', true), '') in ('/rpc/admin_list_my_roles', '/rpc/admin_accept_invitation', '/rpc/my_account_state', '/rpc/my_appeal_send') then
    return;
  end if;
  if not public.second_step_ok() then
    raise sqlstate 'PT403' using message = 'second_step_required';
  end if;
end;
$function$;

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
  v_waiting boolean := false;
  v_update uuid;
  v_target public.requests;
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
  v_payload := p_payload - 'catalogVersion' - 'waitingRequestId';

  -- A WhatsApp number with no account may describe a need. Nothing is matched or counted until it has one.
  v_waiting := p_channel = 'whatsapp' and v_effective_buyer is null;
  if p_whatsapp_identity_id is not null and coalesce(p_payload->>'waitingRequestId', '') ~ '^[0-9a-f-]{36}$' then
    select * into v_target from public.requests
     where id = (p_payload->>'waitingRequestId')::uuid and whatsapp_identity_id = p_whatsapp_identity_id
       and status::text = 'waiting_for_account'
     for update;
    if found then v_update := v_target.id; end if;
  end if;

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
  -- Autopilot runs belong to an account.
  if v_involvement = 'autopilot' and v_effective_buyer is null then
    v_involvement := 'match';
    v_payload := jsonb_set(v_payload, '{involvement}', '"match"');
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
    'items', v_items_sorted,
    'for', coalesce(nullif(v_payload->>'askVendor', ''), v_payload->>'forVendor', '')
  )::text);

  select r.id into v_existing_id
    from public.requests r
   where r.buyer_key = v_buyer_key
     and r.id is distinct from v_update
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

  -- The buyer changed a request that is still waiting: the same row and the same code.
  if v_update is not null then
    update public.requests
       set category_slug = v_category, area_slug = v_location, need_payload = v_need,
           budget_min_minor = v_budget_min, budget_max_minor = v_budget_max,
           catalog_version_id = v_version_id, dedupe_key = v_fingerprint, updated_at = timezone('utc', now())
     where id = v_update;
    delete from public.request_items where request_id = v_update;
    perform public.create_request_items(v_update, v_items);
    if array_length(v_media_ids, 1) is not null then
      perform public.request_link_attachments(v_update, v_media_ids, 4);
    end if;
    if p_idempotency_key is not null then
      insert into public.request_idempotency (buyer_key, idempotency_key, request_id)
      values (v_buyer_key, p_idempotency_key, v_update)
      on conflict do nothing;
    end if;
    perform public.request_activate_waiting(v_update);
    return public.request_p81_result(v_update, false, false);
  end if;

  v_ref := case when p_channel = 'whatsapp' then 'WA-' else 'ASK-' end
    || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.requests (
    buyer_user_id, whatsapp_buyer_id, whatsapp_identity_id, request_source, request_ref,
    category_slug, area_slug, need_payload, budget_min_minor, budget_max_minor, currency,
    status, catalog_version_id, buyer_key, dedupe_key, lifecycle, waiting_expires_at
  )
  values (
    v_effective_buyer, p_whatsapp_buyer_id, p_whatsapp_identity_id, v_source, v_ref,
    v_category, v_location, v_need, v_budget_min, v_budget_max, 'NGN',
    (case when v_waiting then 'waiting_for_account' else 'active' end)::public.request_status,
    v_version_id, v_buyer_key, v_fingerprint,
    (case when v_waiting then 'DRAFT' else 'SUBMITTED' end)::public.request_lifecycle,
    case when v_waiting then public.request_waiting_deadline() end
  )
  returning id into v_request_id;

  -- Shared item-insertion function (same as request_create_stub uses)
  perform public.create_request_items(v_request_id, v_items);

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

  if v_waiting then
    -- No mission, timers, matching, lead or allowance. The "request received" notice has nobody to go to yet.
    update public.buyer_update_deliveries set status = 'skipped', reason = 'waiting_for_account'
     where request_id = v_request_id and status = 'queued';
    if p_idempotency_key is not null then
      insert into public.request_idempotency (buyer_key, idempotency_key, request_id)
      values (v_buyer_key, p_idempotency_key, v_request_id)
      on conflict do nothing;
    end if;
    return public.request_p81_result(v_request_id, false, false);
  end if;

  insert into public.missions (request_id, status, expires_at)
  values (v_request_id, 'SEARCHING', timezone('utc', now()) + make_interval(hours => public.usage_setting('request_search_hours', 48)))
  returning id into v_mission_id;

  update public.requests set lifecycle = 'MATCHING' where id = v_request_id;

  perform public.request_set_ask_vendor(v_request_id, v_payload->>'askVendor');
  if coalesce(v_payload->>'askVendor', '') = '' then
    perform public.request_set_direct_vendor(v_request_id, v_payload->>'forVendor');
  end if;
  perform public.request_schedule_timers(v_request_id, v_mission_id);

  perform public.request_record_create_usage(v_effective_buyer, v_request_id::text);

  if p_idempotency_key is not null then
    insert into public.request_idempotency (buyer_key, idempotency_key, request_id)
    values (v_buyer_key, p_idempotency_key, v_request_id)
    on conflict do nothing;
  end if;

  return public.request_p81_result(v_request_id, false, false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.account_whatsapp_check(p_identity uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_user uuid; s public.account_states;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'service_role_only' using errcode = '42501'; end if;
  if not public.feature_on('account_enforcement') then return null; end if;
  select coalesce(wi.user_id, (select vp.user_id from public.vendor_whatsapp_links l join public.vendor_profiles vp on vp.id = l.vendor_profile_id where l.identity_id = wi.id and vp.user_id is not null limit 1))
    into v_user from public.whatsapp_identities wi where wi.id = p_identity;
  select * into s from public.account_states where user_id = v_user and (until is null or until > now());
  if s.user_id is null then return null; end if;
  insert into public.account_whatsapp_notices (identity_id, case_id) values (p_identity, s.case_id) on conflict do nothing;
  if not found then return jsonb_build_object('state', s.state); end if;
  return jsonb_build_object('state', s.state, 'notice', case when s.state = 'banned' then 'Your AskAlert account is closed, so we cannot help here. To ask us to look again, sign in to AskAlert in the app.'
    else 'Your AskAlert account is suspended' || case when s.until is null then '' else ' until ' || to_char(s.until at time zone 'Africa/Lagos', 'FMDD FMMonth YYYY') end
      || ', so this message was not passed on. To ask us to look again, sign in to AskAlert in the app.' end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.ops_alert(p_queue text, p_code text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.ops_alert_note(p_queue, p_code);
exception when others then
  raise warning 'ops_alert failed %', sqlstate;
end;
$function$;

do $$
declare t text;
begin
  foreach t in array array['phone_verification_codes', 'login_codes', 'requests', 'user_roles', 'staff_permissions', 'trust_flags', 'audit_log'] loop execute format('drop trigger security_watch on public.%I', t); end loop;
  begin perform cron.unschedule('askalert-security-cleanup'); exception when others then null; end;
end;
$$;
drop function public.security_event_json(public.security_events);
do $$
declare f text;
begin
  foreach f in array array['security_admin_refused()', 'admin_security_bell()', 'admin_security_seen()', 'admin_security_events(text, text, text, integer)', 'admin_security_decide(bigint[], text, text)', 'admin_security_setup()',
    'admin_security_rule(text, integer, integer, text, text)', 'admin_security_block(text, text, integer, text, bigint)', 'admin_security_unblock(uuid, text)', 'admin_security_stop_auto(text)', 'admin_security_allow(text, text, text, bigint)',
    'admin_security_disallow(uuid)', 'admin_set_security_access(uuid, boolean, text)', 'hook_before_user_created(jsonb)', 'security_cleanup()', 'security_reason(text)', 'security_audit(text, text, uuid, jsonb)', 'security_staff(boolean)', 'security_watch()', 'security_note(text, text, text, text, uuid, jsonb)',
    'security_mark(text, text, text, uuid, text, text, jsonb)', 'security_raise(text, text, uuid, text, text, jsonb, text)', 'security_block_auto(text, uuid, text, text)', 'security_staff_stopped()', 'security_blocked(text, text, uuid, text)', 'security_is_blocked(text, text, uuid, text, boolean)',
    'security_only_super(uuid)', 'security_is_staff(uuid)', 'security_ip()', 'security_ip_key(text)'] loop execute format('drop function public.%s', f); end loop;
end;
$$;
drop table public.security_seen_by, public.security_allowlist, public.security_blocklist, public.security_events, public.security_marks, public.security_rules;
delete from public.staff_permissions where permission = 'security';
alter table public.staff_permissions drop constraint staff_permissions_permission_check;
alter table public.staff_permissions add constraint staff_permissions_permission_check check (permission in ('view_export_interest'));
delete from public.feature_switches where key in ('security_monitor_enabled', 'security_auto_block_enabled');

notify pgrst, 'reload schema';
