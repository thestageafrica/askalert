-- Undo 547.
create or replace function public.app_limits() returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  return (select jsonb_object_agg(key, value_minor) from public.price_settings where app_reads);
end;
$function$;

create or replace function public.notification_person_quiet_hours(p_user_id uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare
  v_qh jsonb;
  v_start integer;
  v_end integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select np.quiet_hours into v_qh
    from public.notification_preferences np
   where np.user_id = p_user_id::text;

  v_start := case when v_qh is not null and (v_qh ->> 'startHour') ~ '^[0-9]{1,2}$' then (v_qh ->> 'startHour')::integer end;
  v_end := case when v_qh is not null and (v_qh ->> 'endHour') ~ '^[0-9]{1,2}$' then (v_qh ->> 'endHour')::integer end;
  if v_start is null or v_end is null or v_start > 23 or v_end > 23 then
    v_start := 21;
    v_end := 7;
  end if;
  return jsonb_build_object('startHour', v_start, 'endHour', v_end);
end;
$function$;
drop function public.quiet_hours_for(uuid);

update public.price_settings set app_reads = false where key = 'announcement_whatsapp_days';
delete from public.feature_switches where key = 'vendor_rate_cards_page';
