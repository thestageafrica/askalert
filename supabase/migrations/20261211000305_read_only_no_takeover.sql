-- =============================================================================
-- 305: a read-only admin cannot take over or hand back a chat.
--
-- admin_whatsapp_takeover (take over and hand back) refused read-only admins only when a reply was typed,
-- and the chat and autopilot take-overs accepted any admin. All three now need a role that may act.
-- conversation_handback is not granted to signed-in users, so there is nothing to block there.
-- Down: supabase/rollbacks/20261211000305_read_only_no_takeover.down.sql
-- =============================================================================

do $$
declare
  f text;
  v_sql text;
begin
  foreach f in array array[
    'public.admin_whatsapp_takeover(uuid, boolean, text)',
    'public.conversation_takeover(uuid)',
    'public.admin_autopilot_takeover(uuid)'
  ] loop
    v_sql := pg_get_functiondef(f::regprocedure);
    continue when position('takeover_role_check' in v_sql) > 0;
    if position('if not public.is_admin() then' in v_sql) = 0 then
      raise exception 'takeover_patch_failed: %', f;
    end if;
    execute replace(v_sql, 'if not public.is_admin() then',
      '-- takeover_role_check
  if public.is_admin() and not public.has_admin_role(array[''admin_super'', ''admin_operations'', ''admin_support'']) then
    raise exception ''read_only'' using errcode = ''42501'';
  end if;
  if not public.is_admin() then');
  end loop;
end $$;
