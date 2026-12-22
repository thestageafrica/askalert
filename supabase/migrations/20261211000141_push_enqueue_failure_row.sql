-- Migration 141: when the push enqueue trigger swallows an error it now records one delivery row.
-- Row: status not_attempted, reason enqueue_failed, event key (or 'unknown'), mode, created_at. No person (user_id is null), no notice
-- id, no text. If that insert fails as well, it is swallowed too: the notice and the payment always go through.
-- user_id on push_event_deliveries becomes nullable for this one kind of row; queued rows always carry it.
-- Down: supabase/rollbacks/20261211000141_push_enqueue_failure_row.down.sql

alter table public.push_event_deliveries alter column user_id drop not null;
alter table public.push_event_deliveries add constraint push_event_deliveries_user_needed
  check (user_id is not null or reason = 'enqueue_failed');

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
