-- Down for 20261211000431_club_group_links.sql
drop function if exists public.admin_club_group_link(uuid);
drop function if exists public.admin_save_club_group(uuid, text, text, text, text, text);
drop function if exists public.club_whatsapp_in_window(uuid, text, text, text);
drop function if exists public.club_group_link_for_send(uuid, text);
drop function if exists public.my_club_group(text);

notify pgrst, 'reload schema';
