-- Payment pages return buyers to the one web origin. The shipped default pointed at another domain.
-- The value replaced is written to the audit log so the rollback can restore it.
alter table public.payment_provider_settings alter column redirect_base_url set default 'https://www.askalert.com';

with old as (
  select id, redirect_base_url from public.payment_provider_settings
   where redirect_base_url is distinct from 'https://www.askalert.com'
   for update
), changed as (
  update public.payment_provider_settings s set redirect_base_url = 'https://www.askalert.com'
    from old where s.id = old.id
  returning old.redirect_base_url as was
)
insert into public.audit_log (actor, action, table_name, payload)
select 'system', 'redirect_base_url_canonical', 'payment_provider_settings', jsonb_build_object('was', was) from changed;
