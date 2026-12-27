-- =============================================================================
-- 309: when a hold on a chat ends, it ends on the WhatsApp desk and in the app chat.
--
-- "Resume bot" cleared only the WhatsApp thread, so the app chat could stay "taken over" with nobody
-- answering. Every way a hold ends now goes through one rule, in the same transaction:
--   desk Resume bot, chat hand-back, the 12 hour timeout, and START / menu / restart.
-- The autopilot take-over now holds the buyer's WhatsApp thread too, so the desk shows it.
-- Chats already stuck are handed back once; no message is sent to anyone.
-- Down: supabase/rollbacks/20261211000309_hand_back_both_sides.down.sql
-- =============================================================================

-- The WhatsApp threads that stand for an app chat: bound to it or to the buyer's chat for the same
-- request, or belonging to the buyer of such a chat.
create or replace function public.chat_hold_threads(p_conversation_id uuid)
returns setof uuid
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and auth.uid() is not null and not public.is_admin() and pg_trigger_depth() = 0 then
    raise exception 'not_admin' using errcode = '42501';
  end if;
  return query
  with chats as (
    select c.id, c.kind from public.conversations c where c.id = p_conversation_id
    union
    select o.id, o.kind from public.conversations c
      join public.conversations o on o.request_id = c.request_id and o.kind = 'buyer_concierge'
     where c.id = p_conversation_id
  )
  select cb.thread_id from public.channel_bindings cb
    join chats on chats.id = cb.conversation_id
   where cb.channel = 'whatsapp' and cb.thread_id is not null
  union
  select t.id from chats
    join public.conversation_participants cp on cp.conversation_id = chats.id and cp.whatsapp_identity_id is not null
    join public.threads t on t.whatsapp_identity_id = cp.whatsapp_identity_id and t.channel = 'whatsapp' and t.status = 'open'
   where chats.kind = 'buyer_concierge';
end;
$$;
revoke all on function public.chat_hold_threads(uuid) from public, anon, authenticated;

