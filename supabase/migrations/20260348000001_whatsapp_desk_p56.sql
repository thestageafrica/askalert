-- Prompt 56: assignment, tags, resolve/reopen, internal notes, canned replies, richer desk_poll.

create extension if not exists pg_trgm;

alter table public.threads
  add column if not exists assigned_to uuid references public.profiles (id) on delete set null,
  add column if not exists tags text[] not null default '{}';

create index if not exists threads_assigned_to_idx
  on public.threads (assigned_to)
  where assigned_to is not null;

create index if not exists threads_tags_gin_idx
  on public.threads using gin (tags);

alter table public.messages
  add column if not exists is_internal boolean not null default false;

create table if not exists public.admin_thread_reads (
  thread_id uuid not null references public.threads (id) on delete cascade,
  admin_id uuid not null references public.profiles (id) on delete cascade,
  last_read_seq bigint not null default 0,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (thread_id, admin_id)
);

alter table public.admin_thread_reads enable row level security;

drop policy if exists admin_thread_reads_own on public.admin_thread_reads;
create policy admin_thread_reads_own on public.admin_thread_reads
  for all to authenticated
  using (public.is_admin() and admin_id = auth.uid())
  with check (public.is_admin() and admin_id = auth.uid());

grant select, insert, update, delete on public.admin_thread_reads to authenticated;

create table if not exists public.canned_replies (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  category text not null default 'general',
  shortcut text,
  created_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  constraint canned_replies_title_len check (char_length(title) between 1 and 120),
  constraint canned_replies_body_len check (char_length(body) between 1 and 4096),
  constraint canned_replies_shortcut_fmt check (
    shortcut is null or shortcut ~ '^/[a-z0-9_-]{1,32}$'
  )
);

create unique index if not exists canned_replies_shortcut_uidx
  on public.canned_replies (shortcut)
  where shortcut is not null;

alter table public.canned_replies enable row level security;

drop policy if exists canned_replies_admin_all on public.canned_replies;
create policy canned_replies_admin_all on public.canned_replies
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

grant select, insert, update, delete on public.canned_replies to authenticated;

insert into public.canned_replies (title, body, category, shortcut)
select v.title, v.body, v.category, v.shortcut
from (
  values
    ('Hello', 'Hello {{name}}, thanks for messaging AskAlert. How can we help with your request?', 'greeting', '/hello'),
    ('Looking into it', 'Thanks — we are looking into request {{request_ref}} and will update you here shortly.', 'status', '/looking'),
    ('Need more detail', 'Could you share a bit more detail so we can match the right vendors?', 'clarify', '/detail')
) as v(title, body, category, shortcut)
where not exists (select 1 from public.canned_replies limit 1);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.desk_assert_can_mutate()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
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
  if v_role is null then
    raise exception 'not_admin';
  end if;
  if v_role = 'admin_readonly' then
    raise exception 'read_only';
  end if;
  return v_role;
end;
$$;

revoke all on function public.desk_assert_can_mutate() from public;
grant execute on function public.desk_assert_can_mutate() to authenticated;

