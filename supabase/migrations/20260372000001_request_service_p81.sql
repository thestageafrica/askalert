-- Prompt 81: one request service for every channel.
-- The app (buyer_create_request) and WhatsApp (process-jobs, through request_create) create requests
-- here, so both write the same rows and the same events.
-- Down steps: supabase/rollbacks/20260372000001_request_service_p81.down.sql
--
-- What this adds
--   1. A lifecycle enum and an allowed-transitions table. The database refuses any other move.
--   2. requests.lifecycle, requests.buyer_key and requests.dedupe_key. Existing rows get a lifecycle
--      from their mission and status. Mission changes keep it in step from then on.
--   3. request_items: one row per service, normalised from the payload.
--   4. request_events: the lifecycle kinds, a channel column, and an append-only rule.
--   5. request_idempotency: one request per (buyer, key).
--   6. request_create: the one server-side creation function. It validates against the published
--      catalog, replays by idempotency key, dedupes near-identical asks, applies abuse limits, then
--      writes the request, its items, its mission and its events.
--   7. buyer_create_request keeps its signature and delegates to request_create.
--
-- Completion (timers, edit/cancel, entitlements, attachments, claim buyer_key, admin lifecycle):
--   supabase/migrations/20260373000001_request_service_p81_complete.sql

-- ---------------------------------------------------------------------------
-- 1. Lifecycle: the enum, the allowed moves, and the mapping from mission status.
-- ---------------------------------------------------------------------------
create type public.request_lifecycle as enum (
  'DRAFT',
  'SUBMITTED',
  'MATCHING',
  'OUTREACH',
  'COLLECTING',
  'SHORTLISTED',
  'NEGOTIATING',
  'AWAITING_BUYER',
  'BOOKED',
  'IN_PROGRESS',
  'COMPLETED',
  'CLOSED',
  'EXPIRED',
  'CANCELLED',
  'NEEDS_ADMIN'
);

create table public.request_lifecycle_transitions (
  from_state public.request_lifecycle not null,
  to_state public.request_lifecycle not null,
  primary key (from_state, to_state),
  constraint request_lifecycle_transitions_distinct check (from_state <> to_state)
);

alter table public.request_lifecycle_transitions enable row level security;
revoke all on table public.request_lifecycle_transitions from public, anon, authenticated;
grant select on table public.request_lifecycle_transitions to service_role;

