-- Down for 20261211000040_chat_payment_request_flags.
drop trigger if exists zz_flag_payment_request on public.messages;
drop function if exists public.flag_payment_request();
drop function if exists public.admin_check_payment_flag(uuid, text);
drop function if exists public.admin_list_payment_flags();
drop table if exists public.chat_payment_flags;
drop function if exists public.looks_like_payment_request(text);
