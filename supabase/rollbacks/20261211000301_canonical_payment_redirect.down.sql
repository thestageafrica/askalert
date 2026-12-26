alter table public.payment_provider_settings alter column redirect_base_url set default 'https://askalert.ng';

update public.payment_provider_settings s
   set redirect_base_url = a.was
  from (select payload->>'was' as was from public.audit_log
         where action = 'redirect_base_url_canonical' and table_name = 'payment_provider_settings'
         order by created_at desc limit 1) a
 where a.was is not null;
