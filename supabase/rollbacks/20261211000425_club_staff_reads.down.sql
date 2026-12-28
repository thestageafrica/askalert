-- Down for 20261211000425_club_staff_reads.sql
do $do$
declare v_def text := replace(pg_get_functiondef('public.admin_club_overview(text)'::regprocedure), chr(13), '');
begin
  execute replace(v_def, ' ''pickup_info'', s.pickup_info, ''refund_reserve_pct'', s.refund_reserve_pct,', '');
end $do$;
drop function if exists public.admin_club_batch_images(uuid);

notify pgrst, 'reload schema';
