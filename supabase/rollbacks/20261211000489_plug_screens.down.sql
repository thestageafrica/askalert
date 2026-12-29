-- Down for 20261211000489_plug_screens.sql. 490 comes off first. Who shares their first name is lost, which reads as not shared.
drop function public.plug_invite_card(text);
drop function public.plug_share_name(boolean);
drop function public.plug_hide_banner();
drop function public.plug_seen_reward(text);
drop function public.my_plug_track(text);
drop function public.my_plug_banner(text);
drop function public.plug_steps(uuid, text);
drop table public.plug_people;
notify pgrst, 'reload schema';
