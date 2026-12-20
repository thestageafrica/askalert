-- READ-ONLY. Is each runtime config key filled in? true or false only; the value is never selected.
select key,
       (value is not null and length(btrim(value)) > 0) as is_set
  from public.app_runtime_config
 where key in ('functions_base_url', 'functions_auth_bearer', 'functions_anon_key', 'cron_shared_secret')
 order by key;
