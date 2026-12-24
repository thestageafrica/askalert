-- =============================================================================
-- Pilot: one super-admin screen for ASSIST_ENABLED and AGENT_AUTOPILOT_ENABLED.
--  * Both setters check admin_super inside, require a short reason to turn a switch on, refuse a reason that holds a
--    contact detail, and write one audit row per change (nothing when the value does not change).
--  * admin_set_assist_enabled gains p_reason (the one-argument version is replaced, so there is no overload).
-- Down: supabase/rollbacks/20261211000212_agent_mode_switches.down.sql
-- =============================================================================

-- A reason an admin types: trimmed, short, with no phone number, email, link or handle in it. Null when empty.
create or replace function public.admin_reason_clean(p_reason text, p_required boolean)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v is null then
    if p_required then
      raise exception 'reason_required' using errcode = '22023';
    end if;
    return null;
  end if;
  if length(v) < 5 or length(v) > 200 then
    raise exception 'reason_length' using errcode = '22023';
  end if;
  if public.mask_contact_text(v) is distinct from v or v ~ '\d{7,}' then
    raise exception 'reason_has_contact' using errcode = '22023';
  end if;
  return v;
end;
$$;
revoke all on function public.admin_reason_clean(text, boolean) from public, anon, authenticated;

-- The one writer. Not callable by any client; the two setters call it after their own role check.
create or replace function public.agent_mode_write(p_key text, p_action text, p_enabled boolean, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_on boolean := coalesce(p_enabled, false);
  v_old boolean;
  v_reason text;
begin
  select coalesce((value->>'enabled')::boolean, false) into v_old from public.app_settings where key = p_key for update;
  if coalesce(v_old, false) = v_on then
    return jsonb_build_object('ok', true, 'enabled', v_on, 'changed', false);
  end if;
  v_reason := public.admin_reason_clean(p_reason, v_on);
  insert into public.app_settings (key, value)
  values (p_key, jsonb_build_object('enabled', v_on))
  on conflict (key) do update set value = excluded.value;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, p_action, 'app_settings', null, jsonb_build_object('enabled', v_on, 'reason', v_reason));
  return jsonb_build_object('ok', true, 'enabled', v_on, 'changed', true);
end;
$$;
revoke all on function public.agent_mode_write(text, text, boolean, text) from public, anon, authenticated;

drop function if exists public.admin_set_assist_enabled(boolean);
create or replace function public.admin_set_assist_enabled(p_enabled boolean, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.agent_mode_write('ASSIST_ENABLED', 'assist_enabled', p_enabled, p_reason);
end;
$$;
revoke all on function public.admin_set_assist_enabled(boolean, text) from public, anon;
grant execute on function public.admin_set_assist_enabled(boolean, text) to authenticated;

create or replace function public.admin_set_autopilot_enabled(p_enabled boolean, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.agent_mode_write('AGENT_AUTOPILOT_ENABLED', 'autopilot_enabled', p_enabled, p_reason);
end;
$$;
revoke all on function public.admin_set_autopilot_enabled(boolean, text) from public, anon;
grant execute on function public.admin_set_autopilot_enabled(boolean, text) to authenticated;

-- The screen: state, who changed it last and when. Super admin only.
create or replace function public.admin_get_agent_modes()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return (
    select jsonb_agg(jsonb_build_object(
             'key', k.key,
             'enabled', coalesce((select (s.value->>'enabled')::boolean from public.app_settings s where s.key = k.key), false),
             'changed_by', last.changed_by,
             'changed_at', last.created_at,
             'reason', last.reason) order by k.ord)
      from (values (1, 'ASSIST_ENABLED', 'assist_enabled'), (2, 'AGENT_AUTOPILOT_ENABLED', 'autopilot_enabled')) k(ord, key, action)
      left join lateral (
        select coalesce(nullif(p.display_name, ''), 'Admin') as changed_by, a.created_at, a.payload->>'reason' as reason
          from public.audit_log a
          left join public.profiles p on p.id::text = a.actor
         where a.action = k.action and a.table_name = 'app_settings'
         order by a.created_at desc
         limit 1
      ) last on true
  );
end;
$$;
revoke all on function public.admin_get_agent_modes() from public, anon;
grant execute on function public.admin_get_agent_modes() to authenticated;
