-- Down for 20261211000111: Choose books as in migration 107 again.
drop function if exists public.service_buyer_accept_quote_choice(uuid, int, uuid, uuid, bigint);
alter function public.service_buyer_accept_quote_choice_pre111(uuid, int, uuid) rename to service_buyer_accept_quote_choice;
grant execute on function public.service_buyer_accept_quote_choice(uuid, int, uuid) to service_role;
drop function if exists public.service_record_quote_list(uuid, uuid[], bigint);
