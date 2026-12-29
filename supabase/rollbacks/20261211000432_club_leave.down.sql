-- Down for 20261211000432_club_leave.sql
do $do$
declare v_def text := replace(pg_get_functiondef('public.admin_club_overview(text)'::regprocedure), chr(13), '');
begin
  execute replace(v_def, '''waiting_for_link'', public.club_waiting_for_link(p_side), ', '');
end $do$;
drop function if exists public.admin_club_left_removed(uuid);
drop function if exists public.admin_club_groups(text);
drop function if exists public.club_waiting_for_link(text);
drop trigger if exists club_member_returned on public.club_members;
drop function if exists public.club_member_returned();
drop function if exists public.club_leave(text);
drop table if exists public.club_departures;

notify pgrst, 'reload schema';
