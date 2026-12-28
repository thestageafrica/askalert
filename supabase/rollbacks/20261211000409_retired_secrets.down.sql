-- Undoes 20261211000409_retired_secrets.sql.
drop function public.service_report_retired_secrets(text[]);
drop table public.ops_retired_secrets;
notify pgrst, 'reload schema';