-- Hand back every app chat of this thread that no held thread still stands for.
create or replace function public.end_chat_hold(p_thread_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[];
begin
  if pg_trigger_depth() = 0 then
    raise exception 'trigger_only' using errcode = '42501';
  end if;
  select coalesce(array_agg(c.id), '{}') into v_ids
    from public.conversations c
   where c.status = 'taken_over'
     and p_thread_id in (select public.chat_hold_threads(c.id))
     and not exists (select 1 from public.threads t
                      where t.id in (select public.chat_hold_threads(c.id)) and t.human_controlled);
  update public.conversations
     set status = 'open', taken_over_by = null, taken_over_at = null, updated_at = timezone('utc', now())
   where id = any(v_ids);
  update public.autopilot_runs
     set control_state = 'STOPPED', stop_reason = 'admin_handback', stopped_at = timezone('utc', now())
   where control_state = 'ADMIN_CONTROLLED'
     and request_id in (select c.request_id from public.conversations c where c.id = any(v_ids));
  return cardinality(v_ids);
end;
$$;
revoke all on function public.end_chat_hold(uuid) from public, anon, authenticated;

create or replace function public.threads_end_chat_hold()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.end_chat_hold(new.id);
  return null;
end;
$$;
revoke all on function public.threads_end_chat_hold() from public, anon, authenticated;
drop trigger if exists threads_end_chat_hold on public.threads;
create trigger threads_end_chat_hold after update of human_controlled on public.threads
for each row when (old.human_controlled and not new.human_controlled)
execute function public.threads_end_chat_hold();

-- Resume bot pressed by staff also counts when the thread itself was not marked held.
create or replace function public.bot_resume_end_chat_hold()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.end_chat_hold(new.thread_id);
  return null;
end;
$$;
revoke all on function public.bot_resume_end_chat_hold() from public, anon, authenticated;
drop trigger if exists whatsapp_bot_resume_end_chat_hold on public.whatsapp_admin_actions;
create trigger whatsapp_bot_resume_end_chat_hold after insert on public.whatsapp_admin_actions
for each row when (new.action = 'bot_resume' and new.admin_user_id is not null)
execute function public.bot_resume_end_chat_hold();

do $$
declare
  r record;
  v_def text;
begin
  for r in select * from (values
    -- Chat hand-back clears every thread that stands for the chat, not only the first bound one.
    ('public.conversation_handback(uuid)',
     $o$v_thread := public.conversation_whatsapp_thread_id(p_conversation_id);$o$,
     $n$v_thread := public.conversation_whatsapp_thread_id(p_conversation_id);
  -- handback_all_threads
  update public.threads
     set human_controlled = false, human_controlled_at = null, human_controlled_by = null,
         desk_status = 'bot_active', updated_at = timezone('utc', now())
   where id in (select public.chat_hold_threads(p_conversation_id)) and human_controlled;$n$),
    ('public.admin_autopilot_takeover(uuid)',
     $o$-- Notify buyer via fanout when available.$o$,
     $n$-- autopilot_holds_thread
  update public.threads
     set human_controlled = true, human_controlled_at = timezone('utc', now()), human_controlled_by = auth.uid(),
         desk_status = 'human_active', updated_at = timezone('utc', now())
   where id in (select public.chat_hold_threads(c.id) from public.conversations c
                 where c.request_id = p_request_id and c.kind = 'buyer_concierge');

  -- Notify buyer via fanout when available.$n$)
  ) as t(fn, old, new) loop
    v_def := pg_get_functiondef(r.fn::regprocedure);
    if position(r.old in v_def) = 0 then
      raise exception 'hand_back_patch_failed: %', r.fn;
    end if;
    execute replace(v_def, r.old, r.new);
  end loop;
end $$;

-- One-time repair. Staff are told about a buyer who wrote during the stuck hold and got no answer;
-- nothing is sent to anyone.
do $$
declare
  c record;
  v_thread uuid;
  v_repaired integer := 0;
  v_waiting integer := 0;
begin
  for c in
    select x.id, x.taken_over_at from public.conversations x
     where x.status = 'taken_over'
       and exists (select 1 from public.chat_hold_threads(x.id))
       and not exists (select 1 from public.threads t
                        where t.id in (select public.chat_hold_threads(x.id)) and t.human_controlled)
  loop
    update public.conversations
       set status = 'open', taken_over_by = null, taken_over_at = null, updated_at = timezone('utc', now())
     where id = c.id;
    v_repaired := v_repaired + 1;

    if exists (
      select 1 from public.messages m
       where m.conversation_id = c.id and m.sender_role = 'buyer'
         and m.created_at >= coalesce(c.taken_over_at, '-infinity'::timestamptz)
         and not exists (select 1 from public.messages a
                          where a.conversation_id = c.id and a.sender_role in ('admin', 'agent', 'bot')
                            and a.kind <> 'system' and a.created_at > m.created_at)
    ) then
      v_waiting := v_waiting + 1;
      select t.id into v_thread from public.threads t
       where t.id in (select public.chat_hold_threads(c.id)) order by t.updated_at desc limit 1;
      -- The desk's attention count and list read these two columns.
      update public.threads
         set desk_status = 'needs_human', needs_reply = true, updated_at = timezone('utc', now())
       where id = v_thread;
      insert into public.admin_notifications (type, severity, title, body, entity_type, entity_id, deep_link, dedupe_key, audience)
      values ('inbound_waiting', 'warn', 'A buyer is waiting for a reply',
              'A chat was stuck as taken over. Please answer the buyer.', 'thread', v_thread::text, '/whatsapp/',
              'stuck-takeover:' || v_thread::text, 'all')
      on conflict (dedupe_key) do nothing;
    end if;
  end loop;
  raise notice 'stuck takeovers repaired: %, waiting for a reply: %', v_repaired, v_waiting;
end $$;
