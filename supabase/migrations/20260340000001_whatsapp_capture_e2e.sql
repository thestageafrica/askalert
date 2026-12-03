-- Prompt 53: end-to-end WhatsApp capture (request_source, catalog_gaps, human take-over)

-- ---------------------------------------------------------------------------
-- requests: source + WhatsApp buyer link (buyer_user_id optional for WA-only)
-- ---------------------------------------------------------------------------
alter table public.requests
  alter column buyer_user_id drop not null;

alter table public.requests
  add column if not exists request_source text not null default 'web',
  add column if not exists whatsapp_buyer_id uuid references public.whatsapp_buyers (id) on delete set null,
  add column if not exists request_ref text,
  add column if not exists whatsapp_identity_id uuid references public.whatsapp_identities (id) on delete set null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'requests_request_source_check'
  ) then
    alter table public.requests
      add constraint requests_request_source_check
      check (request_source in ('web', 'whatsapp', 'agent'));
  end if;
end
$$;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'requests_buyer_or_whatsapp_check'
  ) then
    alter table public.requests
      add constraint requests_buyer_or_whatsapp_check
      check (
        buyer_user_id is not null
        or whatsapp_buyer_id is not null
      );
  end if;
end
$$;

create unique index if not exists requests_request_ref_uidx
  on public.requests (request_ref)
  where request_ref is not null;

create index if not exists requests_whatsapp_buyer_id_idx
  on public.requests (whatsapp_buyer_id)
  where whatsapp_buyer_id is not null;

create index if not exists requests_request_source_idx
  on public.requests (request_source);

