-- Down for 20261211000375.
drop function if exists public.admin_plan_summary();
drop function if exists public.admin_adjust_credit(uuid, text, integer, text);
drop function if exists public.admin_end_plan(uuid, text, text);
drop function if exists public.admin_extend_plan(uuid, text, integer, text);
drop function if exists public.admin_user_plan(uuid, text);
do $do$
declare f record;
begin
  for f in select p.proname, pg_get_function_identity_arguments(p.oid) as ids from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('admin_grant_credits_pre375', 'admin_revoke_credits_pre375', 'admin_void_credits_pre375', 'admin_revoke_plan_pre375')
  loop
    execute format('drop function public.%I(%s)', replace(f.proname, '_pre375', ''), f.ids);
    execute format('alter function public.%I(%s) rename to %I', f.proname, f.ids, replace(f.proname, '_pre375', ''));
    execute format('grant execute on function public.%I(%s) to authenticated, service_role', replace(f.proname, '_pre375', ''), f.ids);
  end loop;
end $do$;
create or replace function public.admin_wallet_ledger(p_user_id uuid, p_mode text, p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'mode_invalid' using errcode = '22023';
  end if;
  perform public.staff_read_record('wallet_ledger', p_user_id);
  return jsonb_build_object(
    'balance_minor', coalesce((select balance_minor from public.credit_wallets where user_id = p_user_id and mode = p_mode), 0),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at desc)
        from (select l.id, l.entry_type, l.amount_credits, l.balance_after, l.reason, l.created_at
                from public.credit_ledger l
               where l.user_id = p_user_id and l.mode = p_mode
               order by l.created_at desc
               limit least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_wallet_ledger(uuid, text, integer) from public, anon;
grant execute on function public.admin_wallet_ledger(uuid, text, integer) to authenticated, service_role;

notify pgrst, 'reload schema';
drop function if exists public.plan_staff_log(text, uuid, jsonb);
drop function if exists public.plan_staff_gate(text);
notify pgrst, 'reload schema';
