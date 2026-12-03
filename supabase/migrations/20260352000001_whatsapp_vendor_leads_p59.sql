-- Prompt 59: vendor WhatsApp linking + vendor leads lifecycle.

alter table public.threads
  add column if not exists party_role text not null default 'buyer';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'threads_party_role_check'
  ) then
    alter table public.threads
      add constraint threads_party_role_check
      check (party_role in ('buyer', 'vendor'));
  end if;
end $$;

create index if not exists threads_party_role_idx
  on public.threads (party_role)
  where party_role = 'vendor';

-- ---------------------------------------------------------------------------
-- Vendor WhatsApp link (one verified identity per vendor profile)
-- ---------------------------------------------------------------------------
create table if not exists public.vendor_whatsapp_links (
  vendor_profile_id uuid primary key references public.vendor_profiles (id) on delete cascade,
  identity_id uuid not null references public.whatsapp_identities (id) on delete restrict,
  alerts_paused boolean not null default false,
  verified_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint vendor_whatsapp_links_identity_unique unique (identity_id)
);

drop trigger if exists vendor_whatsapp_links_set_updated_at on public.vendor_whatsapp_links;
create trigger vendor_whatsapp_links_set_updated_at
before update on public.vendor_whatsapp_links
for each row execute function public.set_updated_at();

alter table public.vendor_whatsapp_links enable row level security;

drop policy if exists vendor_whatsapp_links_owner_select on public.vendor_whatsapp_links;
create policy vendor_whatsapp_links_owner_select on public.vendor_whatsapp_links
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vp
      where vp.id = vendor_profile_id
        and vp.user_id = auth.uid()
    )
  );

drop policy if exists vendor_whatsapp_links_service_all on public.vendor_whatsapp_links;
create policy vendor_whatsapp_links_service_all on public.vendor_whatsapp_links
  for all to service_role
  using (true)
  with check (true);

grant select on public.vendor_whatsapp_links to authenticated;
grant select, insert, update, delete on public.vendor_whatsapp_links to service_role;

create table if not exists public.vendor_whatsapp_link_codes (
  id uuid primary key default gen_random_uuid(),
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  code text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  constraint vendor_whatsapp_link_codes_code_format check (code ~ '^[0-9]{6}$')
);

create index if not exists vendor_whatsapp_link_codes_lookup_idx
  on public.vendor_whatsapp_link_codes (code, expires_at)
  where consumed_at is null;

alter table public.vendor_whatsapp_link_codes enable row level security;

drop policy if exists vendor_whatsapp_link_codes_owner_select on public.vendor_whatsapp_link_codes;
create policy vendor_whatsapp_link_codes_owner_select on public.vendor_whatsapp_link_codes
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vp
      where vp.id = vendor_profile_id
        and vp.user_id = auth.uid()
    )
  );

drop policy if exists vendor_whatsapp_link_codes_service_all on public.vendor_whatsapp_link_codes;
create policy vendor_whatsapp_link_codes_service_all on public.vendor_whatsapp_link_codes
  for all to service_role
  using (true)
  with check (true);

grant select on public.vendor_whatsapp_link_codes to authenticated;
grant select, insert, update, delete on public.vendor_whatsapp_link_codes to service_role;

-- ---------------------------------------------------------------------------
-- Vendor leads
-- ---------------------------------------------------------------------------
create table if not exists public.vendor_leads (
  id uuid primary key default gen_random_uuid(),
  mission_id uuid references public.missions (id) on delete set null,
  request_id uuid,
  vendor_profile_id uuid not null references public.vendor_profiles (id) on delete cascade,
  identity_id uuid not null references public.whatsapp_identities (id) on delete restrict,
  lead_ref text not null,
  status text not null default 'pending_send',
  payload jsonb not null default '{}'::jsonb,
  quoted_amount_minor integer check (quoted_amount_minor is null or quoted_amount_minor >= 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  decline_reason text,
  thread_id uuid references public.threads (id) on delete set null,
  outbox_id uuid,
  expires_at timestamptz,
  reminded_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint vendor_leads_ref_unique unique (lead_ref),
  constraint vendor_leads_status_check check (
    status in (
      'pending_send',
      'sent',
      'viewed',
      'quoted',
      'declined',
      'expired',
      'withdrawn'
    )
  ),
  constraint vendor_leads_mission_vendor_unique unique (mission_id, vendor_profile_id)
);

create index if not exists vendor_leads_vendor_status_idx
  on public.vendor_leads (vendor_profile_id, status, created_at desc);

create index if not exists vendor_leads_expires_idx
  on public.vendor_leads (expires_at)
  where status in ('pending_send', 'sent', 'viewed') and expires_at is not null;

drop trigger if exists vendor_leads_set_updated_at on public.vendor_leads;
create trigger vendor_leads_set_updated_at
before update on public.vendor_leads
for each row execute function public.set_updated_at();

alter table public.vendor_leads enable row level security;

drop policy if exists vendor_leads_owner_select on public.vendor_leads;
create policy vendor_leads_owner_select on public.vendor_leads
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.vendor_profiles vp
      where vp.id = vendor_profile_id
        and vp.user_id = auth.uid()
    )
  );

