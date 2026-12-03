-- Prompt 55: messages as transcript source of truth, desk polling, honest send state.

-- ---------------------------------------------------------------------------
-- messages: seq, status, admin author, backfill flag
-- ---------------------------------------------------------------------------
alter table public.messages
  drop constraint if exists messages_sender_role_check;

alter table public.messages
  add constraint messages_sender_role_check
  check (sender_role in ('buyer', 'vendor', 'agent', 'bot', 'system', 'admin'));

alter table public.messages
  add column if not exists seq bigint,
  add column if not exists author_admin_id uuid references public.profiles (id) on delete set null,
  add column if not exists status text not null default 'received'
    check (status in (
      'received', 'queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'skipped', 'shadow'
    )),
  add column if not exists fail_reason text,
  add column if not exists error_code text,
  add column if not exists backfilled boolean not null default false,
  add column if not exists retryable boolean not null default false;

create sequence if not exists public.messages_seq_global;

create or replace function public.messages_assign_seq()
returns trigger
language plpgsql
as $$
begin
  if new.seq is null then
    new.seq := nextval('public.messages_seq_global');
  end if;
  return new;
end;
$$;

drop trigger if exists messages_assign_seq_trg on public.messages;
create trigger messages_assign_seq_trg
before insert on public.messages
for each row execute function public.messages_assign_seq();

update public.messages
set seq = nextval('public.messages_seq_global')
where seq is null;

alter table public.messages
  alter column seq set not null;

create unique index if not exists messages_thread_seq_uidx
  on public.messages (thread_id, seq)
  where thread_id is not null;

create index if not exists messages_seq_idx
  on public.messages (seq);

create index if not exists messages_thread_created_desk_idx
  on public.messages (thread_id, created_at desc)
  where thread_id is not null;

-- ---------------------------------------------------------------------------
-- threads: desk fields
-- ---------------------------------------------------------------------------
alter table public.threads
  add column if not exists needs_reply boolean not null default false,
  add column if not exists last_inbound_at timestamptz,
  add column if not exists desk_seq bigint not null default 0,
  add column if not exists desk_status text not null default 'bot_active'
    check (desk_status in (
      'bot_active', 'needs_human', 'human_active', 'waiting_on_buyer', 'resolved'
    ));

create index if not exists threads_desk_seq_idx
  on public.threads (desk_seq desc);

create index if not exists threads_needs_reply_idx
  on public.threads (needs_reply)
  where needs_reply = true;

create or replace function public.threads_bump_desk_seq()
returns trigger
language plpgsql
as $$
begin
  new.desk_seq := coalesce(old.desk_seq, 0) + 1;
  return new;
end;
$$;

drop trigger if exists threads_bump_desk_seq_trg on public.threads;
create trigger threads_bump_desk_seq_trg
before update on public.threads
for each row
when (
  old.needs_reply is distinct from new.needs_reply
  or old.human_controlled is distinct from new.human_controlled
  or old.last_inbound_at is distinct from new.last_inbound_at
  or old.desk_status is distinct from new.desk_status
  or old.updated_at is distinct from new.updated_at
)
execute function public.threads_bump_desk_seq();

-- ---------------------------------------------------------------------------
-- Admin RLS for messages
-- ---------------------------------------------------------------------------
drop policy if exists messages_admin_select on public.messages;
create policy messages_admin_select on public.messages
  for select to authenticated
  using (public.is_admin());

grant select on table public.messages to authenticated;

-- ---------------------------------------------------------------------------
-- Helper: plain failure reasons
-- ---------------------------------------------------------------------------
create or replace function public.whatsapp_fail_reason(p_code text)
returns text
language sql
immutable
as $$
  select case p_code
    when '131047' then 'The 24-hour window has closed. Send an approved template instead.'
    when '131026' then 'Message could not be delivered to this number.'
    when '130429' then 'WhatsApp rate limit hit. Try again shortly.'
    when '80007' then 'WhatsApp throughput limit hit. Try again shortly.'
    when '131049' then 'Marketing message limit reached.'
    when 'ambiguous_timeout' then 'Send timed out. Do not retry automatically.'
    else coalesce(nullif(p_code, ''), 'Send failed.')
  end;
$$;

