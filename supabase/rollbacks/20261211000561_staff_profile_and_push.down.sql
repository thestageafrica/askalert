-- Undo 561: admin push and staff profiles. Names, job titles and push devices are lost; photos stay.

CREATE OR REPLACE FUNCTION public.my_staff_avatar()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.staff_avatar_url from public.profiles p where p.id = auth.uid() and public.is_admin();
$function$;

CREATE OR REPLACE FUNCTION public.set_my_staff_avatar(p_url text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_url text := nullif(btrim(coalesce(p_url, '')), '');
begin
  if v_uid is null or not public.is_admin() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if v_url is not null and position('/avatars/admin/' || v_uid::text || '/' in v_url) = 0 then
    raise exception 'invalid_avatar_url' using errcode = '22023';
  end if;
  update public.profiles set staff_avatar_url = v_url where id = v_uid;
  return v_url;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_person_name(p_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when p_id is null then null
              when public.has_admin_role(array['admin_finance']) and not public.is_admin()
                   and not exists (select 1 from public.user_roles r where r.user_id = p_id and r.role like 'admin\_%') then 'Hidden'
              else coalesce((select nullif(btrim(display_name), '') from public.profiles where id = p_id), 'No name') end;
$function$;

drop trigger admin_push_add on public.admin_notifications;
drop trigger admin_push_add on public.security_events;
drop policy staff_photo_add on storage.objects;
drop policy staff_photo_see on storage.objects;
drop policy staff_photo_remove on storage.objects;
drop function public.admin_push_devices_for(public.admin_push_outbox);
do $$
declare f text;
begin
  foreach f in array array['staff_devices(uuid, uuid)', 'admin_push_add()', 'admin_push_claim(integer)', 'admin_push_result(uuid, text)', 'admin_push_test(uuid)', 'is_staff_person()', 'my_staff_settings()', 'save_my_staff_profile(text, text, text)', 'save_my_staff_alerts(boolean, numeric, boolean, boolean)',
    'staff_faces()', 'admin_push_save(text, jsonb, text)', 'admin_push_remove(uuid)'] loop execute format('drop function public.%s', f); end loop;
end;
$$;
drop table public.admin_push_outbox, public.admin_push_devices, public.staff_settings;
-- The bucket staff-photos stays while it holds photos: the saved addresses still work.
delete from public.feature_switches where key = 'admin_push_enabled';

notify pgrst, 'reload schema';
