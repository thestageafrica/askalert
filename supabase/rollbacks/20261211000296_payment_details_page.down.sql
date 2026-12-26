drop function if exists public.admin_mark_payment_settled(uuid, text);
drop function if exists public.admin_record_chargeback(uuid, integer, integer, text, text);
drop function if exists public.admin_record_provider_fee_returned(uuid, text);
alter function public.admin_mark_payment_settled_pre296(uuid, text) rename to admin_mark_payment_settled;
alter function public.admin_record_chargeback_pre296(uuid, integer, integer, text, text) rename to admin_record_chargeback;
alter function public.admin_record_provider_fee_returned_pre296(uuid, text) rename to admin_record_provider_fee_returned;
grant execute on function public.admin_mark_payment_settled(uuid, text) to authenticated, service_role;
grant execute on function public.admin_record_chargeback(uuid, integer, integer, text, text) to authenticated, service_role;
grant execute on function public.admin_record_provider_fee_returned(uuid, text) to authenticated, service_role;

drop function if exists public.admin_request_provider_check(uuid, text);
drop function if exists public.admin_payment_page(uuid);
drop function if exists public.admin_payment_links(text, uuid[]);
drop function if exists public.admin_search_payments(text, text, integer);
drop function if exists public.admin_payment_row(public.payments);
drop function if exists public.admin_payment_request_id(uuid);
drop function if exists public.admin_person_name(uuid);
drop function if exists public.admin_short_code(uuid);
