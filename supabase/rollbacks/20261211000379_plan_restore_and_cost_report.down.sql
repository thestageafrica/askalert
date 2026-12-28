-- Undo 20261211000379_plan_restore_and_cost_report.sql
drop function if exists public.admin_restore_plan_version(text, integer, integer, text);
drop function if exists public.admin_plan_versions();
drop trigger if exists plan_versions_keep_price on public.plan_versions;
drop function if exists public.plan_version_keep_price();
drop function if exists public.plan_version_price(public.plan_versions);
alter table public.plan_versions drop column if exists charged_minor;
drop trigger if exists whatsapp_outbox_count_sent on public.whatsapp_outbox;
drop function if exists public.admin_request_cost_report(text);
drop function if exists public.whatsapp_count_sent();
drop function if exists public.whatsapp_message_request(jsonb, uuid);
drop table if exists public.whatsapp_sent_counts;
drop function if exists public.admin_wallet_mismatches();
create or replace function public.admin_wallet_mismatches()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', w.user_id, 'mode', w.mode, 'balance_minor', w.balance_minor, 'ledger_minor', coalesce(l.total, 0)))
      from public.credit_wallets w
      left join (select user_id, mode, sum(case when entry_type in ('spend', 'expire', 'void') then -amount_credits else amount_credits end) as total
                   from public.credit_ledger group by user_id, mode) l using (user_id, mode)
     where w.balance_minor <> coalesce(l.total, 0)), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_wallet_mismatches() from public, anon;
grant execute on function public.admin_wallet_mismatches() to authenticated, service_role;

notify pgrst, 'reload schema';
