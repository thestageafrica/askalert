-- Rolls back 549. It also removes who was given the permission and who was told that Export is open, so turn export_open_notice off first and do not send again after a second apply.
CREATE OR REPLACE FUNCTION public.admin_club_overview(p_side text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.club_settings;
begin
  perform public.club_staff();
  select * into s from public.club_settings where side = p_side;
  if s.side is null then
    raise exception 'side_invalid' using errcode = '22023';
  end if;
  return jsonb_build_object('headline', s.headline, 'intro', s.intro, 'join_fee_minor', s.join_fee_minor, 'pickup_info', s.pickup_info, 'hub', public.club_hub_name(), 'refund_reserve_pct', s.refund_reserve_pct,
    'members', (select count(*) from public.club_members where side = p_side),
    'waiting_for_link', public.club_waiting_for_link(p_side), 'testers', (select count(*) from public.club_testers),
    'export_interest', case when p_side = 'export' then coalesce((
       select jsonb_agg(to_jsonb(x)) from (select role, category, state, count(*) as people
         from public.club_export_interest i, unnest(i.categories) category group by 1, 2, 3 order by 4 desc, 1, 2, 3) x), '[]'::jsonb)
     else '[]'::jsonb end);
end;
$function$;

drop function public.admin_export_interest(integer,boolean);
drop function public.admin_export_interest_access();
drop function public.admin_export_open_notice(integer);
drop function public.admin_set_export_interest_access(uuid,boolean,text);
drop function public.club_export_to_tell();
drop function public.staff_has_permission(text);
drop table public.club_export_notices;
drop table public.staff_permissions;
delete from public.feature_switches where key = 'export_open_notice';
