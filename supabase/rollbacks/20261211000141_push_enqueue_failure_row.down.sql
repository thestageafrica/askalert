-- Rollback for migration 141.
delete from public.push_event_deliveries where user_id is null;
alter table public.push_event_deliveries drop constraint if exists push_event_deliveries_user_needed;
alter table public.push_event_deliveries alter column user_id set not null;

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
  insert into public.push_event_deliveries (user_id, mode, event_key, notification_id, throttle_minutes, ref)
  values (new.user_id::uuid, coalesce(new.mode, 'buyer'), v_key, new.id, v_throttle, v_ref)
  on conflict do nothing;
  begin
    perform public.call_edge_function('process-jobs?push_events=1', '{}'::jsonb);
  exception when others then
    null; -- the queue is drained on every process-jobs cycle anyway
  end;
  return new;
exception when others then
  return new; -- a queue problem never blocks the in-app notice
end;
$$;
