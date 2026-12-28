-- Plans and credits, part 4: upgrading. The unused days of what was paid for are taken off the new price; when they cover it
-- all, the upgrade is applied without a payment. The screen reads the price from my_plan_quote.
-- Down: supabase/rollbacks/20261211000372_plan_upgrade.down.sql

-- Unused value: days left (Lagos dates) times what was paid for the term over its days, down to whole naira, for the plan
-- running now; a renewal not yet started counts in full. A plan with no price on record (given by staff) counts nothing.
create or replace function public.plan_upgrade_credit(p_user uuid, p_mode text)
returns integer language sql stable security definer set search_path = public as $$
  with s as (
    select status, term_value_minor as value,
           (ends_at at time zone 'Africa/Lagos')::date - (starts_at at time zone 'Africa/Lagos')::date as total,
           (ends_at at time zone 'Africa/Lagos')::date - (now() at time zone 'Africa/Lagos')::date as remaining
      from public.subscriptions
     where user_id = p_user and mode = p_mode and status in ('active', 'scheduled') and term_value_minor > 0
  )
  select coalesce(sum(case when status = 'scheduled' then value
                           else floor(value::numeric * least(greatest(remaining, 0), total) / total / 100) * 100 end), 0)::integer
    from s where total > 0;
$$;
revoke all on function public.plan_upgrade_credit(uuid, text) from public, anon, authenticated;

create or replace function public.my_plan_quote(p_plan_id text, p_months integer)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  return public.plan_quote(auth.uid(), p_plan_id, p_months) - 'rates_id';
end;
$$;
revoke all on function public.my_plan_quote(text, integer) from public, anon;
grant execute on function public.my_plan_quote(text, integer) to authenticated;

create or replace function public.buyer_apply_covered_upgrade(p_plan_id text, p_months integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); q jsonb; v_done jsonb; v_mode text;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select audience into v_mode from public.plans where id = p_plan_id;
  if v_mode is null then raise exception 'plan_unavailable' using errcode = '22023'; end if;
  -- The same lock plan_apply takes, so two presses cannot spend the same unused days.
  perform pg_advisory_xact_lock(hashtext('plan:' || v_uid::text || ':' || v_mode));
  q := public.plan_quote(v_uid, p_plan_id, p_months);
  if q ->> 'kind' <> 'upgrade' or (q ->> 'payable_minor')::integer > 0 then
    raise exception 'payment_needed' using errcode = '22023';
  end if;
  v_done := public.plan_apply(v_uid, p_plan_id, p_months, q || jsonb_build_object('paid_minor', 0), null);
  begin
    perform public.notify(v_uid::text, v_mode, 'purchase.confirmed',
      jsonb_build_object('description', 'Your ' || (v_done ->> 'plan_name') || ' plan (active until '
        || to_char((v_done ->> 'ends_at')::timestamptz at time zone 'Africa/Lagos', 'Mon DD, YYYY') || ')'),
      case v_mode when 'vendor' then '/vendor/plan/' else '/app/plan/' end, 'purchase.confirmed:' || (v_done ->> 'subscription_id'));
  exception when others then
    raise notice 'buyer_apply_covered_upgrade notify failed: %', sqlstate;
  end;
  return v_done;
end;
$$;
revoke all on function public.buyer_apply_covered_upgrade(text, integer) from public, anon;
grant execute on function public.buyer_apply_covered_upgrade(text, integer) to authenticated;

notify pgrst, 'reload schema';
