-- =============================================================================
-- Migration 290: (A) provider settlements are one row per buyer payment, about Flutterwave's money only;
-- (B) the staff ids on a payout can no longer be selected by a signed-in user.
-- Down: supabase/rollbacks/20261211000290_provider_settlements_and_staff_ids.down.sql
-- =============================================================================

-- Column grants replace the table grant. A column added later is not readable until it is granted.
revoke select on public.payouts from authenticated, anon;
do $do$
declare
  v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'payouts'
     and column_name not in ('released_by', 'reviewed_by', 'manual_paid_by', 'fee_override_by', 'handled_by');
  execute format('grant select (%s) on public.payouts to authenticated', v_cols);
end $do$;

-- Admins read them here.
create or replace function public.admin_payout_staff(p_ids uuid[])
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_object_agg(o.id, jsonb_build_object('released_by', o.released_by, 'reviewed_by', o.reviewed_by,
             'manual_paid_by', o.manual_paid_by, 'fee_override_by', o.fee_override_by, 'handled_by', o.handled_by))
      from public.payouts o where o.id = any(p_ids)), '{}'::jsonb);
end;
$$;
revoke all on function public.admin_payout_staff(uuid[]) from public, anon;
grant execute on function public.admin_payout_staff(uuid[]) to authenticated, service_role;

-- What Flutterwave owes AskAlert, per buyer payment that funds a vendor payout. --------------------
create or replace function public.admin_provider_settlements(p_state text default 'attention')
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  s public.booking_policy_settings;
  v_late timestamptz;
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into s from public.booking_policy_settings where id = 'default';
  v_late := timezone('utc', now()) - make_interval(days => s.payout_settle_after_days);
  with po as (
    select o.*, public.payout_is_split(o.id) as split
      from public.payouts o where o.status <> 'cancelled' and o.payment_id is not null
  ), grouped as (
    -- A split payout is settled on its own; otherwise all payouts of a payment share one row.
    select po.payment_id, po.split, case when po.split then po.id end as own_id,
           (array_agg(po.id order by po.created_at))[1] as payout_id,
           coalesce(bool_or(po.status = 'paid' and po.handled_method = 'manual'), false) as by_hand,
           sum(po.amount_minor) as share, max(po.settled_minor) as split_settled, max(po.reconcile_state) as split_state,
           coalesce(bool_or(po.status = 'processing' and po.settled_at is null and po.released_at < v_late), false) as split_late,
           jsonb_agg(jsonb_build_object('payout_id', po.id, 'amount_minor', po.amount_minor, 'status', po.status,
             'method', po.handled_method, 'paid_at', po.paid_at, 'split', po.split,
             'waiting_settlement', po.status = 'pending' and public.payout_awaits_settlement(po.payment_id))
             order by po.created_at) as payouts
      from po
     group by po.payment_id, po.split, case when po.split then po.id end
  ), figures as (
    select g.*, p.purpose, p.paid_at, p.settled_at, p.provider_settled_minor, m.buyer_paid, m.fee, m.cost
      from grouped g
      join public.payments p on p.id = g.payment_id
      cross join lateral (
        select coalesce(sum(t.amount_minor + t.processing_fee_minor), 0) as buyer_paid,
               coalesce(sum(t.processing_fee_minor), 0) as fee,
               coalesce(sum(coalesce(t.provider_cost_minor, a.fee_minor, 0)), 0) as cost
          from public.payments t
          left join public.processor_fee_actuals a on a.payment_id = t.id
         where t.id = g.payment_id
            or (t.parent_payment_id = g.payment_id and t.purpose = 'fee_topup' and t.status in ('paid', 'partially_refunded', 'refunded'))) m
  ), amounts as (
    select f.*,
           case when f.split then f.share else f.buyer_paid - f.cost end as expected,
           case when f.split then f.split_settled
                when f.settled_at is not null then coalesce(f.provider_settled_minor, f.buyer_paid - f.cost) end as settled
      from figures f
  ), rows as (
    select a.*,
           case
             when a.split then case when a.split_state = 'difference' then 'difference' when a.split_late then 'unsettled'
                                    when a.split_state = 'matched' then 'matched' else 'open' end
             when a.settled is not null then case when a.settled <> a.expected then 'difference' else 'matched' end
             -- Paid by hand: recording the settlement is optional, so it never turns into something to chase.
             when a.by_hand then 'open'
             when a.paid_at < v_late then 'unsettled'
             else 'open' end as state
      from amounts a
  )
  select jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(q.r order by q.paid_at desc nulls last) from (
        select jsonb_build_object(
                 'payment_id', r.payment_id, 'payout_id', r.payout_id, 'split', r.split, 'by_hand', r.by_hand,
                 'purpose', r.purpose, 'paid_at', r.paid_at, 'short_ref', upper(right(replace(r.payment_id::text, '-', ''), 8)),
                 'buyer_paid_minor', r.buyer_paid, 'fee_minor', r.fee, 'cost_minor', r.cost, 'expected_minor', r.expected,
                 'settled_minor', r.settled, 'difference_minor', r.settled - r.expected, 'state', r.state,
                 'payouts', r.payouts) as r, r.paid_at
          from rows r
         where p_state = 'all' or (p_state = 'attention' and r.state in ('difference', 'unsettled')) or p_state = r.state
         order by r.paid_at desc nulls last
         limit 200) q), '[]'::jsonb),
    'totals', (select jsonb_build_object('expected_minor', coalesce(sum(expected), 0), 'settled_minor', coalesce(sum(settled), 0),
                 'differences', count(*) filter (where state = 'difference')) from rows),
    'settle_after_days', s.payout_settle_after_days)
    into v;
  return v;
end;
$$;
revoke all on function public.admin_provider_settlements(text) from public, anon;
grant execute on function public.admin_provider_settlements(text) to authenticated, service_role;

-- The signed-in lockdown (migration 189) closed this; migration 280 reopened it with its wrapper. No screen calls it.
revoke execute on function public.get_vendor_payout_detail(uuid) from authenticated;
