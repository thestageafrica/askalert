-- Rollback for 20261211000052_request_under_review.sql
drop function if exists public.buyer_get_request(uuid);
alter function public.buyer_get_request_base(uuid) rename to buyer_get_request;
grant execute on function public.buyer_get_request(uuid) to authenticated;
drop function if exists public.buyer_list_requests();
alter function public.buyer_list_requests_base() rename to buyer_list_requests;
grant execute on function public.buyer_list_requests() to authenticated;
drop function if exists public.request_has_open_dispute(uuid);