-- ---------------------------------------------------------------------------
-- Backfill from conversation_state.history (idempotent)
-- ---------------------------------------------------------------------------
with hist as (
  select
    cs.thread_id,
    (item ->> 'at')::timestamptz as at_ts,
    item ->> 'role' as role,
    left(coalesce(item ->> 'text', ''), 4096) as body,
    row_number() over (partition by cs.thread_id order by (item ->> 'at')) as rn
  from public.conversation_state cs
  cross join lateral jsonb_array_elements(coalesce(cs.state -> 'history', '[]'::jsonb)) as item
  where cs.thread_id is not null
    and coalesce(item ->> 'text', '') <> ''
),
to_insert as (
  select
    h.thread_id,
    case
      when h.role = 'user' then 'buyer'
      when h.role = 'system' then 'system'
      else 'bot'
    end as sender_role,
    case when h.role = 'user' then 'in' else 'out' end as direction,
    h.body,
    coalesce(h.at_ts, timezone('utc', now())) as created_at,
    'history:' || h.thread_id::text || ':' || h.rn::text as channel_message_id
  from hist h
  where not exists (
    select 1
    from public.messages m
    where m.thread_id = h.thread_id
      and m.channel_message_id = 'history:' || h.thread_id::text || ':' || h.rn::text
  )
)
insert into public.messages (
  thread_id, sender_role, channel, direction, kind, body, status,
  channel_message_id, created_at, backfilled
)
select
  thread_id, sender_role, 'whatsapp', direction, 'text', body,
  case when direction = 'in' then 'received' else 'sent' end,
  channel_message_id, created_at, true
from to_insert;

