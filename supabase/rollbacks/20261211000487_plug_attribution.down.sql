-- Down for 20261211000487_plug_attribution.sql. 488 comes off first. New accounts no longer get a referrer.
drop trigger on_auth_user_plug on auth.users;
drop function public.admin_plug_change_referrer(uuid, text, text);
drop function public.plug_late_entry(uuid, text);
drop function public.my_plug_entry();
drop function public.my_plug_claim(uuid);
drop function public.plug_sign_up();
drop function public.plug_claim(uuid, uuid);
drop function public.plug_ticket(text, uuid, text, text);
drop function public.plug_link_code(uuid);
drop function public.plug_link_open(text, uuid);
drop function public.plug_offer();
drop function public.plug_try(text[], text);
drop function public.plug_service_only();
drop function public.plug_field_on();
drop table public.plug_tries;
notify pgrst, 'reload schema';