drop policy if exists vendor_leads_service_all on public.vendor_leads;
create policy vendor_leads_service_all on public.vendor_leads
  for all to service_role
  using (true)
  with check (true);

grant select on public.vendor_leads to authenticated;
grant select, insert, update, delete on public.vendor_leads to service_role;

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------
create or replace function public.vendor_whatsapp_start_link(p_phone_e164 text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile uuid;
  v_code text;
  v_expires timestamptz;
  v_phone text;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select vp.id into v_profile
  from public.vendor_profiles vp
  where vp.user_id = auth.uid()
  order by vp.created_at desc
  limit 1;

  if v_profile is null then
    raise exception 'vendor_profile_required';
  end if;

  v_phone := nullif(trim(coalesce(p_phone_e164, '')), '');
  if v_phone is null or v_phone !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'bad_phone';
  end if;

  update public.vendor_whatsapp_link_codes
  set consumed_at = timezone('utc', now())
  where vendor_profile_id = v_profile
    and consumed_at is null;

  v_code := lpad((floor(random() * 1000000))::int::text, 6, '0');
  v_expires := timezone('utc', now()) + interval '15 minutes';

  insert into public.vendor_whatsapp_link_codes (vendor_profile_id, code, expires_at)
  values (v_profile, v_code, v_expires);

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text),
    'vendor_whatsapp_start_link',
    'vendor_whatsapp_link_codes',
    v_profile,
    jsonb_build_object('expires_at', v_expires)
  );

  return jsonb_build_object(
    'ok', true,
    'code', v_code,
    'expires_at', v_expires,
    'phone_e164', v_phone,
    'wa_me_hint', 'Send this 6-digit code to the AskAlert WhatsApp number to finish linking.'
  );
end;
$$;

revoke all on function public.vendor_whatsapp_start_link(text) from public;
grant execute on function public.vendor_whatsapp_start_link(text) to authenticated;
grant execute on function public.vendor_whatsapp_start_link(text) to service_role;

create or replace function public.vendor_whatsapp_confirm_link(
  p_code text,
  p_identity_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.vendor_whatsapp_link_codes%rowtype;
begin
  select * into v_row
  from public.vendor_whatsapp_link_codes
  where code = trim(coalesce(p_code, ''))
    and consumed_at is null
    and expires_at > timezone('utc', now())
  order by created_at desc
  limit 1
  for update;

  if v_row.id is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_or_expired_code');
  end if;

  if not exists (select 1 from public.whatsapp_identities wi where wi.id = p_identity_id) then
    return jsonb_build_object('ok', false, 'error', 'identity_not_found');
  end if;

  insert into public.vendor_whatsapp_links (
    vendor_profile_id, identity_id, alerts_paused, verified_at
  )
  values (v_row.vendor_profile_id, p_identity_id, false, timezone('utc', now()))
  on conflict (vendor_profile_id) do update
    set identity_id = excluded.identity_id,
        alerts_paused = false,
        verified_at = timezone('utc', now()),
        updated_at = timezone('utc', now());

  update public.vendor_whatsapp_link_codes
  set consumed_at = timezone('utc', now())
  where id = v_row.id;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    'service',
    'vendor_whatsapp_confirm_link',
    'vendor_whatsapp_links',
    v_row.vendor_profile_id,
    jsonb_build_object('identity_id', p_identity_id)
  );

  return jsonb_build_object(
    'ok', true,
    'vendor_profile_id', v_row.vendor_profile_id,
    'identity_id', p_identity_id
  );
end;
$$;

revoke all on function public.vendor_whatsapp_confirm_link(text, uuid) from public;
grant execute on function public.vendor_whatsapp_confirm_link(text, uuid) to service_role;

