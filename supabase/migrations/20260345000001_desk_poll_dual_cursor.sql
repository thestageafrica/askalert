-- Prompt 55 fix: separate message seq cursor from thread desk_seq cursor.
-- Mixing them made thread list updates invisible after the first poll
-- (desk_seq is small; message seq is a large global sequence).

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
        p_since_thread_seq = 0
        or th.desk_seq > p_since_thread_seq
        or exists (
          select 1 from public.messages m
          where m.thread_id = th.id
            and m.seq > p_since_message_seq
        )
      )
    order by
      case when th.needs_reply or th.desk_status = 'needs_human' then 0 else 1 end,
      th.updated_at desc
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
        and (p_since_message_seq = 0 or msg.seq > p_since_message_seq)
      order by msg.seq asc
      limit 200
    ) m;
  else
    v_messages := '[]'::jsonb;
  end if;

  select jsonb_build_object(
    'needsHuman', count(*) filter (
      where desk_status = 'needs_human' or (human_controlled and needs_reply)
    ),
    'humanActive', count(*) filter (where human_controlled),
    'open', count(*) filter (where status = 'open')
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

-- Keep old 3-arg signature working during rollout (maps to dual cursor with thread_seq=0 full list on first)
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
