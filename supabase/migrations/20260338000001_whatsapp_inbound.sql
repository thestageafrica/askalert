-- Prompt 51: WhatsApp inbound processing (identities, state, outbox, status, queue claim)

-- ---------------------------------------------------------------------------
-- whatsapp_identities
-- ---------------------------------------------------------------------------
create table if not exists public.whatsapp_identities (
  id uuid primary key default gen_random_uuid(),
  phone_e164 text not null,
  phone_hash text not null,
  wa_profile_name text,
  user_id uuid references public.profiles (id) on delete set null,
  opted_in_at timestamptz,
  opted_out_at timestamptz,
  last_inbound_at timestamptz,
  blocked boolean not null default false,
  unreachable boolean not null default false,
  pilot_capture_override boolean not null default false,
  link_out_sent_at timestamptz,
  consent_version text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint whatsapp_identities_phone_e164_format check (
    phone_e164 ~ '^\+[1-9][0-9]{7,14}$'
  ),
  constraint whatsapp_identities_phone_e164_unique unique (phone_e164)
);

create unique index if not exists whatsapp_identities_phone_hash_uidx
  on public.whatsapp_identities (phone_hash);

create index if not exists whatsapp_identities_user_id_idx
  on public.whatsapp_identities (user_id)
  where user_id is not null;

drop trigger if exists whatsapp_identities_set_updated_at on public.whatsapp_identities;
create trigger whatsapp_identities_set_updated_at
before update on public.whatsapp_identities
for each row execute function public.set_updated_at();

alter table public.whatsapp_identities enable row level security;

drop policy if exists whatsapp_identities_service_all on public.whatsapp_identities;
create policy whatsapp_identities_service_all on public.whatsapp_identities
  for all to service_role
  using (true)
  with check (true);

grant select, insert, update, delete on table public.whatsapp_identities to service_role;

-- ---------------------------------------------------------------------------
-- WhatsApp-only buyers (no auth.users row). Claimable when phone is verified.
-- ---------------------------------------------------------------------------
create table if not exists public.whatsapp_buyers (
  id uuid primary key default gen_random_uuid(),
  whatsapp_identity_id uuid not null references public.whatsapp_identities (id) on delete cascade,
  display_name text not null default '',
  claimed_user_id uuid references public.profiles (id) on delete set null,
  claimed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint whatsapp_buyers_identity_unique unique (whatsapp_identity_id)
);

create index if not exists whatsapp_buyers_claimed_user_idx
  on public.whatsapp_buyers (claimed_user_id)
  where claimed_user_id is not null;

drop trigger if exists whatsapp_buyers_set_updated_at on public.whatsapp_buyers;
create trigger whatsapp_buyers_set_updated_at
before update on public.whatsapp_buyers
for each row execute function public.set_updated_at();

alter table public.whatsapp_buyers enable row level security;

drop policy if exists whatsapp_buyers_service_all on public.whatsapp_buyers;
create policy whatsapp_buyers_service_all on public.whatsapp_buyers
  for all to service_role
  using (true)
  with check (true);

grant select, insert, update, delete on table public.whatsapp_buyers to service_role;

-- Consent for WhatsApp-only identities (profiles.consents requires auth user)
create table if not exists public.whatsapp_identity_consents (
  id uuid primary key default gen_random_uuid(),
  identity_id uuid not null references public.whatsapp_identities (id) on delete cascade,
  type text not null check (type in ('whatsapp_optin', 'terms', 'privacy', 'marketing')),
  version text not null,
  granted boolean not null,
  granted_at timestamptz,
  source text not null default 'inbound_message',
  created_at timestamptz not null default timezone('utc', now()),
  constraint whatsapp_identity_consents_unique unique (identity_id, type, version)
);

alter table public.whatsapp_identity_consents enable row level security;

drop policy if exists whatsapp_identity_consents_service_all on public.whatsapp_identity_consents;
create policy whatsapp_identity_consents_service_all on public.whatsapp_identity_consents
  for all to service_role
  using (true)
  with check (true);

grant select, insert, update, delete on table public.whatsapp_identity_consents to service_role;

-- ---------------------------------------------------------------------------
-- Extend threads / messages for WhatsApp
-- ---------------------------------------------------------------------------
alter table public.threads
  add column if not exists channel text not null default 'app',
  add column if not exists whatsapp_identity_id uuid references public.whatsapp_identities (id) on delete set null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'threads_channel_check'
  ) then
    alter table public.threads
      add constraint threads_channel_check
      check (channel in ('app', 'whatsapp', 'web_link'));
  end if;
