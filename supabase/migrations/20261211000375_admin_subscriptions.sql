-- Plans and credits, part 7: a person's plan and credit on their admin page (super admin changes, each with a reason of 10
-- characters or more, audit logged), the staff id in the wallet ledger, and plan counts for the dashboard.
-- Down: supabase/rollbacks/20261211000375_admin_subscriptions.down.sql

create or replace function public.plan_staff_gate(p_reason text)
returns text language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'reason_required' using errcode = '22023'; end if;
  return left(btrim(p_reason), 300);
end;
$$;
revoke all on function public.plan_staff_gate(text) from public, anon, authenticated;

create or replace function public.plan_staff_log(p_action text, p_user uuid, p_payload jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, p_action, 'subscriptions', p_user, p_payload);
$$;
revoke all on function public.plan_staff_log(text, uuid, jsonb) from public, anon, authenticated;

create or replace function public.admin_user_plan(p_user_id uuid, p_mode text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_user_id is null or p_mode is null or p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  perform public.staff_read_record('user_plan', p_user_id);
  return jsonb_build_object(
    'balance_minor', coalesce((select balance_minor from public.credit_wallets where user_id = p_user_id and mode = p_mode), 0),
    'rows', coalesce((select jsonb_agg(x.r order by x.at desc) from (
      select s.created_at as at, jsonb_build_object('id', s.id, 'plan', p.name, 'free', public.plan_is_free(p.id),
          'status', case when s.status = 'active' and s.ends_at <= now() then 'expired' else s.status end,
          'bought_at', s.created_at, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'term_months', s.term_months,
          'price_paid_minor', s.price_paid_minor, 'discount_minor', s.discount_minor, 'upgrade_credit_minor', s.upgrade_credit_minor,
          'payment_id', s.payment_id, 'ended_reason', s.ended_reason, 'ended_by', s.ended_by) as r
        from public.subscriptions s join public.plans p on p.id = s.plan_id
       where s.user_id = p_user_id and s.mode = p_mode
       order by s.created_at desc limit 30) x), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_user_plan(uuid, text) from public, anon;
grant execute on function public.admin_user_plan(uuid, text) to authenticated, service_role;

create or replace function public.admin_extend_plan(p_user_id uuid, p_mode text, p_days integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_reason text := public.plan_staff_gate(p_reason); cur public.subscriptions; v_ends timestamptz; v_name text;
begin
  if p_days is null or p_days not between 1 and 365 then raise exception 'days_invalid' using errcode = '22023'; end if;
  if p_mode is null or p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('plan:' || p_user_id::text || ':' || p_mode));
  select * into cur from public.subscriptions
   where user_id = p_user_id and mode = p_mode and status = 'active' and not public.plan_is_free(plan_id)
   order by starts_at desc limit 1 for update;
  if cur.id is null then raise exception 'no_paid_plan' using errcode = '22023'; end if;
  update public.subscriptions set ends_at = greatest(ends_at, now()) + make_interval(days => p_days) where id = cur.id returning ends_at into v_ends;
  -- What waits behind it moves by the same days, so none are lost.
  update public.subscriptions set starts_at = starts_at + (v_ends - cur.ends_at), ends_at = ends_at + (v_ends - cur.ends_at)
   where user_id = p_user_id and mode = p_mode and status = 'scheduled';
  perform public.plan_staff_log('admin.extend_plan', p_user_id, jsonb_build_object('mode', p_mode, 'subscription_id', cur.id, 'days', p_days,
    'old_ends_at', cur.ends_at, 'ends_at', v_ends, 'reason', v_reason));
  select name into v_name from public.plans where id = cur.plan_id;
  perform public.plan_tell(p_user_id, p_mode, 'nudge', 'plan-staff:' || gen_random_uuid()::text, 'Your ' || v_name || ' plan was extended',
    'It now ends on ' || to_char(v_ends at time zone 'Africa/Lagos', 'FMDD Mon YYYY') || '.', false);
  return jsonb_build_object('ok', true, 'ends_at', v_ends);
end;
$$;
revoke all on function public.admin_extend_plan(uuid, text, integer, text) from public, anon;
grant execute on function public.admin_extend_plan(uuid, text, integer, text) to authenticated, service_role;

create or replace function public.admin_end_plan(p_user_id uuid, p_mode text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_reason text := public.plan_staff_gate(p_reason); cur public.subscriptions; v_name text;
begin
  if p_mode is null or p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('plan:' || p_user_id::text || ':' || p_mode));
  select * into cur from public.subscriptions
   where user_id = p_user_id and mode = p_mode and status = 'active' and not public.plan_is_free(plan_id)
   order by starts_at desc limit 1 for update;
  if cur.id is null then raise exception 'no_paid_plan' using errcode = '22023'; end if;
  update public.subscriptions set status = 'ended_by_staff', ends_at = least(ends_at, now()), ended_reason = v_reason, ended_by = auth.uid() where id = cur.id;
  perform public.plan_staff_log('admin.end_plan', p_user_id, jsonb_build_object('mode', p_mode, 'subscription_id', cur.id, 'old_ends_at', cur.ends_at, 'reason', v_reason));
  perform public.ensure_plan_assignment(p_user_id, p_mode);
  select name into v_name from public.plans where id = cur.plan_id;
  perform public.plan_tell(p_user_id, p_mode, 'nudge', 'plan-staff:' || gen_random_uuid()::text, 'Your ' || v_name || ' plan was ended',
    'AskAlert staff ended it. You are now on the free allowance. Contact support if you have a question.', false);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_end_plan(uuid, text, text) from public, anon;
grant execute on function public.admin_end_plan(uuid, text, text) to authenticated, service_role;

create or replace function public.admin_adjust_credit(p_user_id uuid, p_mode text, p_amount_minor integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_reason text := public.plan_staff_gate(p_reason); v_result jsonb;
begin
  if p_mode is null or p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  if p_amount_minor is null or p_amount_minor = 0 or abs(p_amount_minor::bigint) > 100000000 or p_amount_minor % 100 <> 0 then
    raise exception 'amount_invalid' using errcode = '22023';
  end if;
  perform public.assert_vendor_active(p_user_id, p_mode);
  v_result := public.credit_ledger_apply(p_user_id, p_mode, case when p_amount_minor > 0 then 'grant' else 'void' end, abs(p_amount_minor),
    v_reason, null, auth.uid(), jsonb_build_object('kind', 'staff_adjustment'));
  if coalesce(v_result ->> 'ok', 'false') <> 'true' then
    raise exception '%', coalesce(v_result ->> 'error', 'credit_not_changed') using errcode = '22023';
  end if;
  perform public.plan_staff_log('admin.adjust_credit', p_user_id, jsonb_build_object('mode', p_mode, 'amount_minor', p_amount_minor,
    'ledger_id', v_result ->> 'ledger_id', 'balance_after', v_result ->> 'balance_after', 'reason', v_reason));
  perform public.plan_tell(p_user_id, p_mode, 'nudge', 'plan-staff:' || gen_random_uuid()::text, 'Your credit was changed',
    'AskAlert staff changed your credit. Open your plan to see your balance.', false);
  return v_result;
end;
$$;
revoke all on function public.admin_adjust_credit(uuid, text, integer, text) from public, anon;
grant execute on function public.admin_adjust_credit(uuid, text, integer, text) to authenticated, service_role;

-- The earlier ways to end a plan or change credit now have the same lock: a super admin and a reason of 10 characters.
do $do$
declare f record; v_names text;
begin
  for f in select p.oid, p.proname, pg_get_function_arguments(p.oid) as args, pg_get_function_identity_arguments(p.oid) as ids, p.proargnames[1:p.pronargs] as names
             from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname in ('admin_grant_credits', 'admin_revoke_credits', 'admin_void_credits', 'admin_revoke_plan')
  loop
    select string_agg(quote_ident(n), ', ' order by i) into v_names from unnest(f.names) with ordinality a(n, i);
    execute format('alter function public.%I(%s) rename to %I', f.proname, f.ids, f.proname || '_pre375');
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated', f.proname || '_pre375', f.ids);
    execute format('create function public.%I(%s) returns jsonb language plpgsql security definer set search_path = public as %L', f.proname, f.args,
      format('begin perform public.plan_staff_gate(p_reason); return public.%I(%s); end', f.proname || '_pre375', v_names));
    execute format('revoke all on function public.%I(%s) from public, anon', f.proname, f.ids);
    execute format('grant execute on function public.%I(%s) to authenticated, service_role', f.proname, f.ids);
  end loop;
end $do$;

create or replace function public.admin_wallet_ledger(p_user_id uuid, p_mode text, p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  perform public.staff_read_record('wallet_ledger', p_user_id);
  return jsonb_build_object(
    'balance_minor', coalesce((select balance_minor from public.credit_wallets where user_id = p_user_id and mode = p_mode), 0),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at desc)
        from (select l.id, l.entry_type, l.amount_credits, l.balance_after, l.reason, l.created_at,
                     case when l.actor_user_id is distinct from l.user_id then l.actor_user_id end as staff_id
                from public.credit_ledger l
               where l.user_id = p_user_id and l.mode = p_mode
               order by l.created_at desc
               limit least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb));
end;
$$;

-- Counts only. "no_price" are paid plans with no purchase on record: given by staff, or older than the records.
create or replace function public.admin_plan_summary()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return (
    with paid as (select s.* from public.subscriptions s where not public.plan_is_free(s.plan_id))
    select jsonb_build_object(
      'active', coalesce((select jsonb_agg(jsonb_build_object('plan', p.name, 'mode', p.audience, 'count', c.n) order by p.audience, p.sort_order)
        from (select plan_id, count(*)::int as n from paid where status = 'active' and ends_at > now() group by plan_id) c join public.plans p on p.id = c.plan_id), '[]'::jsonb),
      'ending_7_days', (select count(*) from paid where status = 'active' and ends_at > now() and ends_at <= now() + interval '7 days'),
      'renewals_waiting', (select count(*) from paid where status = 'scheduled'),
      'ended_30_days', (select count(*) from paid where status in ('active', 'expired') and ends_at <= now() and ends_at > now() - interval '30 days'),
      'upgraded_30_days', (select count(*) from paid where status = 'upgraded' and ends_at > now() - interval '30 days'),
      'used_up_this_month', (select count(distinct (user_id, mode)) from public.plan_notices where dedupe_key like 'plan-use:%:100' and created_at >= date_trunc('month', now())),
      'no_price', (select count(*) from paid where status = 'active' and ends_at > now() and price_paid_minor is null)));
end;
$$;
revoke all on function public.admin_plan_summary() from public, anon;
grant execute on function public.admin_plan_summary() to authenticated, service_role;

notify pgrst, 'reload schema';
