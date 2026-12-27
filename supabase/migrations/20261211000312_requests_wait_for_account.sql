-- A buyer has an account before a request reaches any vendor.
--   * A request from a WhatsApp number with no account is saved as 'waiting_for_account': no mission, no timers, no matching,
--     no vendor lead, no allowance used. This replaces the half-made "stub" for such numbers.
--   * Linking the number (either path) makes it a normal request in the same step, with the same code. One older than
--     48 hours is confirmed with the buyer first.
--   * A waiting request expires after 7 days (app_settings 'requests.waiting_expiry_days'), with one message.
--   * A mission that expires now expires its request too: requests.status stops being 'active'.
-- The two new enum values are used only inside function bodies here: a new value cannot be used in the transaction that adds it.
-- Down: supabase/rollbacks/20261211000312_requests_wait_for_account.down.sql

alter type public.request_status add value if not exists 'waiting_for_account';
alter type public.request_status add value if not exists 'expired';

alter table public.requests
  add column if not exists waiting_expires_at timestamptz,
  add column if not exists waiting_asked_at timestamptz,
  add column if not exists waiting_confirmed_at timestamptz;

insert into public.request_lifecycle_transitions (from_state, to_state) values ('DRAFT', 'EXPIRED') on conflict do nothing;
insert into public.app_settings (key, value) values ('requests.waiting_expiry_days', '{"days": 7}'::jsonb) on conflict (key) do nothing;
insert into public.whatsapp_templates (name, language_code, category, body, variable_names, buttons, example_values, audience, notification_event, plan_requirement, status)
values
  ('askalert_waiting_confirm', 'en', 'UTILITY',
   'Hi {{name}}, your AskAlert account is linked. Request {{request_ref}} has been saved for a while. Should we still send it to vendors? Reply YES or NO.',
   array['name', 'request_ref'], '[]'::jsonb, '{"name":"Ada","request_ref":"WA-99YVPZ"}'::jsonb, 'buyer', 'waiting_confirm', null, 'draft'),
  ('askalert_waiting_expired', 'en', 'UTILITY',
   'Hi {{name}}, request {{request_ref}} was not sent to vendors because no account was linked in time, so it has expired. Message us again if you still need it.',
   array['name', 'request_ref'], '[]'::jsonb, '{"name":"Ada","request_ref":"WA-99YVPZ"}'::jsonb, 'buyer', 'waiting_expired', null, 'draft')
on conflict (name, language_code) do nothing;

create or replace function public.request_waiting_deadline()
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select timezone('utc', now()) + make_interval(days => greatest(coalesce(
    (select (value->>'days')::integer from public.app_settings where key = 'requests.waiting_expiry_days'), 7), 1))
   where coalesce(auth.role(), '') in ('', 'service_role', 'authenticated');
$$;
revoke all on function public.request_waiting_deadline() from public, anon, authenticated;
grant execute on function public.request_waiting_deadline() to service_role;

