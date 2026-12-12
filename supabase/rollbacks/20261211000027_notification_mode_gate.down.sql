drop trigger if exists notifications_set_mode on public.notifications;
drop function if exists public.notifications_set_mode();
alter table public.notifications alter column mode set default 'buyer';
