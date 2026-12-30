-- The watchdog tried the second group of vendors for every stuck request, each minute, and wrote a row in the audit log each time,
-- also when there was nobody left to ask. That was about 24,000 rows a day for 17 requests.
-- Now it tries only when a second group is waiting, at most once an hour for each request, and writes a row only when it sent something.
-- The normal timer that asks the second group is not changed.
-- Down: supabase/rollbacks/20261211000529_watchdog_second_wave_once.down.sql

create table public.watchdog_waves (
  request_id uuid primary key references public.requests (id) on delete cascade,
  tried_at timestamptz not null
);
alter table public.watchdog_waves enable row level security;
revoke all on public.watchdog_waves from anon, authenticated;
create policy watchdog_waves_service on public.watchdog_waves to service_role using (true) with check (true);

-- True when it is time to try this request, and notes the try.
create function public.watchdog_wave_due(p_request uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.request_matches m where m.request_id = p_request and m.wave = 2 and m.status = 'selected') then return false; end if;
  insert into public.watchdog_waves as w (request_id, tried_at) values (p_request, now())
  on conflict (request_id) do update set tried_at = excluded.tried_at where w.tried_at <= now() - interval '1 hour';
  return found;
end;
$$;
revoke all on function public.watchdog_wave_due(uuid) from public, anon, authenticated;

select public.migration_patch('529', 'public.watchdog_run_detectors()', array[
  $a$    if v_settings.auto_remedies_enabled and r.lifecycle in ('MATCHING', 'OUTREACH') then
      begin
        perform public.request_run_second_wave(r.id);
        perform public.watchdog_audit(
          'watchdog_second_wave', 'requests', r.id::text,
          'auto_remedy_lifecycle_sla', jsonb_build_object('lifecycle', r.lifecycle)
        );
        v_remedied := v_remedied + 1;$a$,
  $b$    if v_settings.auto_remedies_enabled and r.lifecycle in ('MATCHING', 'OUTREACH') and public.watchdog_wave_due(r.id) then
      begin
        if coalesce((public.request_run_second_wave(r.id) ->> 'delivered')::integer, 0) > 0 then
          perform public.watchdog_audit(
            'watchdog_second_wave', 'requests', r.id::text,
            'auto_remedy_lifecycle_sla', jsonb_build_object('lifecycle', r.lifecycle)
          );
          v_remedied := v_remedied + 1;
        end if;$b$]);
