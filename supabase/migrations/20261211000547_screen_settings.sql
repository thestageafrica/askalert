-- 547: the app can read two rules it talks about, so no screen types them in: the person's quiet hours, and how often an offer may go out on WhatsApp.
-- It also adds the switch for the old "Rate cards" page (off). Nothing here changes what is sent, when, or any money.

insert into public.feature_switches (key, enabled, reason) values ('vendor_rate_cards_page', false, 'Built off (H14)') on conflict (key) do nothing;
update public.price_settings set app_reads = true where key = 'announcement_whatsapp_days';

-- One place for the hours: the sender and the app read the same ones.
create or replace function public.quiet_hours_for(p_user_id uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare
  v_qh jsonb;
  v_start integer;
  v_end integer;
begin
  select np.quiet_hours into v_qh from public.notification_preferences np where np.user_id = p_user_id::text;
  v_start := case when v_qh is not null and (v_qh ->> 'startHour') ~ '^[0-9]{1,2}$' then (v_qh ->> 'startHour')::integer end;
  v_end := case when v_qh is not null and (v_qh ->> 'endHour') ~ '^[0-9]{1,2}$' then (v_qh ->> 'endHour')::integer end;
  if v_start is null or v_end is null or v_start > 23 or v_end > 23 then
    v_start := 21;
    v_end := 7;
  end if;
  return jsonb_build_object('startHour', v_start, 'endHour', v_end);
end;
$function$;
revoke all on function public.quiet_hours_for(uuid) from public, anon, authenticated;

create or replace function public.notification_person_quiet_hours(p_user_id uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return public.quiet_hours_for(p_user_id);
end;
$function$;

create or replace function public.app_limits() returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_quiet jsonb;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  v_quiet := public.quiet_hours_for(auth.uid());
  return (select jsonb_object_agg(key, value_minor) from public.price_settings where app_reads)
    || jsonb_build_object('quiet_start_hour', v_quiet -> 'startHour', 'quiet_end_hour', v_quiet -> 'endHour',
      -- 1 while at least one channel keeps quiet hours. Each has its own switch in Admin, on unless switched off.
      'quiet_hours_on', (select case when count(*) < 3 then 1 else 0 end from public.app_settings s
                          where s.key in ('quiet_hours_whatsapp', 'quiet_hours_push', 'quiet_hours_email') and s.value = 'false'::jsonb));
end;
$function$;
