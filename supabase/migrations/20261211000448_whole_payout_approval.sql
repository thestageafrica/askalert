-- The second-person limit counts the whole payout. A job paid to the vendor in parts is weighed by all its parts together, so
-- splitting a large payout no longer takes each part under the limit. Each part of such a payout needs its own approval.
-- A payout that is not in parts is weighed as before, by what the vendor receives.
-- Down: supabase/rollbacks/20261211000448_whole_payout_approval.down.sql

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('448', p_sig, p_pairs);
$$;

/* What the limit is compared with: every part not cancelled, sent or not, and the same for a small part that travels with this payout. */
create function public.payout_whole_minor(p public.payouts) returns bigint
language sql stable security definer set search_path = public as $$
  select greatest(p.amount_minor::bigint + p.carried_in_minor - p.payout_fee_minor - p.stamp_duty_minor, coalesce(max(w.whole), 0))
    from (select sum(o.amount_minor)::bigint as whole from public.payouts o
           where o.status <> 'cancelled' and o.payment_id in (
             select x.payment_id from public.payouts x where x.stage_count > 1 and (x.id = p.id or x.carried_by = p.id))
           group by o.payment_id) w;
$$;
revoke all on function public.payout_whole_minor(public.payouts) from public, anon, authenticated;
grant execute on function public.payout_whole_minor(public.payouts) to service_role;

select pg_temp.patch('public.payouts_second_approval_guard()', array[
  $a$if v_net < s.threshold_minor then$a$, $a$if public.payout_whole_minor(new) < s.threshold_minor then$a$]);
select pg_temp.patch('public.payout_release_trial(uuid,text,text)', array[
  $a$'amount_minor', public.payout_net_minor(o.id),$a$, $a$'amount_minor', public.payout_net_minor(o.id), 'whole_minor', public.payout_whole_minor(o),$a$]);
select pg_temp.patch('public.admin_release_payout(uuid,text,text)', array[
  $a$(t->>'amount_minor')::bigint < s.threshold_minor$a$, $a$(t->>'whole_minor')::bigint < s.threshold_minor$a$]);
select pg_temp.patch('public.admin_payout_approvals(uuid[])', array[
  $a$'amount_minor', a.amount_minor,$a$, $a$'amount_minor', a.amount_minor, 'part_count', o.stage_count, 'whole_minor', public.payout_whole_minor(o),$a$]);
select pg_temp.patch('public.admin_list_release_queue(text)', array[
  $a$'part_no', p.stage_no,$a$, $a$'part_no', p.stage_no, 'whole_minor', public.payout_whole_minor(p),$a$]);
