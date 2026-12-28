-- Phase 15, prompt 158: batch measures for the pilot. Counts and figures only; no member is named.
-- Down: supabase/rollbacks/20261211000367_club_metrics.down.sql

create or replace function public.admin_club_metrics()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_money boolean;
begin
  perform public.club_staff();
  v_money := public.has_admin_role(array['admin_super', 'admin_finance']);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'batch_id', b.id, 'name', p.name, 'state', b.state, 'target_units', b.target_units,
      'interested', (select count(*) from public.club_interest i where i.batch_id = b.id and i.status = 'active'),
      'payers', (select count(distinct user_id) from public.club_orders o where o.batch_id = b.id and o.paid_at is not null),
      'paid_units', public.club_units(b.id, null, false),
      'hours_to_lock', (select round((extract(epoch from (e.created_at - b.window_opened_at)) / 3600)::numeric, 1)
                          from public.club_batch_events e where e.batch_id = b.id and e.to_state = 'LOCKED' order by e.id limit 1),
      'refunds', (select count(*) from public.refunds r join public.club_orders o on o.payment_id = r.payment_id where o.batch_id = b.id),
      'claims', (select count(*) from public.club_claims c join public.club_orders o on o.id = c.order_id where o.batch_id = b.id),
      'days_late', (select greatest(0, (m.created_at::date - b.delivery_to)) from public.club_milestones m where m.batch_id = b.id and m.milestone = 'ready_for_pickup'),
      'margin_minor', case when v_money then (select coalesce(sum(amount_minor), 0) from public.club_ledger l where l.batch_id = b.id) end
    ) order by b.created_at desc) from public.club_batches b join public.club_products p on p.id = b.product_id), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_club_metrics() from public, anon;
grant execute on function public.admin_club_metrics() to authenticated, service_role;

notify pgrst, 'reload schema';
