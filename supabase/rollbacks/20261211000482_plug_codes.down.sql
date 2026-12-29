-- Down for 20261211000482_plug_codes.sql. 483 comes off first. Every code stops working.
drop trigger profiles_plug_deleted on public.profiles;
drop function public.plug_account_deleted();
drop function public.plug_set_track(text);
drop function public.plug_regenerate_code(text);
drop function public.my_plug_code(text);
drop function public.plug_code_json(public.plug_codes);
drop function public.plug_caller(text);
drop function public.plug_code_make(uuid, text);
drop function public.plug_code_find(text);
drop function public.plug_code_text(uuid);
drop function public.plug_code_clean(text);
drop table public.plug_codes;
notify pgrst, 'reload schema';
