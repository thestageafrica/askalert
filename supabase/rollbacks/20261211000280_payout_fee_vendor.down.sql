-- Rollback of migration 280. Payouts keep their amounts; the fee columns are dropped.
drop trigger if exists notifications_payout_fee_line on public.notifications;
drop trigger if exists payouts_fee_status on public.payouts;
drop trigger if exists payouts_snapshot_fee on public.payouts;

do $do$
declare
  v_def text;
begin
  v_def := pg_get_functiondef('public.admin_release_payout(uuid, text)'::regprocedure);
  execute regexp_replace(v_def, E'\n  if not public\\.payout_fee_apply\\(p_payout_id\\) then.*?end if;', '');
  v_def := pg_get_functiondef('public.release_due_payouts()'::regprocedure);
  execute replace(v_def, E'\n    if not public.payout_fee_apply(v_p.id) then continue; end if;', '');
  v_def := pg_get_functiondef('public.service_payout_transfer_claim(integer, integer)'::regprocedure);
  v_def := regexp_replace(v_def, ' and p\.carried_by is null\s+and not exists \(select 1 from public\.payouts cp.*?''disputed''\)\)', '');
  execute replace(v_def, 'public.payout_net_minor(t.id),', 't.amount_minor,');
  v_def := pg_get_functiondef('public.vendor_event_email_facts(uuid)'::regprocedure);
  execute regexp_replace(v_def, E'\n  if coalesce\\(v_data->>''payout_gross_minor''.*?end if;', '');
end $do$;

drop function if exists public.vendor_list_earnings();
alter function public.vendor_list_earnings_pre280() rename to vendor_list_earnings;
revoke all on function public.vendor_list_earnings() from public, anon;
grant execute on function public.vendor_list_earnings() to authenticated;
drop function if exists public.admin_list_release_queue(text);
alter function public.admin_list_release_queue_pre280(text) rename to admin_list_release_queue;
revoke all on function public.admin_list_release_queue(text) from public, anon;
grant execute on function public.admin_list_release_queue(text) to authenticated;
drop function if exists public.get_vendor_payout_detail(uuid);
alter function public.get_vendor_payout_detail_pre280(uuid) rename to get_vendor_payout_detail;
revoke all on function public.get_vendor_payout_detail(uuid) from public, anon;
grant execute on function public.get_vendor_payout_detail(uuid) to authenticated;

create or replace function public.payment_margin_rows(p_from timestamptz, p_to timestamptz)
returns table (payment_id uuid, purpose text, paid_at timestamptz, variance_minor integer, uncovered boolean, margin_minor bigint)
language sql stable security definer set search_path = public
as $$
  with base as (
    select p.* from public.payments p
     where p.purpose <> 'fee_topup'
       and ((p.paid_at >= p_from and p.paid_at < p_to)
            or exists (select 1 from public.payment_fee_events e where e.payment_id = p.id and e.created_at >= p_from and e.created_at < p_to))
  ), figures as (
    select b.id, b.purpose, b.paid_at, b.processing_variance_minor,
      coalesce((select sum(t.amount_minor + t.processing_fee_minor - t.processing_fee_vat_minor - coalesce(t.provider_cost_minor, 0))
                  from public.payments t where t.parent_payment_id = b.id and t.status in ('paid', 'partially_refunded')), 0) as topup,
      case when b.status in ('paid', 'partially_refunded', 'refunded') and b.paid_at is not null then
        floor(coalesce(b.commission_minor, 0)::numeric * greatest(b.amount_minor - coalesce((select sum(r.amount_minor) from public.refunds r
          where r.payment_id = b.id and r.covers = 'price' and r.status <> 'failed'), 0), 0) / greatest(b.amount_minor, 1))::bigint
        + coalesce(b.staged_payment_fee_minor, 0) else 0 end as kept,
      b.processing_fee_minor - b.processing_fee_vat_minor as line,
      coalesce(b.provider_cost_minor, (select a.fee_minor from public.processor_fee_actuals a where a.payment_id = b.id), 0) as cost,
      coalesce(b.stampduty_minor, 0) as stamp,
      coalesce((select sum(r.amount_minor) from public.refunds r
                 where r.payment_id = b.id and r.covers = 'processing_fee' and r.status <> 'failed' and r.reason_code <> 'fee_shortfall_cancel'), 0) as fee_refunds,
      coalesce((select sum(e.amount_minor + e.fee_minor) from public.payment_fee_events e where e.payment_id = b.id and e.kind = 'chargeback'), 0)
        + coalesce((select sum(e.fee_minor) from public.payment_fee_events e where e.payment_id = b.id and e.kind = 'double_charge'), 0) as lost,
      coalesce((b.processing_snapshot->>'tolerance_minor')::integer, 100) as tolerance,
      exists (select 1 from public.payment_fee_events e where e.payment_id = b.id and e.kind = 'shortfall_cancelled') as cancelled
    from base b
  )
  select id, purpose, paid_at, processing_variance_minor,
         coalesce(processing_variance_minor < -tolerance, false) and not cancelled,
         case when cancelled then 0 else kept + line + topup - cost - stamp - fee_refunds - lost end
    from figures;
$$;
revoke all on function public.payment_margin_rows(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.payment_margin_rows(timestamptz, timestamptz) to service_role;

delete from public.push_event_allowlist where event_type = 'payout.below_minimum';
delete from public.notification_templates where event_key = 'payout.below_minimum';

drop function if exists public.payout_notice_fee_line();
drop function if exists public.payouts_fee_status();
drop function if exists public.payouts_snapshot_fee();
drop function if exists public.payout_fee_apply(uuid);
drop function if exists public.payout_figures(uuid);
drop function if exists public.payout_net_minor(uuid);
drop function if exists public.payout_fee_current_snapshot();
drop function if exists public.payout_fee_for(jsonb, bigint);
drop function if exists public.service_record_payout_actual_fee(text, integer);
drop function if exists public.admin_set_payout_fee_settings(jsonb, integer, integer, text);
drop function if exists public.admin_get_payout_fee_settings();

alter table public.payouts
  drop column if exists fee_snapshot, drop column if exists payout_fee_minor, drop column if exists stamp_duty_minor,
  drop column if exists payout_fee_cost_minor, drop column if exists stamp_duty_cost_minor,
  drop column if exists provider_fee_minor, drop column if exists carried_in_minor,
  drop column if exists carried_by, drop column if exists below_minimum_at;
drop table if exists public.payout_fee_settings;
