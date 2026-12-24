-- Back to migration 184: the Assist setter without a reason, no Autopilot setter. The switch values are left as they are.
drop function if exists public.admin_get_agent_modes();
drop function if exists public.admin_set_autopilot_enabled(boolean, text);
drop function if exists public.admin_set_assist_enabled(boolean, text);
drop function if exists public.agent_mode_write(text, text, boolean, text);
drop function if exists public.admin_reason_clean(text, boolean);

create or replace function public.admin_set_assist_enabled(p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  insert into public.app_settings (key, value)
  values ('ASSIST_ENABLED', jsonb_build_object('enabled', coalesce(p_enabled, false)))
  on conflict (key) do update set value = excluded.value;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'assist_enabled', 'app_settings', null, jsonb_build_object('enabled', coalesce(p_enabled, false)));
  return jsonb_build_object('ok', true, 'enabled', coalesce(p_enabled, false));
end;
$$;
revoke all on function public.admin_set_assist_enabled(boolean) from public, anon;
grant execute on function public.admin_set_assist_enabled(boolean) to authenticated;