insert into public.request_lifecycle_transitions (from_state, to_state) values
  ('DRAFT', 'SUBMITTED'), ('DRAFT', 'CANCELLED'),
  ('SUBMITTED', 'MATCHING'), ('SUBMITTED', 'CANCELLED'), ('SUBMITTED', 'EXPIRED'), ('SUBMITTED', 'NEEDS_ADMIN'),
  ('MATCHING', 'OUTREACH'), ('MATCHING', 'COLLECTING'), ('MATCHING', 'CANCELLED'), ('MATCHING', 'EXPIRED'),
  ('MATCHING', 'NEEDS_ADMIN'),
  ('OUTREACH', 'MATCHING'), ('OUTREACH', 'COLLECTING'), ('OUTREACH', 'SHORTLISTED'), ('OUTREACH', 'AWAITING_BUYER'),
  ('OUTREACH', 'CANCELLED'), ('OUTREACH', 'EXPIRED'), ('OUTREACH', 'NEEDS_ADMIN'),
  ('COLLECTING', 'SHORTLISTED'), ('COLLECTING', 'AWAITING_BUYER'), ('COLLECTING', 'CANCELLED'),
  ('COLLECTING', 'EXPIRED'), ('COLLECTING', 'NEEDS_ADMIN'),
  ('SHORTLISTED', 'NEGOTIATING'), ('SHORTLISTED', 'AWAITING_BUYER'), ('SHORTLISTED', 'BOOKED'),
  ('SHORTLISTED', 'CANCELLED'), ('SHORTLISTED', 'EXPIRED'), ('SHORTLISTED', 'NEEDS_ADMIN'),
  ('NEGOTIATING', 'SHORTLISTED'), ('NEGOTIATING', 'AWAITING_BUYER'), ('NEGOTIATING', 'BOOKED'),
  ('NEGOTIATING', 'CANCELLED'), ('NEGOTIATING', 'EXPIRED'), ('NEGOTIATING', 'NEEDS_ADMIN'),
  ('AWAITING_BUYER', 'SHORTLISTED'), ('AWAITING_BUYER', 'NEGOTIATING'), ('AWAITING_BUYER', 'BOOKED'),
  ('AWAITING_BUYER', 'CANCELLED'), ('AWAITING_BUYER', 'EXPIRED'), ('AWAITING_BUYER', 'NEEDS_ADMIN'),
  ('BOOKED', 'IN_PROGRESS'), ('BOOKED', 'CANCELLED'), ('BOOKED', 'NEEDS_ADMIN'),
  ('IN_PROGRESS', 'COMPLETED'), ('IN_PROGRESS', 'CANCELLED'), ('IN_PROGRESS', 'NEEDS_ADMIN'),
  ('COMPLETED', 'CLOSED'), ('COMPLETED', 'NEEDS_ADMIN'),
  ('NEEDS_ADMIN', 'MATCHING'), ('NEEDS_ADMIN', 'OUTREACH'), ('NEEDS_ADMIN', 'COLLECTING'),
  ('NEEDS_ADMIN', 'SHORTLISTED'), ('NEEDS_ADMIN', 'AWAITING_BUYER'), ('NEEDS_ADMIN', 'BOOKED'),
  ('NEEDS_ADMIN', 'IN_PROGRESS'), ('NEEDS_ADMIN', 'CANCELLED'), ('NEEDS_ADMIN', 'CLOSED'),
  ('NEEDS_ADMIN', 'EXPIRED');

create or replace function public.request_lifecycle_from_mission(p_status public.mission_status)
returns public.request_lifecycle
language sql
immutable
as $$
  select case p_status
    when 'DRAFT' then 'SUBMITTED'::public.request_lifecycle
    when 'CLARIFYING' then 'SUBMITTED'::public.request_lifecycle
    when 'SEARCHING' then 'MATCHING'::public.request_lifecycle
    when 'OUTREACH' then 'OUTREACH'::public.request_lifecycle
    when 'COLLECTING' then 'COLLECTING'::public.request_lifecycle
    when 'RANKING' then 'SHORTLISTED'::public.request_lifecycle
    when 'AWAITING_USER' then 'AWAITING_BUYER'::public.request_lifecycle
    when 'BOOKED' then 'BOOKED'::public.request_lifecycle
    when 'EXPIRED' then 'EXPIRED'::public.request_lifecycle
    when 'CANCELLED' then 'CANCELLED'::public.request_lifecycle
  end
$$;

-- ---------------------------------------------------------------------------
-- 2. requests: lifecycle, buyer key (who asked, before and after a claim) and dedupe key.
-- ---------------------------------------------------------------------------
alter table public.requests
  add column if not exists lifecycle public.request_lifecycle,
  add column if not exists buyer_key text,
  add column if not exists dedupe_key text;

update public.requests r
   set lifecycle = case
     when r.status = 'cancelled' then 'CANCELLED'::public.request_lifecycle
     when r.status = 'closed' then 'CLOSED'::public.request_lifecycle
     else coalesce(
       public.request_lifecycle_from_mission(
         (select m.status from public.missions m where m.request_id = r.id)),
       'SUBMITTED'::public.request_lifecycle)
   end
 where r.lifecycle is null;

create index if not exists requests_buyer_key_dedupe_idx
  on public.requests (buyer_key, dedupe_key, created_at desc)
  where buyer_key is not null;

create index if not exists requests_lifecycle_idx on public.requests (lifecycle);