create or replace function public.vendor_whatsapp_set_alerts_paused(p_paused boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select vp.id into v_profile
  from public.vendor_profiles vp
  where vp.user_id = auth.uid()
  order by vp.created_at desc
  limit 1;

  if v_profile is null then
    raise exception 'vendor_profile_required';
  end if;

  update public.vendor_whatsapp_links
  set alerts_paused = coalesce(p_paused, false),
      updated_at = timezone('utc', now())
  where vendor_profile_id = v_profile;

  if not found then
    raise exception 'whatsapp_not_linked';
  end if;

  return jsonb_build_object('ok', true, 'alerts_paused', coalesce(p_paused, false));
end;
$$;

revoke all on function public.vendor_whatsapp_set_alerts_paused(boolean) from public;
grant execute on function public.vendor_whatsapp_set_alerts_paused(boolean) to authenticated;
grant execute on function public.vendor_whatsapp_set_alerts_paused(boolean) to service_role;

create or replace function public.create_vendor_lead(
  p_vendor_profile_id uuid,
  p_identity_id uuid,
  p_lead_ref text,
  p_payload jsonb default '{}'::jsonb,
  p_mission_id uuid default null,
  p_request_id uuid default null,
  p_expires_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_status text;
begin
  if p_mission_id is not null then
    select id, status into v_id, v_status
    from public.vendor_leads
    where mission_id = p_mission_id
      and vendor_profile_id = p_vendor_profile_id;
    if v_id is not null then
      return jsonb_build_object('ok', true, 'lead_id', v_id, 'status', v_status, 'idempotent', true);
    end if;
  end if;

  insert into public.vendor_leads (
    mission_id, request_id, vendor_profile_id, identity_id, lead_ref, status, payload, expires_at
  )
  values (
    p_mission_id,
    p_request_id,
    p_vendor_profile_id,
    p_identity_id,
    p_lead_ref,
    'pending_send',
    coalesce(p_payload, '{}'::jsonb),
    coalesce(p_expires_at, timezone('utc', now()) + interval '24 hours')
  )
  on conflict (lead_ref) do update
    set payload = excluded.payload,
        updated_at = timezone('utc', now())
  returning id, status into v_id, v_status;

  return jsonb_build_object('ok', true, 'lead_id', v_id, 'status', v_status, 'idempotent', false);
end;
$$;

revoke all on function public.create_vendor_lead(uuid, uuid, text, jsonb, uuid, uuid, timestamptz) from public;
grant execute on function public.create_vendor_lead(uuid, uuid, text, jsonb, uuid, uuid, timestamptz) to service_role;

create or replace function public.mark_vendor_lead_status(
  p_lead_id uuid,
  p_status text,
  p_meta jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  if p_status not in ('pending_send', 'sent', 'viewed', 'quoted', 'declined', 'expired', 'withdrawn') then
    raise exception 'bad_status';
  end if;

  update public.vendor_leads
  set status = p_status,
      quoted_amount_minor = case
        when p_status = 'quoted' and (p_meta ? 'quoted_amount_minor')
          then (p_meta ->> 'quoted_amount_minor')::integer
        else quoted_amount_minor
      end,
      decline_reason = case
        when p_status = 'declined' then coalesce(p_meta ->> 'decline_reason', decline_reason)
        else decline_reason
      end,
      outbox_id = case
        when p_meta ? 'outbox_id' then (p_meta ->> 'outbox_id')::uuid
        else outbox_id
      end,
      thread_id = case
        when p_meta ? 'thread_id' then (p_meta ->> 'thread_id')::uuid
        else thread_id
      end,
      reminded_at = case
        when coalesce((p_meta ->> 'reminded')::boolean, false) then timezone('utc', now())
        else reminded_at
      end,
      updated_at = timezone('utc', now())
  where id = p_lead_id
  returning status into v_status;

  if v_status is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  return jsonb_build_object('ok', true, 'lead_id', p_lead_id, 'status', v_status);
end;
$$;

revoke all on function public.mark_vendor_lead_status(uuid, text, jsonb) from public;
grant execute on function public.mark_vendor_lead_status(uuid, text, jsonb) to service_role;
grant execute on function public.mark_vendor_lead_status(uuid, text, jsonb) to authenticated;

-- Include party_role in desk_poll thread rows for the Vendor queue filter.
create or replace function public.desk_poll(
  p_since_message_seq bigint default 0,
  p_since_thread_seq bigint default 0,
  p_thread_id uuid default null,
  p_thread_list_limit integer default 40
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_max_message_seq bigint;
  v_max_thread_seq bigint;
  v_threads jsonb;
  v_messages jsonb;
  v_counts jsonb;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  select coalesce(max(seq), 0) into v_max_message_seq from public.messages;
  select coalesce(max(desk_seq), 0) into v_max_thread_seq
  from public.threads
  where channel = 'whatsapp';

  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.sort_rank, t.waiting_ms desc), '[]'::jsonb)
  into v_threads
  from (
    select
      th.id,
      th.request_id,
      th.human_controlled,
      th.needs_reply,
      th.desk_status,
      th.desk_seq,
      th.last_inbound_at,
      th.updated_at,
      th.assigned_to,
      th.tags,
      th.party_role,
      right(regexp_replace(coalesce(wi.phone_e164, ''), '\D', '', 'g'), 4) as phone_last4,
      wi.wa_profile_name as profile_name,
      wi.last_inbound_at as identity_last_inbound_at,
      cs.state ->> 'step' as capture_step,
      left(coalesce(lm.body, ''), 120) as last_message_preview,
      lm.created_at as last_message_at,
      lm.direction as last_message_direction,
      coalesce(rd.last_read_seq, 0) as last_read_seq,
      (
        select count(*)::int
        from public.messages m2
        where m2.thread_id = th.id
          and m2.seq > coalesce(rd.last_read_seq, 0)
          and coalesce(m2.is_internal, false) = false
          and m2.direction = 'in'
      ) as unread_count,
      case
        when th.desk_status = 'needs_human' or (th.human_controlled and th.needs_reply) then 0
        when th.desk_status = 'human_active' then 1
        when th.desk_status = 'waiting_on_buyer' then 2
        when th.desk_status = 'bot_active' then 3
        else 4
      end as sort_rank,
      greatest(
        0,
        extract(epoch from (timezone('utc', now()) - coalesce(th.last_inbound_at, th.updated_at))) * 1000
      )::bigint as waiting_ms
    from public.threads th
    left join public.whatsapp_identities wi on wi.id = th.whatsapp_identity_id
    left join public.conversation_state cs on cs.thread_id = th.id
    left join public.admin_thread_reads rd
      on rd.thread_id = th.id and rd.admin_id = auth.uid()
    left join lateral (
      select m.body, m.created_at, m.direction
      from public.messages m
      where m.thread_id = th.id
        and coalesce(m.is_internal, false) = false
      order by m.seq desc
      limit 1
    ) lm on true
    where th.channel = 'whatsapp'
      and (
        p_since_thread_seq = 0
        or th.desk_seq > p_since_thread_seq
        or exists (
          select 1 from public.messages m
          where m.thread_id = th.id
            and m.seq > p_since_message_seq
        )
      )
    order by sort_rank, waiting_ms desc
    limit greatest(p_thread_list_limit, 1)
  ) t;

  if p_thread_id is not null then
    select coalesce(jsonb_agg(row_to_json(m)::jsonb order by m.seq asc), '[]'::jsonb)
    into v_messages
    from (
      select *
      from (
        select
          msg.id,
          msg.thread_id,
          msg.seq,
          msg.sender_role,
          msg.author_admin_id,
          msg.direction,
          msg.kind,
          msg.is_internal,
          left(coalesce(msg.body, ''), 4096) as body,
          msg.status,
          msg.fail_reason,
          msg.error_code,
          msg.retryable,
          msg.channel_message_id,
          msg.created_at
        from public.messages msg
        where msg.thread_id = p_thread_id
        order by msg.seq desc
        limit 200
      ) recent
      order by recent.seq asc
    ) m;
  else
    v_messages := '[]'::jsonb;
  end if;

  select jsonb_build_object(
    'needsHuman', count(*) filter (
      where desk_status = 'needs_human' or (human_controlled and needs_reply)
    ),
    'humanActive', count(*) filter (where human_controlled),
    'open', count(*) filter (where status = 'open'),
    'unassigned', count(*) filter (
      where assigned_to is null and desk_status is distinct from 'resolved'
    ),
    'vendor', count(*) filter (
      where party_role = 'vendor' or 'vendor' = any(tags)
    )
  )
  into v_counts
  from public.threads
  where channel = 'whatsapp';

  return jsonb_build_object(
    'ok', true,
    'cursor', greatest(v_max_message_seq, p_since_message_seq),
    'messageCursor', greatest(v_max_message_seq, p_since_message_seq),
    'threadCursor', greatest(v_max_thread_seq, p_since_thread_seq),
    'threads', v_threads,
    'messages', v_messages,
    'counts', v_counts
  );
end;
$$;

revoke all on function public.desk_poll(bigint, bigint, uuid, integer) from public;
grant execute on function public.desk_poll(bigint, bigint, uuid, integer) to authenticated;
