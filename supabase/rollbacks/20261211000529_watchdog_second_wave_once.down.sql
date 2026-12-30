-- Rollback for 20261211000529_watchdog_second_wave_once.sql. The watchdog writes a row each minute for each stuck request again.
select public.migration_patch('529 down', 'public.watchdog_run_detectors()', array[
  $b$    if v_settings.auto_remedies_enabled and r.lifecycle in ('MATCHING', 'OUTREACH') and public.watchdog_wave_due(r.id) then
      begin
        if coalesce((public.request_run_second_wave(r.id) ->> 'delivered')::integer, 0) > 0 then
          perform public.watchdog_audit(
            'watchdog_second_wave', 'requests', r.id::text,
            'auto_remedy_lifecycle_sla', jsonb_build_object('lifecycle', r.lifecycle)
          );
          v_remedied := v_remedied + 1;
        end if;$b$,
  $a$    if v_settings.auto_remedies_enabled and r.lifecycle in ('MATCHING', 'OUTREACH') then
      begin
        perform public.request_run_second_wave(r.id);
        perform public.watchdog_audit(
          'watchdog_second_wave', 'requests', r.id::text,
          'auto_remedy_lifecycle_sla', jsonb_build_object('lifecycle', r.lifecycle)
        );
        v_remedied := v_remedied + 1;$a$]);
drop function if exists public.watchdog_wave_due(uuid);
drop table if exists public.watchdog_waves;