create or replace function public.requests_lifecycle_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target public.request_lifecycle;
begin
  if tg_op = 'INSERT' then
    if new.lifecycle is null then
      new.lifecycle := 'SUBMITTED';
    end if;
    return new;
  end if;

  if new.lifecycle is distinct from old.lifecycle then
    if not exists (
      select 1 from public.request_lifecycle_transitions t
       where t.from_state = old.lifecycle and t.to_state = new.lifecycle
    ) then
      raise exception 'invalid_transition: % to %', old.lifecycle, new.lifecycle using errcode = '22023';
    end if;
  elsif new.status is distinct from old.status and new.status in ('cancelled', 'closed') then
    -- A cancel or close moves the lifecycle too, when the rules allow that move from here.
    v_target := case when new.status = 'cancelled' then 'CANCELLED' else 'CLOSED' end;
    if exists (
      select 1 from public.request_lifecycle_transitions t
       where t.from_state = old.lifecycle and t.to_state = v_target
    ) then
      new.lifecycle := v_target;
    end if;
  end if;
  return new;
end;
$$;

create trigger requests_lifecycle_guard
before insert or update on public.requests
for each row execute function public.requests_lifecycle_guard();

-- ---------------------------------------------------------------------------
-- 3. request_items: one row per service asked for.
-- ---------------------------------------------------------------------------
create table public.request_items (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  service_slug text not null check (char_length(service_slug) between 1 and 80),
  quantity integer not null check (quantity between 1 and 1000),
  attributes jsonb not null default '{}'::jsonb check (jsonb_typeof(attributes) = 'object'),
  sort_order integer not null default 0,
  created_at timestamptz not null default timezone('utc', now()),
  constraint request_items_one_per_service unique (request_id, service_slug)
);

create index request_items_request_idx on public.request_items (request_id, sort_order);

alter table public.request_items enable row level security;
revoke all on table public.request_items from public, anon, authenticated;
grant select on table public.request_items to authenticated, service_role;

create or replace function public.request_is_owned_by_me(p_request_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.requests r
     where r.id = p_request_id and r.buyer_user_id = auth.uid()
  );
$$;

revoke all on function public.request_is_owned_by_me(uuid) from public, anon;
grant execute on function public.request_is_owned_by_me(uuid) to authenticated;

create policy request_items_read_own on public.request_items
  for select to authenticated
  using (public.request_is_owned_by_me(request_id));

-- ---------------------------------------------------------------------------
-- 4. request_events: the lifecycle kinds, a channel, and append-only.
--    The Prompt 74 admin kinds are kept, so the admin desk still reads its own history.
-- ---------------------------------------------------------------------------
alter table public.request_events drop constraint if exists request_events_kind_check;

alter table public.request_events add column if not exists channel text;

alter table public.request_events
  add constraint request_events_kind_check check (kind in (
    'nudge', 'widen', 'narrow', 'add_vendor', 'message_buyer', 'cancel', 'reassign_inspection', 'close_unmet',
    'created', 'edited', 'matched', 'lead_sent', 'quote_received', 'widened', 'narrowed',
    'accepted', 'booked', 'cancelled', 'expired', 'closed', 'admin_action', 'state_changed'
  )),
  add constraint request_events_channel_check check (
    channel is null or channel in ('app', 'web', 'whatsapp', 'admin', 'system')
  ),
  add constraint request_events_ids_only check (not (data ?| array['phone', 'email', 'contact', 'address']));

create or replace function public.request_events_no_change()
returns trigger
language plpgsql
as $$
begin
  raise exception 'request_events_append_only' using errcode = '42501';
end;
$$;

create trigger request_events_append_only
before update on public.request_events
for each row execute function public.request_events_no_change();

