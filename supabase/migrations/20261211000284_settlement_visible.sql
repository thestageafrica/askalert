-- =============================================================================
-- Migration 284: who marked a payment settled and when, shown where the decision is made, and where each
-- provider cost figure comes from. Read-only additions to admin answers; no rate or amount changes.
-- Down: supabase/rollbacks/20261211000284_settlement_visible.down.sql
-- =============================================================================

-- When the money for a payment was marked settled, and by whom (a staff name, or the provider). Internal.
create or replace function public.payment_settlement_info(p_payment_id uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'settled_at', p.settled_at,
    'settled_by', case
      when p.settled_at is null then null
      when p.settlement_source = 'admin' then coalesce((
        select nullif(btrim(pr.display_name), '') from public.audit_log a
          join public.profiles pr on pr.id::text = a.actor
         where a.action = 'payment_marked_settled' and a.record_id = p.id
         order by a.created_at limit 1), 'Staff')
      else 'Flutterwave' end,
    'waiting', public.payout_awaits_settlement(p.id))
    from public.payments p where p.id = p_payment_id and (public.is_admin() or public.is_service_role());
$$;
revoke all on function public.payment_settlement_info(uuid) from public, anon, authenticated;
grant execute on function public.payment_settlement_info(uuid) to service_role;

-- Where the provider cost on a payment came from. Internal. ----------------------------------------
--   settled: the charge less what Flutterwave says it settled    reported: Flutterwave's own fee figure
--   reported_plus_vat: Flutterwave's fee with VAT added by us    estimated: worked out from our rates
create or replace function public.payment_cost_source(p_payment_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case
    when p.provider_cost_minor is null then case when a.payment_id is not null then 'reported' end
    when p.provider_cost_vat_minor is null then 'estimated'
    when p.provider_settled_minor > 0
         and p.provider_cost_minor = p.amount_minor + p.processing_fee_minor - p.provider_settled_minor then 'settled'
    when p.provider_cost_vat_minor > 0 then 'reported_plus_vat'
    else 'reported' end
    from public.payments p
    left join public.processor_fee_actuals a on a.payment_id = p.id
   where p.id = p_payment_id and (public.is_admin() or public.is_service_role());
$$;
revoke all on function public.payment_cost_source(uuid) from public, anon, authenticated;
grant execute on function public.payment_cost_source(uuid) to service_role;

alter function public.admin_payment_margin_report(timestamptz, timestamptz) rename to admin_payment_margin_report_pre284;
revoke all on function public.admin_payment_margin_report_pre284(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_payment_margin_report_pre284(timestamptz, timestamptz) to service_role;
create or replace function public.admin_payment_margin_report(p_from timestamptz default null, p_to timestamptz default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  -- The older function checks that the caller is an admin.
  v jsonb := public.admin_payment_margin_report_pre284(p_from, p_to);
  v_key text;
  v_awaiting jsonb;
  v_avg numeric;
begin
  foreach v_key in array array['variance', 'uncovered', 'negative_margin', 'observed_rates'] loop
    v := jsonb_set(v, array[v_key], coalesce((
      select jsonb_agg(x.v || public.payment_settlement_info((x.v->>'payment_id')::uuid)
               || jsonb_build_object('cost_source', public.payment_cost_source((x.v->>'payment_id')::uuid)) order by x.n)
        from jsonb_array_elements(v->v_key) with ordinality as x(v, n)), '[]'::jsonb));
  end loop;
  -- Only figures the provider itself gave count towards the average.
  select round(sum((x->>'cost_minor')::numeric) * 100 / nullif(sum((x->>'total_minor')::numeric), 0), 3) into v_avg
    from jsonb_array_elements(v->'observed_rates') x where x->>'cost_source' in ('settled', 'reported');
  -- Every payment still waiting, whatever its date: these hold a payout back.
  select coalesce(jsonb_agg(q.r order by q.paid_at), '[]'::jsonb) into v_awaiting from (
    select jsonb_build_object('payment_id', p.id, 'purpose', p.purpose, 'paid_at', p.paid_at,
             'total_minor', p.amount_minor + p.processing_fee_minor,
             'holds_payout', exists (select 1 from public.payouts o where o.payment_id = p.id and o.status = 'pending')) as r,
           p.paid_at
      from public.payments p
     where p.processing_method_group is not null and p.settled_at is null and p.status in ('paid', 'partially_refunded')
     order by p.paid_at
     limit 200
  ) q;
  return v || jsonb_build_object('awaiting_settlement', v_awaiting, 'average_rate_pct', v_avg, 'recently_settled', coalesce((
    select jsonb_agg(jsonb_build_object('payment_id', p.id, 'purpose', p.purpose, 'paid_at', p.paid_at,
             'total_minor', p.amount_minor + p.processing_fee_minor) || public.payment_settlement_info(p.id) order by p.settled_at desc)
      from (select id, purpose, paid_at, settled_at, amount_minor, processing_fee_minor from public.payments
             where settlement_source = 'admin' and settled_at >= timezone('utc', now()) - interval '30 days'
             order by settled_at desc limit 50) p), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_payment_margin_report(timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_payment_margin_report(timestamptz, timestamptz) to authenticated, service_role;

-- The reconciliation screen says when its "record" box appears. ------------------------------------
alter function public.admin_payout_reconciliation(text) rename to admin_payout_reconciliation_pre284;
revoke all on function public.admin_payout_reconciliation_pre284(text) from public, anon, authenticated;
grant execute on function public.admin_payout_reconciliation_pre284(text) to service_role;
create or replace function public.admin_payout_reconciliation(p_state text default 'attention')
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  -- The older function checks the caller.
  v jsonb := public.admin_payout_reconciliation_pre284(p_state);
begin
  return v || jsonb_build_object(
    'settle_after_days', (select payout_settle_after_days from public.booking_policy_settings where id = 'default'));
end;
$$;
revoke all on function public.admin_payout_reconciliation(text) from public, anon;
grant execute on function public.admin_payout_reconciliation(text) to authenticated, service_role;
