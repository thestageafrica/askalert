-- Down for 20261211000371: the invoice and confirmation functions of migration 351 come back.
drop function if exists public.create_payment_invoice(text, jsonb, text);
alter function public.create_payment_invoice_pre371(text, jsonb, text) rename to create_payment_invoice;
revoke all on function public.create_payment_invoice(text, jsonb, text) from public, anon;
grant execute on function public.create_payment_invoice(text, jsonb, text) to authenticated, service_role;
drop function if exists public.service_confirm_plan_payment(uuid);
alter function public.service_confirm_plan_payment_pre371(uuid) rename to service_confirm_plan_payment;
grant execute on function public.service_confirm_plan_payment(uuid) to service_role;
drop function if exists public.plan_quote(uuid, text, integer);
drop function if exists public.plan_upgrade_credit(uuid, text);
notify pgrst, 'reload schema';
