-- Migration 134: the push kill switch, push_events_enabled (default on).
--
-- Same pattern as the quiet hours switches (migrations 114 and 115): a value in app_settings, one writer that adds an audit row
-- (global_switch_write), one setter that checks for a super admin on the server, and the status shown on the admin settings page.
-- ON (the default, today's behaviour): every push goes through the shared gate as normal.
-- OFF: the gate stops every push except the locked ones (payment due, account and security notices); the test push is a separate
-- function and still sends. In-app notices are never affected. Rows already waiting are not rewritten; the gate skips them with
-- the reason push_events_off when it next reads them.
-- global_switches_get and admin_global_switch_status are the migration 114 functions with one more key. Nothing else changed.
-- Down: supabase/rollbacks/20261211000134_push_events_switch.down.sql

insert into public.app_settings (key, value) values ('push_events_enabled', 'true'::jsonb) on conflict (key) do nothing;

create or replace function public.set_push_events_enabled(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_enabled is null then
    raise exception 'invalid_value' using errcode = '22023';
  end if;
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  perform public.global_switch_write('push_events_enabled', p_enabled);
end;
$$;
revoke all on function public.set_push_events_enabled(boolean) from public, anon;
grant execute on function public.set_push_events_enabled(boolean) to authenticated;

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
  v_events boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'staged_wording_enabled' and jsonb_typeof(value) = 'boolean'), false) into v_staged;
  select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'quiet_hours_whatsapp' and jsonb_typeof(value) = 'boolean'), true) into v_wa;
  select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'quiet_hours_push' and jsonb_typeof(value) = 'boolean'), true) into v_push;
  select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'quiet_hours_email' and jsonb_typeof(value) = 'boolean'), true) into v_email;

  select coalesce((select (value #>> '{}')::boolean from public.app_settings where key = 'push_events_enabled' and jsonb_typeof(value) = 'boolean'), true) into v_events;

  return jsonb_build_object(
    'staged_wording', v_staged,
    'quiet_hours_whatsapp', v_wa,
    'quiet_hours_push', v_push,
    'quiet_hours_email', v_email,
    'push_events_enabled', v_events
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
      ('quiet_hours_email', true),
      ('push_events_enabled', true)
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
