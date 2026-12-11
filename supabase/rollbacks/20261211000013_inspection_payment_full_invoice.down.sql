drop function if exists public.buyer_initiate_inspection_payment(uuid, text);
drop function if exists public.buyer_initiate_inspection_job_payment(uuid, text);
drop function if exists public.buyer_initiate_inspection_payment_legacy_route(uuid, text, text);
alter function public.buyer_initiate_inspection_payment_legacy(uuid, text) rename to buyer_initiate_inspection_payment;
alter function public.buyer_initiate_inspection_job_payment_legacy(uuid, text) rename to buyer_initiate_inspection_job_payment;
grant execute on function public.buyer_initiate_inspection_payment(uuid, text) to authenticated;
grant execute on function public.buyer_initiate_inspection_job_payment(uuid, text) to authenticated;
