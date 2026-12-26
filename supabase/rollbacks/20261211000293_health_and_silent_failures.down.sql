-- Rollback of migration 293.
do $do$
begin
  perform cron.unschedule(jobname) from cron.job where jobname = 'askalert-health-tick';
exception when others then
  null;
end $do$;

do $do$
declare
  t text;
begin
  foreach t in array array['vendor_status_emails', 'buyer_update_deliveries', 'push_event_deliveries', 'whatsapp_outbox', 'vendor_wa_alerts', 'booking_wa_queue'] loop
    execute format('drop trigger if exists ops_alert_failed on public.%I', t);
  end loop;
end $do$;
drop trigger if exists ops_alert_not_queued on public.push_event_deliveries;
drop trigger if exists ops_alert_desk_email on public.desk_escalation_emails;

-- Put "null;" and "return null;" back where the alert was added.
do $do$
declare
  f record;
  v_def text;
begin
  for f in
    select p.oid, p.proname from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prolang = (select oid from pg_language where lanname = 'plpgsql')
       and p.prosrc like '%perform public.ops_alert(''' || p.proname || ''', sqlstate);%'
       and p.proname <> 'process_askalert_job_batch'
  loop
    v_def := pg_get_functiondef(f.oid);
    v_def := replace(v_def, 'perform public.ops_alert(''' || f.proname || ''', sqlstate); return null;', 'return null;');
    v_def := replace(v_def, 'perform public.ops_alert(''' || f.proname || ''', sqlstate);', 'null;');
    execute v_def;
  end loop;
end $do$;

do $do$
declare
  v_def text := pg_get_functiondef('public.desk_pending_escalation_emails()'::regprocedure);
begin
  execute replace(v_def, 'left join public.threads th on', 'join public.threads th on');
end $do$;

create or replace function public.process_askalert_job_batch(
  p_batch_size integer default 10,
  p_max_attempts integer default 5
)
returns jsonb
language plpgsql
security definer
set search_path = public, pgmq
as $$
declare
  processed integer := 0;
  dead_lettered integer := 0;
  skipped_whatsapp integer := 0;
  r record;
  attempts integer;
  job_type text;
  job_source text;
  job_result jsonb;
begin
  begin
    for r in
      select * from pgmq.read('askalert_jobs', 30, p_batch_size)
    loop
      attempts := coalesce((r.message ->> 'attempts')::integer, 0) + 1;
      job_type := coalesce(r.message ->> 'type', '');
      job_source := coalesce(r.message ->> 'source', '');
      begin
        if job_type = 'webhook_event' and job_source = 'whatsapp' then
          -- Visibility timeout holds the row; process-jobs Edge Function claims it.
          skipped_whatsapp := skipped_whatsapp + 1;
        elsif job_type = 'webhook_event' then
          perform pgmq.delete('askalert_jobs', r.msg_id);
          processed := processed + 1;
        elsif job_type in ('mission_tick', 'mission_nudge', 'mission_expire') then
          job_result := public.process_mission_job(r.message);
          if coalesce(job_result ->> 'ok', 'true') = 'true' then
            perform pgmq.delete('askalert_jobs', r.msg_id);
            processed := processed + 1;
          else
            raise exception 'mission_job_failed';
          end if;
        else
          raise exception 'unknown_job_type';
        end if;
      exception
        when others then
          if attempts >= p_max_attempts then
            insert into public.job_dead_letters (queue_name, job_id, payload, error_code, attempts)
            values ('askalert_jobs', r.msg_id, r.message, left(sqlerrm, 120), attempts);
            perform pgmq.delete('askalert_jobs', r.msg_id);
            dead_lettered := dead_lettered + 1;
          end if;
      end;
    end loop;
  exception
    when undefined_function then
      return jsonb_build_object(
        'processed', 0,
        'dead_lettered', 0,
        'skipped_whatsapp', 0,
        'warning', 'pgmq_unavailable'
      );
  end;

  return jsonb_build_object(
    'processed', processed,
    'dead_lettered', dead_lettered,
    'skipped_whatsapp', skipped_whatsapp
  );
end;
$$;

drop function if exists public.admin_set_health_settings(jsonb, text);
drop function if exists public.admin_health_overview();
drop function if exists public.health_tick();
drop function if exists public.health_rows();
drop function if exists public.health_sends(text, text, bigint, bigint, bigint, timestamptz, jsonb);
drop function if exists public.health_row(text, text, integer, integer, timestamptz, text, jsonb);
drop function if exists public.service_record_payment_mismatch(text, text);
drop function if exists public.service_record_auth_email(boolean);
drop function if exists public.service_heartbeat(text);
drop function if exists public.ops_alert_final_failure();
drop function if exists public.ops_alert(text, text);
drop table if exists public.health_states, public.health_settings, public.ops_payment_mismatches, public.ops_auth_email_hours, public.ops_heartbeats;