-- One WhatsApp message about a waiting request. Outside the 24-hour window the send gate uses the named template, once approved.
create or replace function public.request_waiting_message(p_request_id uuid, p_key text, p_body text, p_template text, p_event text, p_buttons jsonb default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.requests;
  v_i public.whatsapp_identities;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role', 'authenticated') then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into v_r from public.requests where id = p_request_id;
  select * into v_i from public.whatsapp_identities where id = v_r.whatsapp_identity_id;
  if v_i.id is null or v_i.opted_out_at is not null or v_i.blocked then
    return false;
  end if;
  insert into public.whatsapp_outbox (identity_id, idempotency_key, payload, status)
  values (v_i.id, p_key,
    jsonb_strip_nulls(jsonb_build_object('channel', 'whatsapp', 'kind', case when p_buttons is null then 'text' else 'buttons' end,
      'body', p_body, 'buttons', p_buttons, 'templateName', p_template, 'notificationEvent', p_event,
      'templateValues', jsonb_build_object('name', coalesce(nullif(v_i.wa_profile_name, ''), 'there'), 'request_ref', v_r.request_ref))),
    'queued')
  on conflict (idempotency_key) do nothing;
  return found;
end;
$$;
revoke all on function public.request_waiting_message(uuid, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.request_waiting_message(uuid, text, text, text, text, jsonb) to service_role;

create or replace function public.request_activate_waiting(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.requests;
  v_mission_id uuid;
begin
  select * into v_r from public.requests where id = p_request_id for update;
  if not found or v_r.status::text <> 'waiting_for_account' or v_r.buyer_user_id is null then
    return jsonb_build_object('ok', false, 'reason', 'not_waiting');
  end if;
  if coalesce(auth.role(), '') not in ('', 'service_role') and auth.uid() is distinct from v_r.buyer_user_id then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if not exists (select 1 from public.request_items i where i.request_id = p_request_id) then
    if v_r.waiting_asked_at is null then
      perform public.request_waiting_message(p_request_id, 'waiting-detail:' || p_request_id::text,
        'Your account is linked. One detail is still needed for request ' || v_r.request_ref || ': which '
          || replace(v_r.category_slug, '-', ' ') || ' service do you need?', null, null);
      update public.requests set waiting_asked_at = timezone('utc', now()) where id = p_request_id;
    end if;
    return jsonb_build_object('ok', false, 'reason', 'incomplete');
  end if;
  if v_r.created_at < timezone('utc', now()) - interval '48 hours' and v_r.waiting_confirmed_at is null then
    if v_r.waiting_asked_at is null then
      perform public.request_waiting_message(p_request_id, 'waiting-confirm:' || p_request_id::text,
        'Your account is linked. Request ' || v_r.request_ref || ' was saved on '
          || to_char(v_r.created_at at time zone 'Africa/Lagos', 'FMDD Mon') || '. Should we still send it to vendors?',
        'askalert_waiting_confirm', 'waiting_confirm',
        jsonb_build_array(jsonb_build_object('id', 'wait:send:' || p_request_id::text, 'title', 'Yes, send it'),
                          jsonb_build_object('id', 'wait:cancel:' || p_request_id::text, 'title', 'No, cancel it')));
      update public.requests set waiting_asked_at = timezone('utc', now()) where id = p_request_id;
    end if;
    return jsonb_build_object('ok', false, 'reason', 'confirm_first');
  end if;

  begin
    perform set_config('askalert.request_idempotency', 'activate:' || p_request_id::text, true);
    perform public.request_check_entitlement('whatsapp', v_r.buyer_user_id, v_r.whatsapp_identity_id);
  exception when others then
    if sqlerrm like '%limit%' then
      return jsonb_build_object('ok', false, 'reason', 'plan_limit');
    end if;
    raise;
  end;

  update public.requests
     set status = 'active', lifecycle = 'SUBMITTED', waiting_expires_at = null, updated_at = timezone('utc', now())
   where id = p_request_id;
  insert into public.missions (request_id, status, expires_at)
  values (p_request_id, 'SEARCHING', timezone('utc', now()) + interval '48 hours')
  returning id into v_mission_id;
  update public.requests set lifecycle = 'MATCHING' where id = p_request_id;
  perform public.request_schedule_timers(p_request_id, v_mission_id);
  perform public.request_record_create_usage(v_r.buyer_user_id, p_request_id::text);
  return jsonb_build_object('ok', true, 'mission_id', v_mission_id);
end;
$$;
revoke all on function public.request_activate_waiting(uuid) from public, anon, authenticated;
grant execute on function public.request_activate_waiting(uuid) to service_role;

-- Whatever links the number gives its waiting requests a buyer; that is the moment they become real.
create or replace function public.requests_activate_on_link()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.buyer_user_id is null and new.buyer_user_id is not null and new.status::text = 'waiting_for_account' then
    begin
      perform public.request_activate_waiting(new.id);
    exception when others then
      -- Linking must not fail because of this. The sweep tries again each minute.
      raise warning 'activate_waiting_failed request=% code=%', new.id, sqlstate;
    end;
  end if;
  return null;
end;
$$;
revoke all on function public.requests_activate_on_link() from public, anon, authenticated;
create trigger requests_activate_on_link
  after update of buyer_user_id on public.requests
  for each row execute function public.requests_activate_on_link();

-- The buyer's answer to "should we still send it?".
create or replace function public.request_confirm_waiting(p_request_id uuid, p_identity_id uuid, p_send boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.requests;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into v_r from public.requests where id = p_request_id and whatsapp_identity_id = p_identity_id for update;
  if not found or v_r.status::text <> 'waiting_for_account' or v_r.buyer_user_id is null then
    return jsonb_build_object('ok', false, 'reason', 'not_waiting');
  end if;
  if not p_send then
    update public.requests set status = 'cancelled', waiting_expires_at = null where id = p_request_id;
    return jsonb_build_object('ok', true, 'sent', false, 'request_ref', v_r.request_ref);
  end if;
  update public.requests set waiting_confirmed_at = timezone('utc', now()) where id = p_request_id;
  return public.request_activate_waiting(p_request_id) || jsonb_build_object('sent', true, 'request_ref', v_r.request_ref);
end;
$$;
revoke all on function public.request_confirm_waiting(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.request_confirm_waiting(uuid, uuid, boolean) to service_role;

-- Every minute, from request_run_timers.
create or replace function public.request_run_waiting()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_expired integer := 0;
  v_alerted integer := 0;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  for r in select id from public.requests
            where status::text = 'waiting_for_account' and buyer_user_id is not null and waiting_asked_at is null
            limit 50
  loop
    perform public.request_activate_waiting(r.id);
  end loop;

  for r in select id, request_ref from public.requests
            where status::text = 'waiting_for_account' and waiting_expires_at <= timezone('utc', now())
            limit 100 for update skip locked
  loop
    update public.requests set status = 'expired', lifecycle = 'EXPIRED', updated_at = timezone('utc', now()) where id = r.id;
    perform public.request_record_event(r.id, 'expired', 'system', null, '{}'::jsonb);
    perform public.request_waiting_message(r.id, 'waiting-expired:' || r.id::text,
      'Request ' || r.request_ref || ' was not sent to vendors because no account was linked in time, so it has expired. Message us again if you still need it.',
      'askalert_waiting_expired', 'waiting_expired');
    v_expired := v_expired + 1;
  end loop;

  for r in select id, category_slug, area_slug from public.requests
            where status::text = 'waiting_for_account' and created_at < timezone('utc', now()) - interval '24 hours'
  loop
    insert into public.admin_notifications (type, severity, title, body, entity_type, entity_id, deep_link, dedupe_key, audience)
    values ('system', 'warn', 'Request waiting for an account',
      left('Request ' || r.id::text || ' (' || r.category_slug || ', ' || r.area_slug || ') has waited more than 24 hours for an account.', 180),
      'request', r.id::text, '/admin/requests/', 'request-waiting:' || r.id::text, 'all')
    on conflict (dedupe_key) do nothing;
    if found then v_alerted := v_alerted + 1; end if;
  end loop;

  -- Requests whose mission expired before this migration.
  update public.requests q set status = 'expired'
   where q.status::text = 'active'
     and exists (select 1 from public.missions m where m.request_id = q.id and m.status = 'EXPIRED');

  return jsonb_build_object('expired', v_expired, 'alerted', v_alerted);
end;
$$;
revoke all on function public.request_run_waiting() from public, anon, authenticated;
grant execute on function public.request_run_waiting() to service_role;

create or replace function public.missions_expire_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'EXPIRED' and old.status is distinct from new.status then
    update public.requests set status = 'expired' where id = new.request_id and status::text = 'active';
  elsif old.status = 'EXPIRED' and new.status <> 'EXPIRED' then
    update public.requests set status = 'active' where id = new.request_id and status::text = 'expired';
  end if;
  return null;
end;
$$;
revoke all on function public.missions_expire_request() from public, anon, authenticated;
create trigger missions_expire_request
  after update of status on public.missions
  for each row execute function public.missions_expire_request();

do $patch$
declare
  v_def text := pg_get_functiondef('public.request_run_timers(integer)'::regprocedure);
  v_line text := 'v_expired := public.expire_missions(p_batch_size);';
begin
  if strpos(v_def, v_line) = 0 then
    raise exception 'request_run_timers: expected line not found';
  end if;
  execute replace(v_def, v_line, v_line || E'\n  perform public.request_run_waiting();');
end;
$patch$;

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
    'deduped', p_deduped,
    'waiting', r.status::text = 'waiting_for_account'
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
    'items', v_items_sorted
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
  values (v_request_id, 'SEARCHING', timezone('utc', now()) + interval '48 hours')
  returning id into v_mission_id;

  update public.requests set lifecycle = 'MATCHING' where id = v_request_id;

  perform public.request_schedule_timers(v_request_id, v_mission_id);

  perform public.request_record_create_usage(v_effective_buyer, v_request_id::text);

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
    (case when v_effective_buyer is null then 'waiting_for_account' else 'needs_clarification' end)::public.request_status,
    v_buyer_key, 'DRAFT'
  )
  returning id into v_request_id;

  if v_effective_buyer is null then
    update public.requests set waiting_expires_at = public.request_waiting_deadline() where id = v_request_id;
  end if;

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
  where r.status::text not in ('draft', 'cancelled', 'closed', 'needs_clarification', 'waiting_for_account', 'expired')
  and not exists (
    select 1 from public.request_items ri where ri.request_id = r.id
  )
  order by r.created_at desc;
$function$
;

-- Which of these WhatsApp threads have a request waiting for an account: the label on the desk.
create or replace function public.admin_waiting_threads(p_thread_ids uuid[])
returns uuid[]
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return coalesce((
    select array_agg(t.id) from public.threads t
     where t.id = any(p_thread_ids)
       and exists (select 1 from public.requests r
                    where r.whatsapp_identity_id = t.whatsapp_identity_id and r.status::text = 'waiting_for_account')
  ), '{}'::uuid[]);
end;
$$;
revoke all on function public.admin_waiting_threads(uuid[]) from public, anon, authenticated;
grant execute on function public.admin_waiting_threads(uuid[]) to authenticated, service_role;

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

  -- A request with no account has no Autopilot to take over.
  if v_req.buyer_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'account_required',
      'message', 'This request has no account yet, so there is no Autopilot to take over.');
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

revoke all on function public.admin_autopilot_takeover(uuid) from public, anon;
grant execute on function public.admin_autopilot_takeover(uuid) to authenticated;

notify pgrst, 'reload schema';
