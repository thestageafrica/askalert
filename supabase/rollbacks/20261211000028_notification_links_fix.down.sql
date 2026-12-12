drop trigger if exists notifications_a_fix_link on public.notifications;
drop function if exists public.notifications_fix_link();
drop function if exists public.notification_fixed_link(text, jsonb);
