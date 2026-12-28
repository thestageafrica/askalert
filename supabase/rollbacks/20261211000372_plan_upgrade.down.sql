-- Down for 20261211000372: no upgrade credit.
drop function if exists public.buyer_apply_covered_upgrade(text, integer);
drop function if exists public.my_plan_quote(text, integer);
create or replace function public.plan_upgrade_credit(p_user uuid, p_mode text)
returns integer language sql stable security definer set search_path = public as $$
  select 0;
$$;
revoke all on function public.plan_upgrade_credit(uuid, text) from public, anon, authenticated;
notify pgrst, 'reload schema';
