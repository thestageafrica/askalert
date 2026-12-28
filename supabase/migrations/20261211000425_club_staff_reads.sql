-- Two things the staff screens need: the pictures of one shipment, with the ones still being checked, and the pickup text and refund
-- reserve now in force, so that saving one does not wipe the other.
-- Down: supabase/rollbacks/20261211000425_club_staff_reads.down.sql

create function public.admin_club_batch_images(p_batch uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.club_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  return public.club_images_json('batch', p_batch, true);
end;
$$;
revoke all on function public.admin_club_batch_images(uuid) from public, anon;
grant execute on function public.admin_club_batch_images(uuid) to authenticated;

do $do$
declare v_def text := replace(pg_get_functiondef('public.admin_club_overview(text)'::regprocedure), chr(13), '');
begin
  if position('''join_fee_minor'', s.join_fee_minor,' in v_def) = 0 then raise exception 'admin_club_overview did not match'; end if;
  execute replace(v_def, '''join_fee_minor'', s.join_fee_minor,', '''join_fee_minor'', s.join_fee_minor, ''pickup_info'', s.pickup_info, ''refund_reserve_pct'', s.refund_reserve_pct,');
end $do$;

notify pgrst, 'reload schema';
