-- Prompt 84: unified conversation hub (conversations, participants, channel bindings, RPCs).

-- ---------------------------------------------------------------------------
-- conversations
-- ---------------------------------------------------------------------------
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  booking_id uuid references public.bookings (id) on delete set null,
  kind text not null
    check (kind in ('buyer_concierge', 'buyer_vendor', 'vendor_support', 'system')),
  status text not null default 'open'
    check (status in ('open', 'taken_over', 'closed')),
  taken_over_by uuid references public.profiles (id) on delete set null,
  taken_over_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists conversations_buyer_concierge_request_uidx
  on public.conversations (request_id)
  where kind = 'buyer_concierge';

create index if not exists conversations_request_id_idx on public.conversations (request_id);
create index if not exists conversations_status_idx on public.conversations (status);

drop trigger if exists conversations_set_updated_at on public.conversations;
create trigger conversations_set_updated_at
before update on public.conversations
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- conversation_participants
-- ---------------------------------------------------------------------------
create table if not exists public.conversation_participants (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  participant_key text not null,
  role text not null check (role in ('buyer', 'vendor', 'agent', 'admin')),
  user_id uuid references public.profiles (id) on delete set null,
  whatsapp_identity_id uuid references public.whatsapp_identities (id) on delete set null,
  vendor_profile_id uuid references public.vendor_profiles (id) on delete set null,
  channel_preference text not null default 'in_app'
    check (channel_preference in ('whatsapp', 'in_app', 'push', 'email')),
  last_read_seq bigint not null default 0,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (conversation_id, participant_key),
  constraint conversation_participants_identity_or_user check (
    user_id is not null
    or whatsapp_identity_id is not null
    or vendor_profile_id is not null
    or participant_key like 'agent:%'
  )
);

create index if not exists conversation_participants_user_idx
  on public.conversation_participants (user_id)
  where user_id is not null;

create index if not exists conversation_participants_vendor_idx
  on public.conversation_participants (vendor_profile_id)
  where vendor_profile_id is not null;

