-- Fix pg_cron → process-jobs: Supabase Functions gateway requires Authorization.
-- Without it, every minute returned UNAUTHORIZED_NO_AUTH_HEADER and jobs piled up.

create or replace function public.invoke_process_jobs_cron()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  base_url text;
  cron_secret text;
  auth_bearer text;
begin
  select value into base_url from public.app_runtime_config where key = 'functions_base_url';
  select value into cron_secret from public.app_runtime_config where key = 'cron_shared_secret';
  -- Prefer service role so process-jobs auth (Bearer service key) also passes.
  select value into auth_bearer from public.app_runtime_config where key = 'functions_auth_bearer';
  if auth_bearer is null or length(trim(auth_bearer)) = 0 then
    select value into auth_bearer from public.app_runtime_config where key = 'functions_anon_key';
  end if;

  if base_url is null or length(trim(base_url)) = 0 then
    return;
  end if;
  if auth_bearer is null or length(trim(auth_bearer)) = 0 then
    -- Gateway will 401 without Authorization; skip rather than spam failures.
    return;
  end if;

  perform net.http_post(
    url := rtrim(base_url, '/') || '/process-jobs',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'authorization', 'Bearer ' || auth_bearer,
      'apikey', auth_bearer,
      'x-askalert-cron-secret', coalesce(cron_secret, '')
    ),
    body := jsonb_build_object('source', 'pg_cron')
  );
end;
$$;

revoke all on function public.invoke_process_jobs_cron() from public;
grant execute on function public.invoke_process_jobs_cron() to service_role;