-- Backfill outbound from whatsapp_outbox that never got a messages row
with outbox_text as (
  select
    o.id,
    o.thread_id,
    o.status,
    o.error_code,
    o.provider_wamid,
    o.created_at,
    left(coalesce(o.payload ->> 'body', o.payload #>> '{text,body}', ''), 4096) as body
  from public.whatsapp_outbox o
  where o.thread_id is not null
    and o.message_id is null
    and length(coalesce(o.payload ->> 'body', o.payload #>> '{text,body}', '')) > 0
),
to_insert as (
  select *
  from outbox_text ot
  where not exists (
    select 1 from public.messages m
    where m.thread_id = ot.thread_id
      and m.channel_message_id = coalesce(ot.provider_wamid, 'outbox:' || ot.id::text)
  )
),
ins as (
  insert into public.messages (
    thread_id, sender_role, channel, direction, kind, body, status,
    channel_message_id, error_code, fail_reason, created_at, backfilled
  )
  select
    thread_id,
    'bot',
    'whatsapp',
    'out',
    'text',
    body,
    case
      when status = 'sent' then 'sent'
      when status = 'failed' then 'failed'
      when status = 'shadow' then 'shadow'
      when status = 'skipped' then 'skipped'
      when status = 'sending' then 'sending'
      else 'queued'
    end,
    coalesce(provider_wamid, 'outbox:' || id::text),
    error_code,
    case when status = 'failed' then public.whatsapp_fail_reason(error_code) else null end,
    created_at,
    true
  from to_insert
  returning id, channel_message_id
)
update public.whatsapp_outbox o
set message_id = i.id
from ins i
where o.message_id is null
  and (
    o.provider_wamid = i.channel_message_id
    or ('outbox:' || o.id::text) = i.channel_message_id
  );

-- Seed thread last_inbound_at / desk_status from identities where possible
update public.threads t
set last_inbound_at = i.last_inbound_at
from public.whatsapp_identities i
where t.whatsapp_identity_id = i.id
  and t.last_inbound_at is null
  and i.last_inbound_at is not null;

update public.threads
set desk_status = case
  when human_controlled and needs_reply then 'needs_human'
  when human_controlled then 'human_active'
  else 'bot_active'
end
where channel = 'whatsapp';

-- ---------------------------------------------------------------------------
-- Rewrite take-over: write messages + outbox in one transaction
-- ---------------------------------------------------------------------------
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
  v_message_id uuid;
  v_body text;
  v_role text;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  select ur.role into v_role
  from public.user_roles ur
  where ur.user_id = auth.uid()
    and ur.status = 'active'
    and ur.role in ('admin_super', 'admin_operations', 'admin_support', 'admin_readonly')
  order by case ur.role
    when 'admin_super' then 1
    when 'admin_operations' then 2
    when 'admin_support' then 3
    else 4
  end
  limit 1;

  if v_role = 'admin_readonly' and p_controlled and p_reply_body is not null and length(trim(p_reply_body)) > 0 then
    raise exception 'read_only';
  end if;

  update public.threads
  set human_controlled = p_controlled,
      human_controlled_at = case when p_controlled then timezone('utc', now()) else null end,
      human_controlled_by = case when p_controlled then auth.uid() else null end,
      desk_status = case
        when p_controlled then 'human_active'
        else 'bot_active'
      end,
      needs_reply = case when p_controlled then needs_reply else false end,
      updated_at = timezone('utc', now())
  where id = p_thread_id
  returning whatsapp_identity_id into v_identity;

  if v_identity is null then
    raise exception 'thread_not_found';
  end if;

  insert into public.whatsapp_admin_actions (thread_id, admin_user_id, action, meta)
  values (
    p_thread_id,
    auth.uid(),
    case when p_controlled then 'human_takeover' else 'bot_resume' end,
    jsonb_build_object('has_reply', p_reply_body is not null and length(trim(p_reply_body)) > 0)
  );

  insert into public.messages (
    thread_id, sender_role, author_admin_id, channel, direction, kind, body, status
  )
  values (
    p_thread_id,
    'system',
    auth.uid(),
    'whatsapp',
    'out',
    'system',
    case when p_controlled then 'Admin took over this thread.' else 'Bot resumed on this thread.' end,
    'sent'
  );

  v_body := left(trim(coalesce(p_reply_body, '')), 4096);

  if p_controlled and length(v_body) > 0 then
    insert into public.messages (
      thread_id, sender_role, author_admin_id, channel, direction, kind, body, status
    )
    values (
      p_thread_id, 'admin', auth.uid(), 'whatsapp', 'out', 'text', v_body, 'queued'
    )
    returning id into v_message_id;

    insert into public.whatsapp_outbox (
      identity_id, thread_id, message_id, idempotency_key, payload, status
    )
    values (
      v_identity,
      p_thread_id,
      v_message_id,
      'admin-reply:' || p_thread_id::text || ':' || extract(epoch from timezone('utc', now()))::text,
      jsonb_build_object(
        'channel', 'whatsapp',
        'kind', 'text',
        'body', v_body,
        'authorAdminId', auth.uid()
      ),
      'queued'
    )
    returning id into v_outbox_id;

    update public.threads
    set needs_reply = false,
        desk_status = 'waiting_on_buyer',
        updated_at = timezone('utc', now())
    where id = p_thread_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'outbox_id', v_outbox_id,
    'message_id', v_message_id
  );
end;
$$;

revoke all on function public.admin_whatsapp_takeover(uuid, boolean, text) from public;
grant execute on function public.admin_whatsapp_takeover(uuid, boolean, text) to authenticated;
grant execute on function public.admin_whatsapp_takeover(uuid, boolean, text) to service_role;

-- Admin reply on an already human-controlled thread
create or replace function public.admin_whatsapp_reply(
  p_thread_id uuid,
  p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_identity uuid;
  v_human boolean;
  v_outbox_id uuid;
  v_message_id uuid;
  v_body text;
  v_role text;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  select ur.role into v_role
  from public.user_roles ur
  where ur.user_id = auth.uid()
    and ur.status = 'active'
    and ur.role in ('admin_super', 'admin_operations', 'admin_support', 'admin_readonly')
  order by case ur.role
    when 'admin_super' then 1
    when 'admin_operations' then 2
    when 'admin_support' then 3
    else 4
  end
  limit 1;

  if v_role = 'admin_readonly' then
    raise exception 'read_only';
  end if;

  v_body := left(trim(coalesce(p_body, '')), 4096);
  if length(v_body) = 0 then
    raise exception 'empty_body';
  end if;

  select whatsapp_identity_id, human_controlled
  into v_identity, v_human
  from public.threads
  where id = p_thread_id;

  if v_identity is null then
    raise exception 'thread_not_found';
  end if;
  if not v_human then
    raise exception 'not_human_controlled';
  end if;

  insert into public.messages (
    thread_id, sender_role, author_admin_id, channel, direction, kind, body, status
  )
  values (
    p_thread_id, 'admin', auth.uid(), 'whatsapp', 'out', 'text', v_body, 'queued'
  )
  returning id into v_message_id;

  insert into public.whatsapp_outbox (
    identity_id, thread_id, message_id, idempotency_key, payload, status
  )
  values (
    v_identity,
    p_thread_id,
    v_message_id,
    'admin-reply:' || p_thread_id::text || ':' || extract(epoch from timezone('utc', now()))::text,
    jsonb_build_object(
      'channel', 'whatsapp',
      'kind', 'text',
      'body', v_body,
      'authorAdminId', auth.uid()
    ),
    'queued'
  )
  returning id into v_outbox_id;

  update public.threads
  set needs_reply = false,
      desk_status = 'waiting_on_buyer',
      updated_at = timezone('utc', now())
  where id = p_thread_id;

  insert into public.whatsapp_admin_actions (thread_id, admin_user_id, action, meta)
  values (
    p_thread_id,
    auth.uid(),
    'admin_reply',
    jsonb_build_object('message_id', v_message_id)
  );

  return jsonb_build_object(
    'ok', true,
    'outbox_id', v_outbox_id,
    'message_id', v_message_id
  );
end;
$$;

revoke all on function public.admin_whatsapp_reply(uuid, text) from public;
grant execute on function public.admin_whatsapp_reply(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- desk_poll: sequence-cursor deltas for Live WhatsApp
-- ---------------------------------------------------------------------------
create or replace function public.desk_poll(
  p_since_seq bigint default 0,
  p_thread_id uuid default null,
  p_thread_list_limit integer default 40
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_max_seq bigint;
  v_threads jsonb;
  v_messages jsonb;
  v_counts jsonb;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  select coalesce(max(seq), 0) into v_max_seq from public.messages;

  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.updated_at desc), '[]'::jsonb)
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
      right(regexp_replace(coalesce(wi.phone_e164, ''), '\D', '', 'g'), 4) as phone_last4,
      wi.wa_profile_name as profile_name,
      wi.last_inbound_at as identity_last_inbound_at,
      cs.state ->> 'step' as capture_step
    from public.threads th
    left join public.whatsapp_identities wi on wi.id = th.whatsapp_identity_id
    left join public.conversation_state cs on cs.thread_id = th.id
    where th.channel = 'whatsapp'
      and (
        th.desk_seq > p_since_seq
        or exists (
          select 1 from public.messages m
          where m.thread_id = th.id and m.seq > p_since_seq
        )
        or p_since_seq = 0
      )
    order by th.updated_at desc
    limit greatest(p_thread_list_limit, 1)
  ) t;

  if p_thread_id is not null then
    select coalesce(jsonb_agg(row_to_json(m)::jsonb order by m.seq asc), '[]'::jsonb)
    into v_messages
    from (
      select
        msg.id,
        msg.thread_id,
        msg.seq,
        msg.sender_role,
        msg.author_admin_id,
        msg.direction,
        msg.kind,
        left(coalesce(msg.body, ''), 4096) as body,
        msg.status,
        msg.fail_reason,
        msg.error_code,
        msg.retryable,
        msg.channel_message_id,
        msg.created_at
      from public.messages msg
      where msg.thread_id = p_thread_id
        and (p_since_seq = 0 or msg.seq > p_since_seq)
      order by msg.seq asc
      limit 200
    ) m;
  else
    v_messages := '[]'::jsonb;
  end if;

  select jsonb_build_object(
    'needsHuman', count(*) filter (where desk_status = 'needs_human' or (human_controlled and needs_reply)),
    'humanActive', count(*) filter (where human_controlled),
    'open', count(*) filter (where status = 'open')
  )
  into v_counts
  from public.threads
  where channel = 'whatsapp';

  return jsonb_build_object(
    'ok', true,
    'cursor', greatest(v_max_seq, p_since_seq),
    'threads', v_threads,
    'messages', v_messages,
    'counts', v_counts
  );
end;
$$;

revoke all on function public.desk_poll(bigint, uuid, integer) from public;
grant execute on function public.desk_poll(bigint, uuid, integer) to authenticated;

-- Load latest N messages for a thread (initial open)
create or replace function public.desk_thread_messages(
  p_thread_id uuid,
  p_limit integer default 50,
  p_before_seq bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  select coalesce(jsonb_agg(row_to_json(m)::jsonb order by m.seq asc), '[]'::jsonb)
  into v_rows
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
        left(coalesce(msg.body, ''), 4096) as body,
        msg.status,
        msg.fail_reason,
        msg.error_code,
        msg.retryable,
        msg.channel_message_id,
        msg.created_at
      from public.messages msg
      where msg.thread_id = p_thread_id
        and (p_before_seq is null or msg.seq < p_before_seq)
      order by msg.seq desc
      limit greatest(p_limit, 1)
    ) newest
    order by newest.seq asc
  ) m;

  return jsonb_build_object('ok', true, 'messages', v_rows);
end;
$$;

revoke all on function public.desk_thread_messages(uuid, integer, bigint) from public;
grant execute on function public.desk_thread_messages(uuid, integer, bigint) to authenticated;
