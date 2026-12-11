-- =============================================================================
-- R6 / 135c (first part): the admin release screen's list. For each payout still to go out it
-- returns what the admin needs before pressing Release: the booking, the stage, the amount, whether
-- it is ready, waiting or frozen by an issue, and the ledger lines the payment wrote.
-- Releasing itself is admin_release_payout (already built; the same reference never pays twice).
-- Down: supabase/rollbacks/20261211000017_payout_release_queue.down.sql
-- =============================================================================
create or replace function public.admin_list_release_queue(p_state text default 'all')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mode text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select payout_release_mode into v_mode from public.booking_policy_settings where id = 'default';
  return jsonb_build_object(
    'release_mode', v_mode,
    'rows', coalesce((
      select jsonb_agg(row_json order by sort_at) from (
        select
          jsonb_build_object(
            'id', po.id, 'booking_id', po.booking_id, 'stage', po.stage, 'reference', po.reference,
            'amount_minor', po.amount_minor, 'status', po.status, 'frozen', po.frozen,
            'eligible_at', po.eligible_at, 'release_note', po.release_note,
            'failure_reason', po.failure_reason,
            'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
            'state', case
              when po.status in ('processing', 'paid') then po.status
              when po.status = 'failed' then 'failed'
              when po.frozen then 'frozen'
              when po.eligible_at is not null and po.eligible_at <= timezone('utc', now()) then 'ready'
              else 'waiting' end,
            'ledger', coalesce((
              select jsonb_agg(jsonb_build_object(
                       'account', l.account, 'debit_minor', l.debit_minor, 'credit_minor', l.credit_minor,
                       'memo', l.memo) order by l.created_at, l.id)
                from public.ledger_entries l
               where l.payment_id = po.payment_id and l.refund_id is null and l.entry_group_id is not null), '[]'::jsonb)
          ) as row_json,
          coalesce(po.eligible_at, po.created_at) as sort_at
        from public.payouts po
        left join public.vendor_profiles vp on vp.id = po.vendor_profile_id
        where po.status in ('pending', 'processing', 'failed')
          and (p_state is null or p_state = 'all'
               or (p_state = 'ready' and po.status = 'pending' and not po.frozen and po.eligible_at is not null and po.eligible_at <= timezone('utc', now()))
               or (p_state = 'frozen' and po.frozen)
               or (p_state = 'failed' and po.status = 'failed'))
        limit 200
      ) q), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_list_release_queue(text) from public, anon;
grant execute on function public.admin_list_release_queue(text) to authenticated;
