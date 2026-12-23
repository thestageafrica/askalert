-- Chat push throttle and quiet-hours release.
--   * The throttle is per person, event and CONVERSATION (it was per person and event: one chat silenced every other).
--   * The 5 minutes run from the last push sent, not from when its row was queued.
--   * A message held for quiet hours covers later ones: one push when the hours end, not one per message.
--   * Turning the push quiet-hours switch off releases held pushes (migration 115 only released the buyer drain and email).
-- Grants are unchanged. Down: supabase/rollbacks/20261211000200_chat_push_per_conversation.down.sql

alter table public.push_event_deliveries add column if not exists scope_id uuid;
create index if not exists push_event_deliveries_scope_idx on public.push_event_deliveries (user_id, event_key, scope_id, status);

create or replace function public.push_event_enqueue()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text;
  v_throttle integer;
  v_ref text;
begin
  -- The buyer drain owns a notice written with a milestone; the lead fallback notice copies one that already went out.
  if new.data ? 'milestone' or new.data ? 'fallbackFrom' then
    return new;
  end if;
  if new.user_id is null or new.user_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return new;
  end if;
  select a.key, a.throttle_minutes into v_key, v_throttle
    from public.push_event_allowlist a
   where a.event_type = new.event_type and a.mode = coalesce(new.mode, 'buyer');
  if not found then
    return new;
  end if;
  v_ref := case when new.dedupe_key like 'payment.%:%' then split_part(new.dedupe_key, ':', 2) end;
  insert into public.push_event_deliveries (user_id, mode, event_key, notification_id, throttle_minutes, ref, scope_id)
  values (new.user_id::uuid, coalesce(new.mode, 'buyer'), v_key, new.id, v_throttle, v_ref,
          case when new.event_type = 'chat_message' and new.data->>'conversation_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
               then (new.data->>'conversation_id')::uuid end)
  on conflict do nothing;
  begin
    perform public.call_edge_function('process-jobs?push_events=1', '{}'::jsonb);
  exception when others then
    null; -- the queue is drained on every process-jobs cycle anyway
  end;
  return new;
exception when others then
  -- A queue problem never blocks the in-app notice. The failure is recorded as one row: the event key, the mode, a reason code and
  -- a timestamp. No person, no notice, no text. If recording fails too, that is swallowed as well.
  begin
    insert into public.push_event_deliveries (user_id, mode, event_key, status, reason)
    values (null, case when new.mode = 'vendor' then 'vendor' else 'buyer' end, coalesce(v_key, 'unknown'), 'not_attempted', 'enqueue_failed');
  exception when others then
    null;
  end;
  return new;
end;
$$;

create or replace function public.claim_push_event_deliveries(p_limit integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  with picked as (
    select d.id
      from public.push_event_deliveries d
     where d.status = 'queued'
       and (d.not_before is null or d.not_before <= timezone('utc', now())
            -- The admin switched quiet hours for push off: a row held for them is due a minute after it was held.
            or (d.reason = 'quiet_hours' and d.updated_at <= timezone('utc', now()) - interval '60 seconds'
                and exists (select 1 from public.app_settings s where s.key = 'quiet_hours_push' and s.value = 'false'::jsonb)))
       and (d.claimed_at is null or d.claimed_at < timezone('utc', now()) - interval '5 minutes')
     order by d.created_at asc
     limit greatest(1, least(coalesce(p_limit, 20), 50))
     for update skip locked
  ),
  marked as (
    update public.push_event_deliveries d
       set claimed_at = timezone('utc', now()),
           attempt_count = d.attempt_count + 1,
           updated_at = timezone('utc', now())
      from picked
     where d.id = picked.id
     returning d.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', m.id,
      'user_id', m.user_id,
      'mode', m.mode,
      'event_key', m.event_key,
      'notification_id', m.notification_id,
      'attempt_count', m.attempt_count,
      'created_at', m.created_at,
      'quiet_hours', public.notification_person_quiet_hours(m.user_id),
      -- One push per person, event key and conversation in its window. The window runs from the last push actually SENT;
      -- skipped rows never renew it. An earlier row still waiting (held for quiet hours, or retrying) covers this one.
      'throttled', m.throttle_minutes > 0 and exists (
        select 1 from public.push_event_deliveries x
         where x.user_id = m.user_id and x.event_key = m.event_key and x.id <> m.id
           and x.scope_id is not distinct from m.scope_id
           and (
             (x.status = 'sent' and x.updated_at > timezone('utc', now()) - make_interval(mins => m.throttle_minutes))
             or (x.status = 'queued' and (x.created_at, x.id::text) < (m.created_at, m.id::text)
                 and x.created_at > timezone('utc', now()) - interval '12 hours')
           ))
    ) order by m.created_at), '[]'::jsonb)
    into v_rows
    from marked m;
  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

notify pgrst, 'reload schema';
