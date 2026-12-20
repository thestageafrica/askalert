-- Migration 125: every scheduled job and every function that calls an Edge Function reads the same source.
--
-- Found in production: current_setting('app.supabase_url') and current_setting('app.cron_secret') are NULL (nothing
-- ever set them), so these never reached their function:
--   cron  reconcile-stuck-payments (every 15 min)      -> process-jobs?reconcile=1
--   cron  reconcile-processing-payments (every 2 min)  -> process-jobs?reconcile_processing=1
--   function request_avatar_upload(...)  -> storage signed-URL base
-- Left exactly as they are, on purpose (scenario 177 lists them as known):
--   cron askalert-process-refunds, which has never run. Refunds stay a manual admin review for the pilot, so it is not scheduled.
--   function notify(...), which has never pushed from the database. Turning it on would push every in-app notification
--     outside the buyer drain's quiet hours and preference gate and duplicate pushes the drain sends. See
--     tools/diagnostics/notify-push-report.md for the design that has to come first.
--   function notification_send_test(text), the old test push; the browser can no longer call it (migration 130).
-- The refund job, notify and notification_send_test also call pg_net.http_post. The schema is named net, so that call fails
-- and the error is swallowed; that is part of why leaving them alone is safe today.
--
-- The jobs that work (invoke_process_jobs_cron, moderation_kick) read the table public.app_runtime_config, keys
-- functions_base_url, functions_auth_bearer (or functions_anon_key) and cron_shared_secret. This migration puts every
-- caller on that table and keeps no secret anywhere in SQL: the keys are named, the values stay in the table.
--
--   1. public.runtime_supabase_url()  base address without /functions/v1; null when not set
--   2. public.runtime_cron_secret()   the cron secret; null when not set
--   3. public.call_edge_function(path, body)  posts the way invoke_process_jobs_cron does; returns null and does
--      nothing when the table is not filled in
--   4. request_avatar_upload is rewritten from its live definition: its setting becomes the helper. Any other function that
--      reads an app.* setting and is not on the left-alone list stops the migration, so a new one cannot slip through.
--   5. the two reconcile cron jobs call call_edge_function.
-- Down: supabase/rollbacks/20261211000125_runtime_config_one_source.down.sql

create or replace function public.runtime_supabase_url()
returns text language sql stable security definer set search_path = public as $$
  select nullif(regexp_replace(rtrim(btrim(c.value), '/'), '/functions/v1$', ''), '')
    from public.app_runtime_config c where c.key = 'functions_base_url';
$$;

create or replace function public.runtime_cron_secret()
returns text language sql stable security definer set search_path = public as $$
  select nullif(btrim(c.value), '') from public.app_runtime_config c where c.key = 'cron_shared_secret';
$$;

create or replace function public.call_edge_function(p_path text, p_body jsonb default '{}'::jsonb)
returns bigint
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_base   text;
  v_secret text;
  v_bearer text;
  v_id     bigint;
begin
  select value into v_base   from public.app_runtime_config where key = 'functions_base_url';
  select value into v_secret from public.app_runtime_config where key = 'cron_shared_secret';
  select value into v_bearer from public.app_runtime_config where key = 'functions_auth_bearer';
  if v_bearer is null or length(btrim(v_bearer)) = 0 then
    select value into v_bearer from public.app_runtime_config where key = 'functions_anon_key';
  end if;
  if v_base is null or length(btrim(v_base)) = 0 or v_bearer is null or length(btrim(v_bearer)) = 0 then
    return null;
  end if;
  begin
    v_id := net.http_post(
      url     := rtrim(v_base, '/') || '/' || ltrim(p_path, '/'),
      headers := jsonb_build_object(
        'content-type', 'application/json',
        'authorization', 'Bearer ' || v_bearer,
        'apikey', v_bearer,
        'x-askalert-cron-secret', coalesce(v_secret, '')
      ),
      body    := coalesce(p_body, '{}'::jsonb)
    );
  exception when others then
    return null;
  end;
  return v_id;
end;
$$;

revoke all on function public.runtime_supabase_url() from public, anon, authenticated;
revoke all on function public.runtime_cron_secret() from public, anon, authenticated;
revoke all on function public.call_edge_function(text, jsonb) from public, anon, authenticated;
grant execute on function public.runtime_supabase_url() to service_role;
grant execute on function public.runtime_cron_secret() to service_role;
grant execute on function public.call_edge_function(text, jsonb) to service_role;

do $patch$
declare
  r     record;
  v_new text;
begin
  for r in
    select p.oid, p.proname, p.prosecdef, pg_get_functiondef(p.oid) as def
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f'
       and p.prosrc like '%current_setting(''app.%'
       and p.proname not in ('notify', 'notification_send_test')
  loop
    if not r.prosecdef then
      raise exception 'function % reads an app setting and is not security definer', r.proname;
    end if;
    v_new := regexp_replace(
      r.def,
      'perform\s+?pg_net\.http_post\(\s*?url\s*?:=\s*?rtrim\(current_setting\(''app\.supabase_url'',\s*?true\),\s*?''/''\)\s*?\|\|\s*?''/functions/v1/([a-z-]+?)''.*?body\s*?:=\s*?(.*?)\s*?\)\s*?;',
      'perform public.call_edge_function(''\1'', \2);',
      'g');
    v_new := replace(v_new, 'current_setting(''app.settings.supabase_url'', true)', 'public.runtime_supabase_url()');
    v_new := replace(v_new, 'current_setting(''app.supabase_url'', true)', 'public.runtime_supabase_url()');
    v_new := replace(v_new, 'current_setting(''app.cron_secret'', true)', 'public.runtime_cron_secret()');
    if v_new like '%current_setting(''app.%' or v_new like '%pg_net.%' then
      raise exception 'function % still reads an app setting after the rewrite', r.proname;
    end if;
    execute v_new;
  end loop;
end;
$patch$;

do $jobs$
begin
  perform cron.unschedule(jobname) from cron.job
   where jobname in ('reconcile-stuck-payments', 'reconcile-processing-payments');
  perform cron.schedule('reconcile-stuck-payments', '*/15 * * * *',
    $job$select public.call_edge_function('process-jobs?reconcile=1', '{"reconcile":true}'::jsonb);$job$);
  perform cron.schedule('reconcile-processing-payments', '*/2 * * * *',
    $job$select public.call_edge_function('process-jobs?reconcile_processing=1', '{"reconcile_processing":true}'::jsonb);$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end;
$jobs$;
