-- Down for 20261211000483_plug_referrals.sql. 484 comes off first. Who invited whom is lost.
drop function public.plug_attach(uuid, public.plug_codes, text, text, uuid);
drop function public.plug_source_rank(text);
drop function public.plug_has_paid(uuid);
drop function public.plug_identity_is_new(uuid);
drop table public.plug_referrals;
notify pgrst, 'reload schema';