create or replace function public.request_record_event(
  p_request_id uuid,
  p_kind text,
  p_channel text,
  p_actor uuid,
  p_data jsonb default '{}'::jsonb
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.request_events (request_id, kind, actor, result, channel, data)
  values (p_request_id, p_kind, p_actor, 'done', p_channel, coalesce(p_data, '{}'::jsonb));
$$;

revoke all on function public.request_record_event(uuid, text, text, uuid, jsonb) from public, anon, authenticated;

create or replace function public.requests_lifecycle_record()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.lifecycle is distinct from old.lifecycle then
    perform public.request_record_event(
      new.id, 'state_changed', 'system', auth.uid(),
      jsonb_build_object('from', old.lifecycle, 'to', new.lifecycle)
    );
  end if;
  return new;
end;
$$;

create trigger requests_lifecycle_record
after update on public.requests
for each row execute function public.requests_lifecycle_record();

-- Mission changes keep the lifecycle in step. A move the rules do not allow is skipped, not forced.
create or replace function public.missions_follow_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target public.request_lifecycle := public.request_lifecycle_from_mission(new.status);
begin
  if v_target is null or new.status is not distinct from old.status then
    return new;
  end if;
  update public.requests r
     set lifecycle = v_target
   where r.id = new.request_id
     and r.lifecycle is distinct from v_target
     and exists (
       select 1 from public.request_lifecycle_transitions t
        where t.from_state = r.lifecycle and t.to_state = v_target
     );
  return new;
end;
$$;

create trigger missions_follow_lifecycle
after update of status on public.missions
for each row execute function public.missions_follow_lifecycle();

-- ---------------------------------------------------------------------------
-- 5. Idempotency: the same key from the same buyer gives back the same request.
-- ---------------------------------------------------------------------------
create table public.request_idempotency (
  buyer_key text not null,
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 500),
  request_id uuid not null references public.requests (id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  primary key (buyer_key, idempotency_key)
);

alter table public.request_idempotency enable row level security;
revoke all on table public.request_idempotency from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. request_create: the one creation path.
-- ---------------------------------------------------------------------------

-- A budget in kobo: a whole number, zero or more. Null means no budget.
create or replace function public.request_p81_minor(p jsonb)
returns integer
language plpgsql
immutable
as $$
declare
  v_number numeric;
begin
  if p is null or jsonb_typeof(p) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p) <> 'number' then
    raise exception 'budget_invalid' using errcode = '22023';
  end if;
  v_number := (p #>> '{}')::numeric;
  if v_number < 0 or v_number <> trunc(v_number) or v_number > 2147483647 then
    raise exception 'budget_invalid' using errcode = '22023';
  end if;
  return v_number::integer;
end;
$$;

create or replace function public.request_p81_result(p_request_id uuid, p_replayed boolean, p_deduped boolean)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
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
$$;

revoke all on function public.request_p81_result(uuid, boolean, boolean) from public, anon, authenticated;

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
  v_fingerprint text;
  v_existing_id uuid;
  v_recent integer;
  v_request_id uuid;
  v_mission_id uuid;
  v_ref text;
  v_structured jsonb;
  v_need jsonb;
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
  -- The catalog version is set here, from the published snapshot. A value sent by the caller is ignored.
  v_payload := p_payload - 'catalogVersion';

  -- Category, location and type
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

  -- Text limits and shapes
  if char_length(coalesce(v_payload->>'title', '')) > 160
     or char_length(coalesce(v_payload->>'venueText', '')) > 240
     or char_length(coalesce(v_payload->>'notes', '')) > 1000
     or char_length(coalesce(v_payload->>'summary', '')) > 2000 then
    raise exception 'text_too_long' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(v_payload->'answers', '{}'::jsonb)) <> 'object' then
    raise exception 'payload_invalid' using errcode = '22023';
  end if;

  -- The published catalog. Nothing published yet means no check (version 0), as before the first publish.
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

  -- Items: one per service, quantity 1 to 1000, no repeats.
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

  -- Dates: optional. When given they must be real dates, not in the past, and in order.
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

  -- Budget, in kobo
  v_budget_min := public.request_p81_minor(v_payload->'budgetMinMinor');
  v_budget_max := public.request_p81_minor(v_payload->'budgetMaxMinor');
  if v_budget_min is not null and v_budget_max is not null and v_budget_min > v_budget_max then
    raise exception 'budget_invalid' using errcode = '22023';
  end if;

  -- Replay: the same key gives back the request it made the first time.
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

  -- Dedupe: the same ask from the same buyer within ten minutes is the same request.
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

  -- Abuse limits: at most 10 asks an hour and 30 a day from one buyer. Placeholder numbers until ops confirm them.
  select count(*) into v_recent from public.requests r
   where r.buyer_key = v_buyer_key and r.created_at > now() - interval '1 hour';
  if v_recent >= 10 then
    raise exception 'too_many_requests' using errcode = '53400';
  end if;
  select count(*) into v_recent from public.requests r
   where r.buyer_key = v_buyer_key and r.created_at > now() - interval '24 hours';
  if v_recent >= 30 then
    raise exception 'too_many_requests' using errcode = '53400';
  end if;

  -- The stored payload: the typed fields, normalised, plus the legacy fields the app reads.
  v_structured := jsonb_strip_nulls(v_payload || jsonb_build_object(
    'categorySlug', v_category,
    'locationSlug', v_location,
    'typeSlug', v_type,
    'items', v_items,
    'involvement', v_involvement,
    'startDate', v_start,
    'endDate', v_end,
    'budgetMinMinor', v_budget_min,
    'budgetMaxMinor', v_budget_max
  ));
  v_need := jsonb_strip_nulls(jsonb_build_object(
    'catalogVersion', v_version_number,
    'title', nullif(v_payload->>'title', ''),
    'categoryName', nullif(v_payload->>'categoryName', ''),
    'involvement', v_involvement,
    'answers', coalesce(v_payload->'answers', '{}'::jsonb),
    'summary', nullif(v_payload->>'summary', ''),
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

  perform public.request_record_event(
    v_request_id, 'created', p_channel, p_buyer_user_id,
    jsonb_build_object('catalogVersion', v_version_number, 'items', v_item_count, 'source', v_source)
  );

  -- Opening the search moves SUBMITTED to MATCHING (recorded as a state change).
  update public.requests set lifecycle = 'MATCHING' where id = v_request_id;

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
-- 7. buyer_create_request keeps its signature. The app's fields become one typed payload.
-- ---------------------------------------------------------------------------
create or replace function public.buyer_create_request(
  p_category_slug text,
  p_area_slug text,
  p_need_payload jsonb default '{}'::jsonb,
  p_budget_min_minor integer default null,
  p_budget_max_minor integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_need jsonb := coalesce(p_need_payload, '{}'::jsonb);
  v_structured jsonb;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if jsonb_typeof(v_need) <> 'object' then
    raise exception 'payload_invalid' using errcode = '22023';
  end if;
  v_structured := case when jsonb_typeof(v_need->'structured') = 'object' then v_need->'structured' else '{}'::jsonb end;

  return public.request_create(
    'app',
    v_uid,
    null,
    null,
    v_structured || jsonb_strip_nulls(jsonb_build_object(
      'categorySlug', p_category_slug,
      'locationSlug', p_area_slug,
      'budgetMinMinor', coalesce(to_jsonb(p_budget_min_minor), v_structured->'budgetMinMinor'),
      'budgetMaxMinor', coalesce(to_jsonb(p_budget_max_minor), v_structured->'budgetMaxMinor'),
      'title', v_need->'title',
      'categoryName', v_need->'categoryName',
      'involvement', v_need->'involvement',
      'answers', v_need->'answers',
      'summary', v_need->'summary'
    )),
    null
  );
end;
$$;

revoke all on function public.buyer_create_request(text, text, jsonb, integer, integer) from public, anon;
grant execute on function public.buyer_create_request(text, text, jsonb, integer, integer) to authenticated;
