-- Plans and credits, part 5: everything the "Plans and credits" screen shows for one side, in one read.
-- Down: supabase/rollbacks/20261211000373_plan_hub.down.sql

create or replace function public.my_plan_hub(p_mode text default 'buyer')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_state jsonb; cur public.subscriptions; p public.plans;
  v_now timestamptz := timezone('utc', now());
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_mode is null or p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  v_state := public.get_my_plan_state(p_mode);
  cur := public.ensure_plan_assignment(v_uid, p_mode);
  select * into p from public.plans where id = cur.plan_id;
  return jsonb_build_object(
    'mode', p_mode,
    'current', jsonb_build_object('plan_id', p.id, 'name', p.name, 'rank', p.ladder_rank, 'free', public.plan_is_free(p.id),
      'purchased_at', cur.created_at, 'starts_at', cur.starts_at, 'ends_at', cur.ends_at, 'term_months', cur.term_months,
      'in_grace', not public.plan_is_free(p.id) and cur.ends_at <= v_now,
      'paid_until', public.plan_paid_until(v_uid, p_mode)),
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('name', w.name, 'starts_at', s.starts_at, 'ends_at', s.ends_at) order by s.starts_at)
      from public.subscriptions s join public.plans w on w.id = s.plan_id
     where s.user_id = v_uid and s.mode = p_mode and s.status = 'scheduled'), '[]'::jsonb),
    -- The last paid plan that ran out, while nothing else has replaced it.
    'ended', case when public.plan_is_free(p.id) then
      (select jsonb_build_object('plan_id', w.id, 'name', w.name, 'ended_at', s.ends_at)
         from public.subscriptions s join public.plans w on w.id = s.plan_id
        where s.user_id = v_uid and s.mode = p_mode and s.status = 'expired' and not public.plan_is_free(s.plan_id)
        order by s.ends_at desc limit 1) end,
    'next_reset_at', (date_trunc('month', v_now) + interval '1 month') at time zone 'utc',
    'renew_window_days', public.plan_setting('renew_window_days'),
    'usage', v_state -> 'usage', 'limits', v_state -> 'limits', 'bonus_lead_alerts', v_state -> 'bonusLeadAlerts',
    'balance_minor', v_state -> 'walletBalanceMinor',
    'plans', (select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'description', x.description, 'badge', x.badge,
        'bullets', x.bullets, 'rank', x.ladder_rank, 'free', public.plan_is_free(x.id), 'price_minor', public.plan_checkout_price(x.id), 'limits', v.limits)
        order by x.sort_order, x.ladder_rank, x.id)
      from public.plans x
      join lateral (select limits from public.plan_versions y where y.plan_id = x.id order by y.version desc limit 1) v on true
     where x.audience = p_mode and not x.disabled),
    'discounts', (select jsonb_agg(jsonb_build_object('months', months, 'pct', pct) order by months) from public.plan_term_discounts),
    'history', coalesce((select jsonb_agg(h.item order by h.at desc) from (
      select coalesce(q.paid_at, q.created_at) as at, jsonb_build_object('id', q.id, 'date', coalesce(q.paid_at, q.created_at), 'item', q.description,
          'status', q.status, 'receipt_number', q.receipt_number,
          'amount_minor', case when q.status in ('paid', 'partially_refunded', 'refunded')
            then (public.payment_paid_figures(q.id) ->> 'total_minor')::bigint else q.amount_minor end) as item
        from public.payments q
       where q.buyer_user_id = v_uid and q.purpose in ('buyer_starter', 'vendor_pro', 'plan', 'credit_topup') and q.status <> 'cancelled'
         and coalesce(q.meta ->> 'mode', case q.purpose when 'vendor_pro' then 'vendor' else 'buyer' end) = p_mode
      union all
      -- An upgrade the unused days paid for in full has no payment.
      select s.created_at, jsonb_build_object('id', null, 'date', s.created_at, 'item', w.name || ' plan, paid with unused days',
          'status', 'paid', 'receipt_number', null, 'amount_minor', 0)
        from public.subscriptions s join public.plans w on w.id = s.plan_id
       where s.user_id = v_uid and s.mode = p_mode and s.payment_id is null and s.price_paid_minor = 0 and s.upgrade_credit_minor > 0
      order by at desc limit 50) h), '[]'::jsonb));
end;
$$;
revoke all on function public.my_plan_hub(text) from public, anon;
grant execute on function public.my_plan_hub(text) to authenticated;

notify pgrst, 'reload schema';