create or replace function public.admin_whatsapp_assign(
  p_thread_id uuid,
  p_assignee uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_assignee uuid;
begin
  perform public.desk_assert_can_mutate();
  v_assignee := coalesce(p_assignee, auth.uid());

  update public.threads
  set assigned_to = v_assignee,
      updated_at = timezone('utc', now())
  where id = p_thread_id
    and channel = 'whatsapp';

  if not found then
    raise exception 'thread_not_found';
  end if;

  insert into public.messages (
    thread_id, sender_role, author_admin_id, channel, direction, kind, body, status, is_internal
  )
  values (
    p_thread_id, 'system', auth.uid(), 'whatsapp', 'out', 'system',
    case
      when v_assignee = auth.uid() then 'Assigned to you.'
      else 'Thread reassigned.'
    end,
    'sent', false
  );

  insert into public.whatsapp_admin_actions (thread_id, admin_user_id, action, meta)
  values (p_thread_id, auth.uid(), 'assign', jsonb_build_object('assignee', v_assignee));

  perform public.admin_write_audit(
    'whatsapp_assign', 'threads', p_thread_id::text, jsonb_build_object('assignee', v_assignee)
  );

  return jsonb_build_object('ok', true, 'assigned_to', v_assignee);
end;
$$;

revoke all on function public.admin_whatsapp_assign(uuid, uuid) from public;
grant execute on function public.admin_whatsapp_assign(uuid, uuid) to authenticated;

create or replace function public.admin_whatsapp_resolve(
  p_thread_id uuid,
  p_resolved boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.desk_assert_can_mutate();

  update public.threads
  set desk_status = case when p_resolved then 'resolved' else 'human_active' end,
      needs_reply = case when p_resolved then false else needs_reply end,
      updated_at = timezone('utc', now())
  where id = p_thread_id
    and channel = 'whatsapp';

  if not found then
    raise exception 'thread_not_found';
  end if;

  insert into public.messages (
    thread_id, sender_role, author_admin_id, channel, direction, kind, body, status, is_internal
  )
  values (
    p_thread_id, 'system', auth.uid(), 'whatsapp', 'out', 'system',
    case when p_resolved then 'Marked resolved.' else 'Reopened.' end,
    'sent', false
  );

  insert into public.whatsapp_admin_actions (thread_id, admin_user_id, action, meta)
  values (
    p_thread_id, auth.uid(),
    case when p_resolved then 'resolve' else 'reopen' end,
    '{}'::jsonb
  );

  perform public.admin_write_audit(
    case when p_resolved then 'whatsapp_resolve' else 'whatsapp_reopen' end,
    'threads',
    p_thread_id::text,
    '{}'::jsonb
  );

  return jsonb_build_object('ok', true, 'resolved', p_resolved);
end;
$$;

revoke all on function public.admin_whatsapp_resolve(uuid, boolean) from public;
grant execute on function public.admin_whatsapp_resolve(uuid, boolean) to authenticated;

create or replace function public.admin_whatsapp_note(
  p_thread_id uuid,
  p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_body text;
  v_id uuid;
begin
  perform public.desk_assert_can_mutate();
  v_body := left(trim(coalesce(p_body, '')), 4096);
  if length(v_body) = 0 then
    raise exception 'empty_body';
  end if;

  if not exists (
    select 1 from public.threads where id = p_thread_id and channel = 'whatsapp'
  ) then
    raise exception 'thread_not_found';
  end if;

  insert into public.messages (
    thread_id, sender_role, author_admin_id, channel, direction, kind, body, status, is_internal
  )
  values (
    p_thread_id, 'admin', auth.uid(), 'whatsapp', 'out', 'note', v_body, 'sent', true
  )
  returning id into v_id;

  insert into public.whatsapp_admin_actions (thread_id, admin_user_id, action, meta)
  values (p_thread_id, auth.uid(), 'internal_note', jsonb_build_object('message_id', v_id));

  perform public.admin_write_audit(
    'whatsapp_note', 'messages', v_id::text, jsonb_build_object('thread_id', p_thread_id)
  );

  return jsonb_build_object('ok', true, 'message_id', v_id);
end;
$$;

revoke all on function public.admin_whatsapp_note(uuid, text) from public;
grant execute on function public.admin_whatsapp_note(uuid, text) to authenticated;

create or replace function public.admin_whatsapp_set_tags(
  p_thread_id uuid,
  p_tags text[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tags text[];
begin
  perform public.desk_assert_can_mutate();
  select coalesce(array_agg(distinct lower(trim(t))), '{}')
  into v_tags
  from unnest(coalesce(p_tags, '{}')) as t
  where length(trim(t)) > 0
    and length(trim(t)) <= 32;

  update public.threads
  set tags = coalesce(v_tags, '{}'),
      updated_at = timezone('utc', now())
  where id = p_thread_id
    and channel = 'whatsapp';

  if not found then
    raise exception 'thread_not_found';
  end if;

  insert into public.whatsapp_admin_actions (thread_id, admin_user_id, action, meta)
  values (p_thread_id, auth.uid(), 'set_tags', jsonb_build_object('tags', to_jsonb(coalesce(v_tags, '{}'))));

  perform public.admin_write_audit(
    'whatsapp_tags', 'threads', p_thread_id::text, jsonb_build_object('tags', to_jsonb(coalesce(v_tags, '{}')))
  );

  return jsonb_build_object('ok', true, 'tags', to_jsonb(coalesce(v_tags, '{}')));
end;
$$;

revoke all on function public.admin_whatsapp_set_tags(uuid, text[]) from public;
grant execute on function public.admin_whatsapp_set_tags(uuid, text[]) to authenticated;

create or replace function public.admin_whatsapp_mark_read(
  p_thread_id uuid,
  p_last_read_seq bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_seq bigint;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  if p_last_read_seq is null then
    select coalesce(max(seq), 0) into v_seq
    from public.messages
    where thread_id = p_thread_id;
  else
    v_seq := greatest(p_last_read_seq, 0);
  end if;

  insert into public.admin_thread_reads (thread_id, admin_id, last_read_seq, updated_at)
  values (p_thread_id, auth.uid(), v_seq, timezone('utc', now()))
  on conflict (thread_id, admin_id) do update
  set last_read_seq = greatest(public.admin_thread_reads.last_read_seq, excluded.last_read_seq),
      updated_at = timezone('utc', now());

  return jsonb_build_object('ok', true, 'last_read_seq', v_seq);
end;
$$;

revoke all on function public.admin_whatsapp_mark_read(uuid, bigint) from public;
grant execute on function public.admin_whatsapp_mark_read(uuid, bigint) to authenticated;

-- Reopen on new inbound after resolve (inbound processor also sets needs_reply;
-- this trigger covers any inbound message insert).
create or replace function public.threads_reopen_on_inbound()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.direction = 'in' and coalesce(new.is_internal, false) = false then
    update public.threads
    set desk_status = case
          when desk_status = 'resolved' then
            case when human_controlled then 'human_active' else 'needs_human' end
          when human_controlled then 'human_active'
          else desk_status
        end,
        needs_reply = case when human_controlled then true else needs_reply end,
        last_inbound_at = coalesce(new.created_at, timezone('utc', now())),
        updated_at = timezone('utc', now())
    where id = new.thread_id;
  end if;
  return new;
end;
$$;

drop trigger if exists threads_reopen_on_inbound_trg on public.messages;
create trigger threads_reopen_on_inbound_trg
after insert on public.messages
for each row execute function public.threads_reopen_on_inbound();

-- ---------------------------------------------------------------------------
-- desk_poll: richer queue fields + last preview + unread for current admin
-- ---------------------------------------------------------------------------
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
begin
  return public.desk_poll(p_since_seq, 0, p_thread_id, p_thread_list_limit);
end;
$$;

revoke all on function public.desk_poll(bigint, uuid, integer) from public;
grant execute on function public.desk_poll(bigint, uuid, integer) to authenticated;

-- Include is_internal on desk_thread_messages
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
  v_messages jsonb;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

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
        and (p_before_seq is null or msg.seq < p_before_seq)
      order by msg.seq desc
      limit greatest(p_limit, 1)
    ) recent
    order by recent.seq asc
  ) m;

  return jsonb_build_object('ok', true, 'messages', v_messages);
end;
$$;

revoke all on function public.desk_thread_messages(uuid, integer, bigint) from public;
grant execute on function public.desk_thread_messages(uuid, integer, bigint) to authenticated;