drop trigger if exists conversation_participants_set_updated_at on public.conversation_participants;
create trigger conversation_participants_set_updated_at
before update on public.conversation_participants
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- channel_bindings
-- ---------------------------------------------------------------------------
create table if not exists public.channel_bindings (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  channel text not null check (channel in ('whatsapp', 'in_app', 'push', 'email')),
  external_id text not null,
  thread_id uuid references public.threads (id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (channel, external_id)
);

create index if not exists channel_bindings_conversation_idx
  on public.channel_bindings (conversation_id);

create index if not exists channel_bindings_thread_idx
  on public.channel_bindings (thread_id)
  where thread_id is not null;

drop trigger if exists channel_bindings_set_updated_at on public.channel_bindings;
create trigger channel_bindings_set_updated_at
before update on public.channel_bindings
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- messages: hub columns
-- ---------------------------------------------------------------------------
alter table public.messages
  add column if not exists conversation_id uuid references public.conversations (id) on delete set null,
  add column if not exists flags jsonb not null default '{}'::jsonb;

create index if not exists messages_conversation_id_idx
  on public.messages (conversation_id)
  where conversation_id is not null;

create unique index if not exists messages_conversation_seq_uidx
  on public.messages (conversation_id, seq)
  where conversation_id is not null;

-- ---------------------------------------------------------------------------
-- Access helpers
-- ---------------------------------------------------------------------------
create or replace function public.conversation_user_is_participant(
  p_conversation_id uuid,
  p_user_id uuid default auth.uid()
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.is_admin()
    or exists (
      select 1
      from public.conversation_participants cp
      left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
      where cp.conversation_id = p_conversation_id
        and (
          cp.user_id = p_user_id
          or vp.user_id = p_user_id
          or (
            cp.whatsapp_identity_id is not null
            and exists (
              select 1
              from public.profiles pr
              join public.whatsapp_identities wi on wi.id = cp.whatsapp_identity_id
              where pr.id = p_user_id
                and pr.phone_e164 is not null
                and pr.phone_e164 = wi.phone_e164
            )
          )
        )
    );
$$;

create or replace function public.conversation_hub_mask_body(p_body text)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select jsonb_build_object(
    'body', public.redact_contact_text(p_body),
    'filtered', public.redact_contact_text(p_body) is distinct from coalesce(p_body, '')
  );
$$;

create or replace function public.conversation_whatsapp_thread_id(p_conversation_id uuid)
returns uuid
language sql
stable
set search_path = public
as $$
  select cb.thread_id
  from public.channel_bindings cb
  where cb.conversation_id = p_conversation_id
    and cb.channel = 'whatsapp'
    and cb.thread_id is not null
  order by cb.created_at
  limit 1;
$$;

-- ---------------------------------------------------------------------------
-- Ensure conversations
-- ---------------------------------------------------------------------------
create or replace function public.conversation_ensure_buyer_concierge(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.requests%rowtype;
  v_id uuid;
  v_buyer_key text;
begin
  select * into v_req from public.requests where id = p_request_id;
  if not found then
    raise exception 'request_not_found';
  end if;

  if coalesce(auth.role(), '') <> 'service_role'
     and v_req.buyer_user_id is distinct from auth.uid()
     and not public.is_admin() then
    raise exception 'forbidden';
  end if;

  select c.id into v_id
  from public.conversations c
  where c.request_id = p_request_id
    and c.kind = 'buyer_concierge'
  limit 1;

  if v_id is null then
    insert into public.conversations (request_id, kind)
    values (p_request_id, 'buyer_concierge')
    returning id into v_id;

    if v_req.buyer_user_id is not null then
      v_buyer_key := 'user:' || v_req.buyer_user_id::text;
      insert into public.conversation_participants (conversation_id, participant_key, role, user_id)
      values (v_id, v_buyer_key, 'buyer', v_req.buyer_user_id)
      on conflict do nothing;
    elsif v_req.whatsapp_identity_id is not null then
      v_buyer_key := 'wa:' || v_req.whatsapp_identity_id::text;
      insert into public.conversation_participants (
        conversation_id, participant_key, role, whatsapp_identity_id, channel_preference
      )
      values (v_id, v_buyer_key, 'buyer', v_req.whatsapp_identity_id, 'whatsapp')
      on conflict do nothing;
    end if;

    insert into public.conversation_participants (conversation_id, participant_key, role)
    values (v_id, 'agent:askalert', 'agent')
    on conflict do nothing;
  end if;

  return jsonb_build_object('conversation_id', v_id, 'kind', 'buyer_concierge');
end;
$$;

create or replace function public.conversation_ensure_buyer_vendor(
  p_request_id uuid,
  p_vendor_profile_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.requests%rowtype;
  v_vendor_user uuid;
  v_id uuid;
begin
  select * into v_req from public.requests where id = p_request_id;
  if not found then
    raise exception 'request_not_found';
  end if;

  select vp.user_id into v_vendor_user
  from public.vendor_profiles vp
  where vp.id = p_vendor_profile_id;
  if v_vendor_user is null then
    raise exception 'vendor_not_found';
  end if;

  if coalesce(auth.role(), '') <> 'service_role'
     and v_req.buyer_user_id is distinct from auth.uid()
     and v_vendor_user is distinct from auth.uid()
     and not public.is_admin() then
    raise exception 'forbidden';
  end if;

  select c.id into v_id
  from public.conversations c
  where c.request_id = p_request_id
    and c.kind = 'buyer_vendor'
    and exists (
      select 1
      from public.conversation_participants cp
      where cp.conversation_id = c.id
        and cp.vendor_profile_id = p_vendor_profile_id
        and cp.role = 'vendor'
    )
  limit 1;

  if v_id is null then
    insert into public.conversations (request_id, kind)
    values (p_request_id, 'buyer_vendor')
    returning id into v_id;

    if v_req.buyer_user_id is not null then
      insert into public.conversation_participants (conversation_id, participant_key, role, user_id)
      values (v_id, 'user:' || v_req.buyer_user_id::text, 'buyer', v_req.buyer_user_id)
      on conflict do nothing;
    elsif v_req.whatsapp_identity_id is not null then
      insert into public.conversation_participants (
        conversation_id, participant_key, role, whatsapp_identity_id, channel_preference
      )
      values (
        v_id, 'wa:' || v_req.whatsapp_identity_id::text, 'buyer',
        v_req.whatsapp_identity_id, 'whatsapp'
      )
      on conflict do nothing;
    end if;

    insert into public.conversation_participants (
      conversation_id, participant_key, role, user_id, vendor_profile_id, channel_preference
    )
    values (
      v_id, 'vendor:' || p_vendor_profile_id::text, 'vendor',
      v_vendor_user, p_vendor_profile_id, 'in_app'
    )
    on conflict do nothing;
  end if;

  return jsonb_build_object('conversation_id', v_id, 'kind', 'buyer_vendor');
end;
$$;

-- ---------------------------------------------------------------------------
-- Send / read / list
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
    'channel', p_channel
  );
end;
$$;

create or replace function public.conversation_list_for_me()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if auth.uid() is null and not public.is_admin() then
    return '[]'::jsonb;
  end if;

  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.updated_at desc), '[]'::jsonb)
  into v_rows
  from (
    select
      c.id,
      c.request_id,
      c.booking_id,
      c.kind,
      c.status,
      c.taken_over_at,
      c.updated_at,
      (
        select m.body
        from public.messages m
        where m.conversation_id = c.id
        order by m.seq desc
        limit 1
      ) as last_body,
      (
        select max(m.seq)
        from public.messages m
        where m.conversation_id = c.id
      ) as max_seq,
      (
        select max(cp.last_read_seq)
        from public.conversation_participants cp
        where cp.conversation_id = c.id
      ) as last_read_seq
    from public.conversations c
    where public.conversation_user_is_participant(c.id)
  ) t;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

create or replace function public.conversation_get_messages(
  p_conversation_id uuid,
  p_after_seq bigint default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if not public.conversation_user_is_participant(p_conversation_id) then
    raise exception 'forbidden';
  end if;

  select coalesce(jsonb_agg(row_to_json(m)::jsonb order by m.seq asc), '[]'::jsonb)
  into v_rows
  from (
    select
      m.id,
      m.seq,
      m.sender_role,
      m.body,
      m.filtered,
      m.channel,
      m.flags,
      m.status,
      m.created_at
    from public.messages m
    where m.conversation_id = p_conversation_id
      and m.seq > coalesce(p_after_seq, 0)
    order by m.seq asc
  ) m;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

create or replace function public.conversation_mark_read(
  p_conversation_id uuid,
  p_seq bigint
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.conversation_user_is_participant(p_conversation_id) then
    raise exception 'forbidden';
  end if;

  update public.conversation_participants cp
  set last_read_seq = greatest(cp.last_read_seq, coalesce(p_seq, 0)),
      updated_at = timezone('utc', now())
  from public.vendor_profiles vp
  where cp.conversation_id = p_conversation_id
    and (
      cp.user_id = v_uid
      or (cp.vendor_profile_id = vp.id and vp.user_id = v_uid)
    );

  return jsonb_build_object('ok', true, 'seq', p_seq);
end;
$$;

-- ---------------------------------------------------------------------------
-- Takeover / handback
-- ---------------------------------------------------------------------------
create or replace function public.conversation_takeover(p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_thread uuid;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  update public.conversations
  set status = 'taken_over',
      taken_over_by = auth.uid(),
      taken_over_at = timezone('utc', now()),
      updated_at = timezone('utc', now())
  where id = p_conversation_id;

  if not exists (select 1 from public.conversations where id = p_conversation_id) then
    raise exception 'conversation_not_found';
  end if;

  v_thread := public.conversation_whatsapp_thread_id(p_conversation_id);
  if v_thread is not null then
    update public.threads
    set human_controlled = true,
        human_controlled_at = timezone('utc', now()),
        human_controlled_by = auth.uid(),
        desk_status = 'human_active',
        updated_at = timezone('utc', now())
    where id = v_thread;
  end if;

  insert into public.messages (
    conversation_id, thread_id, sender_role, channel, direction, kind, body, status, flags
  )
  values (
    p_conversation_id,
    v_thread,
    'system',
    'app',
    'out',
    'system',
    'A team member joined',
    'sent',
    '{"hub_channel":"in_app","system":"takeover"}'::jsonb
  );

  return jsonb_build_object('ok', true, 'status', 'taken_over');
end;
$$;

create or replace function public.conversation_handback(p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_thread uuid;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  update public.conversations
  set status = 'open',
      taken_over_by = null,
      taken_over_at = null,
      updated_at = timezone('utc', now())
  where id = p_conversation_id;

  if not exists (select 1 from public.conversations where id = p_conversation_id) then
    raise exception 'conversation_not_found';
  end if;

  v_thread := public.conversation_whatsapp_thread_id(p_conversation_id);
  if v_thread is not null then
    update public.threads
    set human_controlled = false,
        human_controlled_at = null,
        human_controlled_by = null,
        desk_status = 'bot_active',
        updated_at = timezone('utc', now())
    where id = v_thread;
  end if;

  insert into public.messages (
    conversation_id, thread_id, sender_role, channel, direction, kind, body, status, flags
  )
  values (
    p_conversation_id,
    v_thread,
    'system',
    'app',
    'out',
    'system',
    'AskAlert assistant is back on this chat.',
    'sent',
    '{"hub_channel":"in_app","system":"handback"}'::jsonb
  );

  return jsonb_build_object('ok', true, 'status', 'open');
end;
$$;

-- ---------------------------------------------------------------------------
-- Inbound routing
-- ---------------------------------------------------------------------------
create or replace function public.conversation_route_inbound(
  p_identity_id uuid,
  p_body text,
  p_thread_id uuid default null,
  p_context jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conversation_id uuid;
  v_request_id uuid;
  v_options jsonb;
  v_sent jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;

  if p_thread_id is not null then
    select cb.conversation_id into v_conversation_id
    from public.channel_bindings cb
    where cb.thread_id = p_thread_id
    limit 1;
  end if;

  if v_conversation_id is null and p_thread_id is not null then
    select c.id into v_conversation_id
    from public.channel_bindings cb
    join public.conversations c on c.id = cb.conversation_id
    where cb.channel = 'whatsapp'
      and cb.external_id = p_thread_id::text
    limit 1;
  end if;

  if v_conversation_id is null and p_context ? 'request_id' then
    v_request_id := (p_context ->> 'request_id')::uuid;
    select (public.conversation_ensure_buyer_concierge(v_request_id) ->> 'conversation_id')::uuid
    into v_conversation_id;
  end if;

  if v_conversation_id is null then
    select coalesce(jsonb_agg(row_to_json(r)::jsonb), '[]'::jsonb)
    into v_options
    from (
      select r.id as request_id, r.request_ref, r.status, r.created_at
      from public.requests r
      where r.whatsapp_identity_id = p_identity_id
        and r.status not in ('cancelled', 'closed')
        and coalesce(r.lifecycle::text, '') not in ('CANCELLED', 'CLOSED')
      order by r.created_at desc
      limit 5
    ) r;

    if jsonb_array_length(coalesce(v_options, '[]'::jsonb)) = 1 then
      v_request_id := (v_options -> 0 ->> 'request_id')::uuid;
      select (public.conversation_ensure_buyer_concierge(v_request_id) ->> 'conversation_id')::uuid
      into v_conversation_id;
    elsif coalesce(jsonb_array_length(v_options), 0) > 1 then
      return jsonb_build_object(
        'status', 'ambiguous',
        'options', v_options,
        'prompt', 'Which request is this about?'
      );
    end if;
  end if;

  if v_conversation_id is null then
    return jsonb_build_object('status', 'unrouted', 'options', coalesce(v_options, '[]'::jsonb));
  end if;

  v_sent := public.conversation_send(
    v_conversation_id,
    p_body,
    'whatsapp',
    'buyer'
  );

  return jsonb_build_object(
    'status', 'attached',
    'conversation_id', v_conversation_id,
    'message', v_sent
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Backfill threads → conversations (idempotent)
-- ---------------------------------------------------------------------------
create or replace function public.conversation_backfill_from_threads()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_thread record;
  v_request_id uuid;
  v_conversation_id uuid;
  v_ensured jsonb;
  v_threads integer := 0;
  v_messages integer := 0;
  v_added_messages integer;
begin
  for v_thread in
    select *
    from public.threads th
    where th.request_id is not null
      and length(trim(th.request_id)) > 0
  loop
    begin
      v_request_id := v_thread.request_id::uuid;
    exception when others then
      continue;
    end;

    if not exists (select 1 from public.requests r where r.id = v_request_id) then
      continue;
    end if;

    if v_thread.party_role = 'vendor' and v_thread.vendor_id is not null then
      v_ensured := public.conversation_ensure_buyer_vendor(v_request_id, v_thread.vendor_id);
    else
      v_ensured := public.conversation_ensure_buyer_concierge(v_request_id);
    end if;

    v_conversation_id := (v_ensured ->> 'conversation_id')::uuid;

    insert into public.channel_bindings (conversation_id, channel, external_id, thread_id, metadata)
    values (
      v_conversation_id,
      'whatsapp',
      v_thread.id::text,
      v_thread.id,
      jsonb_build_object('party_role', v_thread.party_role, 'backfilled', true)
    )
    on conflict (channel, external_id) do update
    set conversation_id = excluded.conversation_id,
        thread_id = excluded.thread_id,
        metadata = public.channel_bindings.metadata || excluded.metadata;

    v_threads := v_threads + 1;

    update public.messages m
    set conversation_id = v_conversation_id
    where m.thread_id = v_thread.id
      and m.conversation_id is null;

    get diagnostics v_added_messages = row_count;
    v_messages := v_messages + coalesce(v_added_messages, 0);
  end loop;

  return jsonb_build_object(
    'ok', true,
    'threads_bound', v_threads,
    'messages_linked', v_messages
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.conversations enable row level security;
alter table public.conversation_participants enable row level security;
alter table public.channel_bindings enable row level security;

drop policy if exists conversations_service_all on public.conversations;
create policy conversations_service_all on public.conversations
  for all to service_role using (true) with check (true);

drop policy if exists conversations_participant_select on public.conversations;
create policy conversations_participant_select on public.conversations
  for select to authenticated
  using (public.conversation_user_is_participant(id));

drop policy if exists conversation_participants_service_all on public.conversation_participants;
create policy conversation_participants_service_all on public.conversation_participants
  for all to service_role using (true) with check (true);

drop policy if exists conversation_participants_participant_select on public.conversation_participants;
create policy conversation_participants_participant_select on public.conversation_participants
  for select to authenticated
  using (public.conversation_user_is_participant(conversation_id));

drop policy if exists channel_bindings_service_all on public.channel_bindings;
create policy channel_bindings_service_all on public.channel_bindings
  for all to service_role using (true) with check (true);

drop policy if exists channel_bindings_participant_select on public.channel_bindings;
create policy channel_bindings_participant_select on public.channel_bindings
  for select to authenticated
  using (public.conversation_user_is_participant(conversation_id));

drop policy if exists messages_conversation_participant_select on public.messages;
create policy messages_conversation_participant_select on public.messages
  for select to authenticated
  using (
    conversation_id is not null
    and public.conversation_user_is_participant(conversation_id)
  );

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
grant select on table public.conversations to authenticated, service_role;
grant select on table public.conversation_participants to authenticated, service_role;
grant select on table public.channel_bindings to authenticated, service_role;

revoke all on function public.conversation_ensure_buyer_concierge(uuid) from public;
grant execute on function public.conversation_ensure_buyer_concierge(uuid) to authenticated, service_role;

revoke all on function public.conversation_ensure_buyer_vendor(uuid, uuid) from public;
grant execute on function public.conversation_ensure_buyer_vendor(uuid, uuid) to authenticated, service_role;

revoke all on function public.conversation_send(uuid, text, text, text) from public;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;

revoke all on function public.conversation_list_for_me() from public;
grant execute on function public.conversation_list_for_me() to authenticated, service_role;

revoke all on function public.conversation_get_messages(uuid, bigint) from public;
grant execute on function public.conversation_get_messages(uuid, bigint) to authenticated, service_role;

revoke all on function public.conversation_mark_read(uuid, bigint) from public;
grant execute on function public.conversation_mark_read(uuid, bigint) to authenticated, service_role;

revoke all on function public.conversation_takeover(uuid) from public;
grant execute on function public.conversation_takeover(uuid) to authenticated, service_role;

revoke all on function public.conversation_handback(uuid) from public;
grant execute on function public.conversation_handback(uuid) to authenticated, service_role;

revoke all on function public.conversation_route_inbound(uuid, text, uuid, jsonb) from public;
grant execute on function public.conversation_route_inbound(uuid, text, uuid, jsonb) to service_role;

revoke all on function public.conversation_backfill_from_threads() from public;
grant execute on function public.conversation_backfill_from_threads() to service_role;

revoke all on function public.conversation_user_is_participant(uuid, uuid) from public;
grant execute on function public.conversation_user_is_participant(uuid, uuid) to authenticated, service_role;