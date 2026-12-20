-- Rollback for migration 125: puts the two reconcile jobs and request_avatar_upload back as they were (reading app.* settings,
-- which are not set in production), then drops the helpers. notify, notification_send_test and the refund job were never changed.
do $patch$
declare
  r     record;
  v_new text;
begin
  for r in
    select p.oid, pg_get_functiondef(p.oid) as def
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f'
       and (p.prosrc like '%public.call_edge_function(%' or p.prosrc like '%public.runtime_supabase_url()%'
            or p.prosrc like '%public.runtime_cron_secret()%')
       and p.proname not in ('call_edge_function', 'runtime_supabase_url', 'runtime_cron_secret')
  loop
    v_new := regexp_replace(
      r.def,
      'perform public\.call_edge_function\(''([a-z-]+?)'', (.*?)\);',
      'perform pg_net.http_post(url := rtrim(current_setting(''app.supabase_url'', true), ''/'') || ''/functions/v1/\1'', headers := jsonb_build_object(''content-type'', ''application/json'', ''x-askalert-cron-secret'', coalesce(current_setting(''app.cron_secret'', true), '''')), body := \2);',
      'g');
    v_new := replace(v_new, 'public.runtime_supabase_url()', 'current_setting(''app.supabase_url'', true)');
    v_new := replace(v_new, 'public.runtime_cron_secret()', 'current_setting(''app.cron_secret'', true)');
    execute v_new;
  end loop;
end;
$patch$;

do $jobs$
begin
  perform cron.unschedule(jobname) from cron.job
   where jobname in ('reconcile-stuck-payments', 'reconcile-processing-payments');
  perform cron.schedule('reconcile-stuck-payments', '*/15 * * * *', $job$
    select net.http_post(url := current_setting('app.supabase_url') || '/functions/v1/process-jobs?reconcile=1',
      headers := jsonb_build_object('content-type', 'application/json', 'x-askalert-cron-secret', current_setting('app.cron_secret')),
      body := '{"reconcile":true}'::jsonb);$job$);
  perform cron.schedule('reconcile-processing-payments', '*/2 * * * *', $job$
    select net.http_post(url := current_setting('app.supabase_url') || '/functions/v1/process-jobs?reconcile_processing=1',
      headers := jsonb_build_object('content-type', 'application/json', 'x-askalert-cron-secret', current_setting('app.cron_secret', true)),
      body := '{"reconcile_processing":true}'::jsonb) from (select 1) t where current_setting('app.supabase_url', true) is not null;$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end;
$jobs$;

drop function if exists public.call_edge_function(text, jsonb);
drop function if exists public.runtime_cron_secret();
drop function if exists public.runtime_supabase_url();