-- ---------------------------------------------------------------------------
-- catalog_gaps (Prompt 45 / 53)
-- ---------------------------------------------------------------------------
create table if not exists public.catalog_gaps (
  id uuid primary key default gen_random_uuid(),
  term text not null,
  normalized_term text not null,
  suggestions jsonb not null default '[]'::jsonb,
  hit_count integer not null default 1 check (hit_count > 0),
  last_seen_at timestamptz not null default timezone('utc', now()),
  source text not null default 'whatsapp',
  identity_id uuid references public.whatsapp_identities (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint catalog_gaps_normalized_unique unique (normalized_term)
);

create index if not exists catalog_gaps_last_seen_idx
  on public.catalog_gaps (last_seen_at desc);

drop trigger if exists catalog_gaps_set_updated_at on public.catalog_gaps;
create trigger catalog_gaps_set_updated_at
before update on public.catalog_gaps
for each row execute function public.set_updated_at();

alter table public.catalog_gaps enable row level security;

drop policy if exists catalog_gaps_service_all on public.catalog_gaps;
create policy catalog_gaps_service_all on public.catalog_gaps
  for all to service_role
  using (true)
  with check (true);

drop policy if exists catalog_gaps_admin_select on public.catalog_gaps;
create policy catalog_gaps_admin_select on public.catalog_gaps
  for select to authenticated
  using (public.is_admin());

grant select, insert, update, delete on table public.catalog_gaps to service_role;
grant select on table public.catalog_gaps to authenticated;

-- ---------------------------------------------------------------------------
-- threads: human take-over
-- ---------------------------------------------------------------------------
alter table public.threads
  add column if not exists human_controlled boolean not null default false,
  add column if not exists human_controlled_at timestamptz,
  add column if not exists human_controlled_by uuid references public.profiles (id) on delete set null;

create index if not exists threads_human_controlled_idx
  on public.threads (human_controlled)
  where human_controlled = true;

-- ---------------------------------------------------------------------------
-- admin audit for WhatsApp handoff / manual replies
-- ---------------------------------------------------------------------------
create table if not exists public.whatsapp_admin_actions (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.threads (id) on delete cascade,
  admin_user_id uuid references public.profiles (id) on delete set null,
  action text not null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists whatsapp_admin_actions_thread_idx
  on public.whatsapp_admin_actions (thread_id, created_at desc);

alter table public.whatsapp_admin_actions enable row level security;

drop policy if exists whatsapp_admin_actions_service_all on public.whatsapp_admin_actions;
create policy whatsapp_admin_actions_service_all on public.whatsapp_admin_actions
  for all to service_role
  using (true)
  with check (true);

grant select, insert, update, delete on table public.whatsapp_admin_actions to service_role;

-- ---------------------------------------------------------------------------
-- Upsert catalog gap helper
-- ---------------------------------------------------------------------------
create or replace function public.upsert_catalog_gap(
  p_term text,
  p_suggestions jsonb default '[]'::jsonb,
  p_source text default 'whatsapp',
  p_identity_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_norm text;
  v_id uuid;
begin
  v_norm := lower(trim(regexp_replace(coalesce(p_term, ''), '\s+', ' ', 'g')));
  if v_norm = '' then
    return null;
  end if;

  insert into public.catalog_gaps (
    term, normalized_term, suggestions, hit_count, last_seen_at, source, identity_id
  )
  values (
    left(trim(p_term), 120),
    v_norm,
    coalesce(p_suggestions, '[]'::jsonb),
    1,
    timezone('utc', now()),
    coalesce(nullif(p_source, ''), 'whatsapp'),
    p_identity_id
  )
  on conflict (normalized_term) do update
    set hit_count = public.catalog_gaps.hit_count + 1,
        last_seen_at = timezone('utc', now()),
        suggestions = case
          when jsonb_array_length(coalesce(excluded.suggestions, '[]'::jsonb)) > 0
            then excluded.suggestions
          else public.catalog_gaps.suggestions
        end,
        identity_id = coalesce(excluded.identity_id, public.catalog_gaps.identity_id),
        updated_at = timezone('utc', now())
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.upsert_catalog_gap(text, jsonb, text, uuid) from public;
grant execute on function public.upsert_catalog_gap(text, jsonb, text, uuid) to service_role;

-- Admin read access for Live WhatsApp console
drop policy if exists whatsapp_identities_admin_select on public.whatsapp_identities;
create policy whatsapp_identities_admin_select on public.whatsapp_identities
  for select to authenticated
  using (public.is_admin());

drop policy if exists conversation_state_admin_select on public.conversation_state;
create policy conversation_state_admin_select on public.conversation_state
  for select to authenticated
  using (public.is_admin());

drop policy if exists whatsapp_outbox_admin_select on public.whatsapp_outbox;
create policy whatsapp_outbox_admin_select on public.whatsapp_outbox
  for select to authenticated
  using (public.is_admin());

drop policy if exists whatsapp_admin_actions_admin_select on public.whatsapp_admin_actions;
create policy whatsapp_admin_actions_admin_select on public.whatsapp_admin_actions
  for select to authenticated
  using (public.is_admin());

grant select on table public.whatsapp_identities to authenticated;
grant select on table public.conversation_state to authenticated;
grant select on table public.whatsapp_outbox to authenticated;
grant select on table public.whatsapp_admin_actions to authenticated;

drop policy if exists webhook_events_admin_select on public.webhook_events;
create policy webhook_events_admin_select on public.webhook_events
  for select to authenticated
  using (public.is_admin());

drop policy if exists job_dead_letters_admin_select on public.job_dead_letters;
create policy job_dead_letters_admin_select on public.job_dead_letters
  for select to authenticated
  using (public.is_admin());

grant select on table public.webhook_events to authenticated;
grant select on table public.job_dead_letters to authenticated;

create or replace function public.admin_whatsapp_takeover(
  p_thread_id uuid,
  p_controlled boolean,
  p_reply_body text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_identity uuid;
  v_outbox_id uuid;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  update public.threads
  set human_controlled = p_controlled,
      human_controlled_at = case when p_controlled then timezone('utc', now()) else null end,
      human_controlled_by = case when p_controlled then auth.uid() else null end
  where id = p_thread_id
  returning whatsapp_identity_id into v_identity;

  insert into public.whatsapp_admin_actions (thread_id, admin_user_id, action, meta)
  values (
    p_thread_id,
    auth.uid(),
    case when p_controlled then 'human_takeover' else 'bot_resume' end,
    jsonb_build_object('has_reply', p_reply_body is not null and length(trim(p_reply_body)) > 0)
  );

  if p_controlled and p_reply_body is not null and length(trim(p_reply_body)) > 0 and v_identity is not null then
    insert into public.whatsapp_outbox (
      identity_id, thread_id, idempotency_key, payload, status
    )
    values (
      v_identity,
      p_thread_id,
      'admin-reply:' || p_thread_id::text || ':' || extract(epoch from timezone('utc', now()))::text,
      jsonb_build_object(
        'channel', 'whatsapp',
        'kind', 'text',
        'body', left(trim(p_reply_body), 1024)
      ),
      'queued'
    )
    returning id into v_outbox_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'outbox_id', v_outbox_id
  );
end;
$$;

revoke all on function public.admin_whatsapp_takeover(uuid, boolean, text) from public;
grant execute on function public.admin_whatsapp_takeover(uuid, boolean, text) to authenticated;
grant execute on function public.admin_whatsapp_takeover(uuid, boolean, text) to service_role;
