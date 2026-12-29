-- Down for 20261211000488_plug_whatsapp_join.sql. 489 comes off first. The cleared plain-text codes do not come back.
drop trigger plug_take_join on public.whatsapp_identities;
drop function public.plug_take_join();
drop function public.plug_join_from_whatsapp(uuid, text);
notify pgrst, 'reload schema';
