-- Down for 20261211000305_read_only_no_takeover.sql: the added role check comes out of the three functions.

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
    execute regexp_replace(v_sql, '-- takeover_role_check.*?end if;\s*(?=if not public\.is_admin\(\) then)', '');
  end loop;
end $$;
