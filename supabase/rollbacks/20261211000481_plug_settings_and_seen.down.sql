-- Down for 20261211000481_plug_settings_and_seen.sql. 482 comes off first. The seen list is lost: it is built again from the verified numbers.
drop trigger plug_remember_verified on public.verified_phones;
drop trigger plug_remember_user_id on public.whatsapp_identities;
drop function public.plug_remember_verified();
drop function public.plug_seen_add(text, text, uuid, timestamptz);
drop function public.plug_hash(text, text);
drop table public.plug_invitee_identity_seen;
drop table public.plug_secrets;
delete from public.price_settings where grp = 'plug';
delete from public.feature_switches where key in ('plug_enabled', 'plug_referral_code_field');
notify pgrst, 'reload schema';