end
$$;

create index if not exists threads_whatsapp_identity_idx
  on public.threads (whatsapp_identity_id)
  where whatsapp_identity_id is not null;

create unique index if not exists threads_whatsapp_open_identity_uidx
  on public.threads (whatsapp_identity_id)
  where channel = 'whatsapp'
    and status = 'open'
    and whatsapp_identity_id is not null;

alter table public.messages
  add column if not exists direction text,
  add column if not exists channel_message_id text,
  add column if not exists kind text,
  add column if not exists meta_timestamp timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'messages_direction_check'
  ) then
    alter table public.messages
      add constraint messages_direction_check
      check (direction is null or direction in ('in', 'out'));
  end if;
end
$$;

create unique index if not exists messages_channel_message_id_uidx
  on public.messages (channel_message_id)
  where channel_message_id is not null;

-- ---------------------------------------------------------------------------
-- conversation_state (Prompt 46 / 51)
-- ---------------------------------------------------------------------------
create table if not exists public.conversation_state (
  thread_id uuid primary key references public.threads (id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  schema_version integer not null default 1,
  catalog_version text,
  draft jsonb,
  expires_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists conversation_state_set_updated_at on public.conversation_state;
create trigger conversation_state_set_updated_at
before update on public.conversation_state
for each row execute function public.set_updated_at();

alter table public.conversation_state enable row level security;

drop policy if exists conversation_state_service_all on public.conversation_state;
create policy conversation_state_service_all on public.conversation_state
  for all to service_role
  using (true)
  with check (true);

grant select, insert, update, delete on table public.conversation_state to service_role;

-- ---------------------------------------------------------------------------
-- whatsapp_outbox (Prompt names this separately from channel_outbox)
-- ---------------------------------------------------------------------------
create table if not exists public.whatsapp_outbox (
  id uuid primary key default gen_random_uuid(),
  identity_id uuid not null references public.whatsapp_identities (id) on delete cascade,
  thread_id uuid references public.threads (id) on delete set null,
  message_id uuid,
  idempotency_key text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued'
    check (status in ('queued', 'sending', 'sent', 'failed', 'skipped', 'shadow')),
  error_code text,
  provider_wamid text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint whatsapp_outbox_idempotency_unique unique (idempotency_key)
);

create index if not exists whatsapp_outbox_status_idx
  on public.whatsapp_outbox (status, created_at);

drop trigger if exists whatsapp_outbox_set_updated_at on public.whatsapp_outbox;
create trigger whatsapp_outbox_set_updated_at
before update on public.whatsapp_outbox
for each row execute function public.set_updated_at();

alter table public.whatsapp_outbox enable row level security;

drop policy if exists whatsapp_outbox_service_all on public.whatsapp_outbox;
create policy whatsapp_outbox_service_all on public.whatsapp_outbox
  for all to service_role
  using (true)
  with check (true);

grant select, insert, update, delete on table public.whatsapp_outbox to service_role;

-- ---------------------------------------------------------------------------
-- message_status_events
-- ---------------------------------------------------------------------------
create table if not exists public.message_status_events (
  id uuid primary key default gen_random_uuid(),
  wamid text not null,
  status text not null,
  event_timestamp timestamptz not null,
  error_code text,
  error_title text,
  raw jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  constraint message_status_events_idempotent unique (wamid, status, event_timestamp)
);

create index if not exists message_status_events_wamid_idx
  on public.message_status_events (wamid);

alter table public.message_status_events enable row level security;

drop policy if exists message_status_events_service_all on public.message_status_events;
create policy message_status_events_service_all on public.message_status_events
  for all to service_role
  using (true)
  with check (true);

grant select, insert, update, delete on table public.message_status_events to service_role;

-- ---------------------------------------------------------------------------
-- webhook_events: payload retention + processing metadata
-- ---------------------------------------------------------------------------
alter table public.webhook_events
  add column if not exists payload jsonb,
  add column if not exists kept jsonb,
  add column if not exists processed_at timestamptz,
  add column if not exists attempts integer not null default 0,
  add column if not exists last_error_code text;

-- ---------------------------------------------------------------------------
-- Rate limit counters (per identity, per minute bucket)
-- ---------------------------------------------------------------------------
create table if not exists public.whatsapp_inbound_rate (
  identity_id uuid not null references public.whatsapp_identities (id) on delete cascade,
  bucket_minute timestamptz not null,
  message_count integer not null default 0 check (message_count >= 0),
  notice_sent boolean not null default false,
  primary key (identity_id, bucket_minute)
);

alter table public.whatsapp_inbound_rate enable row level security;

drop policy if exists whatsapp_inbound_rate_service_all on public.whatsapp_inbound_rate;
create policy whatsapp_inbound_rate_service_all on public.whatsapp_inbound_rate
  for all to service_role
  using (true)
  with check (true);

grant select, insert, update, delete on table public.whatsapp_inbound_rate to service_role;

-- ---------------------------------------------------------------------------
-- Claim / ack helpers for process-jobs Edge Function
-- ---------------------------------------------------------------------------
create or replace function public.claim_askalert_jobs(
  p_batch_size integer default 10,
  p_vt_seconds integer default 60
)
returns table (
  msg_id bigint,
  read_ct integer,
  enqueued_at timestamptz,
  message jsonb
)
language plpgsql
security definer
set search_path = public, pgmq
as $$
begin
  return query
  select r.msg_id, r.read_ct, r.enqueued_at, r.message
  from pgmq.read('askalert_jobs', p_vt_seconds, p_batch_size) as r;
exception
  when undefined_function then
    return;
end;
$$;

revoke all on function public.claim_askalert_jobs(integer, integer) from public;
grant execute on function public.claim_askalert_jobs(integer, integer) to service_role;

create or replace function public.ack_askalert_job(p_msg_id bigint)
returns boolean
language plpgsql
security definer
set search_path = public, pgmq
as $$
begin
  return pgmq.delete('askalert_jobs', p_msg_id);
exception
  when undefined_function then
    return false;
end;
$$;

revoke all on function public.ack_askalert_job(bigint) from public;
grant execute on function public.ack_askalert_job(bigint) to service_role;

create or replace function public.dead_letter_askalert_job(
  p_msg_id bigint,
  p_payload jsonb,
  p_error_code text,
  p_attempts integer
)
returns uuid
language plpgsql
security definer
set search_path = public, pgmq
as $$
declare
  v_id uuid;
begin
  insert into public.job_dead_letters (queue_name, job_id, payload, error_code, attempts)
  values ('askalert_jobs', p_msg_id, p_payload, left(p_error_code, 120), p_attempts)
  returning id into v_id;

  begin
    perform pgmq.delete('askalert_jobs', p_msg_id);
  exception
    when undefined_function then
      null;
  end;

  return v_id;
end;
$$;

revoke all on function public.dead_letter_askalert_job(bigint, jsonb, text, integer) from public;
grant execute on function public.dead_letter_askalert_job(bigint, jsonb, text, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Serialise inbound processing per identity (advisory lock)
-- ---------------------------------------------------------------------------
-- Session-level advisory lock (xact locks end when the RPC returns).
create or replace function public.lock_whatsapp_identity(p_identity_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_lock(hashtext('wa:' || p_identity_id::text));
  return true;
end;
$$;

revoke all on function public.lock_whatsapp_identity(uuid) from public;
grant execute on function public.lock_whatsapp_identity(uuid) to service_role;

create or replace function public.unlock_whatsapp_identity(p_identity_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_unlock(hashtext('wa:' || p_identity_id::text));
  return true;
end;
$$;

revoke all on function public.unlock_whatsapp_identity(uuid) from public;
grant execute on function public.unlock_whatsapp_identity(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Claim WhatsApp identity: link when profile verifies matching phone
-- ---------------------------------------------------------------------------
create or replace function public.claim_whatsapp_identity_for_user(
  p_user_id uuid,
  p_phone_e164 text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_identity_id uuid;
begin
  if p_phone_e164 is null or p_phone_e164 !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'invalid_phone_e164';
  end if;

  update public.whatsapp_identities wi
  set
    user_id = p_user_id,
    updated_at = timezone('utc', now())
  where wi.phone_e164 = p_phone_e164
    and (wi.user_id is null or wi.user_id = p_user_id)
  returning wi.id into v_identity_id;

  if v_identity_id is null then
    return null;
  end if;

  update public.whatsapp_buyers
  set
    claimed_user_id = p_user_id,
    claimed_at = timezone('utc', now()),
    updated_at = timezone('utc', now())
  where whatsapp_identity_id = v_identity_id
    and (claimed_user_id is null or claimed_user_id = p_user_id);

  update public.profiles
  set
    phone_e164 = coalesce(phone_e164, p_phone_e164),
    phone_verified_at = coalesce(phone_verified_at, timezone('utc', now())),
    updated_at = timezone('utc', now())
  where id = p_user_id;

  insert into public.consents (user_id, type, version, granted, granted_at, source)
  select
    p_user_id,
    c.type,
    c.version,
    c.granted,
    c.granted_at,
    'whatsapp_claim'
  from public.whatsapp_identity_consents c
  where c.identity_id = v_identity_id
  on conflict (user_id, type, version) do nothing;

  return v_identity_id;
end;
$$;

revoke all on function public.claim_whatsapp_identity_for_user(uuid, text) from public;
grant execute on function public.claim_whatsapp_identity_for_user(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Retention: purge raw webhook payloads older than N days (keep ids)
-- ---------------------------------------------------------------------------
create or replace function public.purge_webhook_event_payloads(
  p_retention_days integer default 30
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  update public.webhook_events
  set
    payload = null,
    kept = null,
    updated_at = timezone('utc', now())
  where received_at < timezone('utc', now()) - make_interval(days => greatest(p_retention_days, 1))
    and (payload is not null or kept is not null);

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.purge_webhook_event_payloads(integer) from public;
grant execute on function public.purge_webhook_event_payloads(integer) to service_role;

-- Schedule nightly purge when pg_cron is available
do $$
begin
  perform cron.unschedule('purge-webhook-payloads');
exception
  when others then
    null;
end;
$$;

do $$
begin
  perform cron.schedule(
    'purge-webhook-payloads',
    '17 3 * * *',
    $cron$select public.purge_webhook_event_payloads(30)$cron$
  );
exception
  when others then
    raise notice 'purge-webhook-payloads cron skipped: %', sqlerrm;
end;
$$;

-- ---------------------------------------------------------------------------
-- process_askalert_job_batch: skip whatsapp (Edge Function owns those);
-- still handle mission + other webhook sources as before.
-- ---------------------------------------------------------------------------
create or replace function public.process_askalert_job_batch(
  p_batch_size integer default 10,
  p_max_attempts integer default 5
)
returns jsonb
language plpgsql
security definer
set search_path = public, pgmq
as $$
declare
  processed integer := 0;
  dead_lettered integer := 0;
  skipped_whatsapp integer := 0;
  r record;
  attempts integer;
  job_type text;
  job_source text;
  job_result jsonb;
begin
  begin
    for r in
      select * from pgmq.read('askalert_jobs', 30, p_batch_size)
    loop
      attempts := coalesce((r.message ->> 'attempts')::integer, 0) + 1;
      job_type := coalesce(r.message ->> 'type', '');
      job_source := coalesce(r.message ->> 'source', '');
      begin
        if job_type = 'webhook_event' and job_source = 'whatsapp' then
          -- Visibility timeout holds the row; process-jobs Edge Function claims it.
          skipped_whatsapp := skipped_whatsapp + 1;
        elsif job_type = 'webhook_event' then
          perform pgmq.delete('askalert_jobs', r.msg_id);
          processed := processed + 1;
        elsif job_type in ('mission_tick', 'mission_nudge', 'mission_expire') then
          job_result := public.process_mission_job(r.message);
          if coalesce(job_result ->> 'ok', 'true') = 'true' then
            perform pgmq.delete('askalert_jobs', r.msg_id);
            processed := processed + 1;
          else
            raise exception 'mission_job_failed';
          end if;
        else
          raise exception 'unknown_job_type';
        end if;
      exception
        when others then
          if attempts >= p_max_attempts then
            insert into public.job_dead_letters (queue_name, job_id, payload, error_code, attempts)
            values ('askalert_jobs', r.msg_id, r.message, left(sqlerrm, 120), attempts);
            perform pgmq.delete('askalert_jobs', r.msg_id);
            dead_lettered := dead_lettered + 1;
          end if;
      end;
    end loop;
  exception
    when undefined_function then
      return jsonb_build_object(
        'processed', 0,
        'dead_lettered', 0,
        'skipped_whatsapp', 0,
        'warning', 'pgmq_unavailable'
      );
  end;

  return jsonb_build_object(
    'processed', processed,
    'dead_lettered', dead_lettered,
    'skipped_whatsapp', skipped_whatsapp
  );
end;
$$;

revoke all on function public.process_askalert_job_batch(integer, integer) from public;
grant execute on function public.process_askalert_job_batch(integer, integer) to service_role;
