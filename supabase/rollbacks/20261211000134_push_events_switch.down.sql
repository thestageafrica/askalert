-- Rollback for migration 134: the two functions return to their migration 114 bodies and the setter goes. The setting row and its
-- audit rows are left (the audit table is append only).
drop function if exists public.set_push_events_enabled(boolean);

create or replace function public.global_switches_get()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_staged boolean;
  v_wa boolean;
  v_push boolean;
  v_email boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'staged_wording_enabled' and jsonb_typeof(value) = 'boolean'), false) into v_staged;
  select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'quiet_hours_whatsapp' and jsonb_typeof(value) = 'boolean'), true) into v_wa;
  select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'quiet_hours_push' and jsonb_typeof(value) = 'boolean'), true) into v_push;
  select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'quiet_hours_email' and jsonb_typeof(value) = 'boolean'), true) into v_email;

  return jsonb_build_object(
    'staged_wording', v_staged,
    'quiet_hours_whatsapp', v_wa,
    'quiet_hours_push', v_push,
    'quiet_hours_email', v_email
  );
end;
$$;

create or replace function public.admin_global_switch_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_out jsonb := '[]'::jsonb;
  v_key text;
  v_default boolean;
  v_value boolean;
  v_by text;
  v_at timestamptz;
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  for v_key, v_default in
    select * from (values
      ('staged_wording_enabled', false),
      ('quiet_hours_whatsapp', true),
      ('quiet_hours_push', true),
      ('quiet_hours_email', true)
    ) as t(k, d)
  loop
    select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = v_key and jsonb_typeof(value) = 'boolean'), v_default)
      into v_value;
    select coalesce(nullif(p.display_name, ''), u.email::text), a.changed_at
      into v_by, v_at
      from public.global_switch_audit a
      left join public.profiles p on p.id = a.actor
      left join auth.users u on u.id = a.actor
     where a.key = v_key
     order by a.changed_at desc
     limit 1;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'key', v_key, 'enabled', v_value, 'changed_by', v_by, 'changed_at', v_at));
    v_by := null;
    v_at := null;
  end loop;

  return v_out;
end;
$$;
