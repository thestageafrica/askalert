-- =============================================================================
-- Migration 286: AskAlert collects every payment and pays vendors itself, so what the provider settles is money in
-- to AskAlert. Recording it never changes a vendor payout or tells the vendor anything. Only a payment that really
-- carried a Flutterwave split (none does today; the checkout sends no subaccounts) keeps the old meaning.
-- Down: supabase/rollbacks/20261211000286_provider_settlement_is_payment_in.down.sql
-- =============================================================================

-- Set by whatever checkout sends subaccounts to Flutterwave. Nothing does today.
alter table public.payments add column if not exists provider_split boolean not null default false;

-- True only for a payment whose checkout asked Flutterwave to split it. Internal predicate.
create or replace function public.payout_is_split(p_payout_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.payouts o join public.payments p on p.id = o.payment_id
                  where o.id = p_payout_id and p.provider_split);
$$;
revoke all on function public.payout_is_split(uuid) from public, anon, authenticated;
grant execute on function public.payout_is_split(uuid) to service_role;

-- What the provider should pay AskAlert for a payment: what was charged, less what it keeps. Internal.
create or replace function public.provider_expected_minor(p_payment_id uuid)
returns integer
language sql stable security definer set search_path = public
as $$
  select coalesce(sum(p.amount_minor + p.processing_fee_minor - coalesce(p.provider_cost_minor, a.fee_minor, 0)), 0)::integer
    from public.payments p
    left join public.processor_fee_actuals a on a.payment_id = p.id
   where p.id = p_payment_id
      or (p.parent_payment_id = p_payment_id and p.purpose = 'fee_topup' and p.status in ('paid', 'partially_refunded', 'refunded'));
$$;
revoke all on function public.provider_expected_minor(uuid) from public, anon, authenticated;
grant execute on function public.provider_expected_minor(uuid) to service_role;

create or replace function public.admin_record_provider_settlement(p_payout_id uuid, p_amount_minor integer)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  o public.payouts;
  v_expected integer;
  v_state text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_amount_minor is null or p_amount_minor < 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  select * into o from public.payouts where id = p_payout_id;
  if o.id is null or o.payment_id is null then
    raise exception 'payout_not_found' using errcode = 'P0002';
  end if;
  if public.payout_is_split(o.id) then
    raise exception 'split_payout' using errcode = '22023';
  end if;
  v_expected := public.provider_expected_minor(o.payment_id);
  if not (public.service_record_payment_settlement(o.payment_id, p_amount_minor, null, 'admin')->>'ok')::boolean then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;
  v_state := case when p_amount_minor = v_expected then 'matched' else 'difference' end;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'provider_settlement_recorded', 'payments', o.payment_id,
          jsonb_build_object('amount_minor', p_amount_minor, 'state', v_state));
  if v_state = 'difference' then
    perform public.notify_admins(
      'system', 'A provider settlement differs',
      'The amount on the provider statement is not the one we expected. Open Payments to review it.',
      'payment', o.payment_id::text, '/admin/payments/',
      'provider_difference:' || o.payment_id::text, 'all', null, 'admin_operations');
  end if;
  return jsonb_build_object('ok', true, 'state', v_state, 'expected_minor', v_expected);
end;
$$;
revoke all on function public.admin_record_provider_settlement(uuid, integer) from public, anon;
grant execute on function public.admin_record_provider_settlement(uuid, integer) to authenticated, service_role;

-- The old "record" marks a payout paid: only a real split may use it. -----------------------------
alter function public.admin_record_payout_settlement(uuid, integer) rename to admin_record_payout_settlement_pre286;
revoke all on function public.admin_record_payout_settlement_pre286(uuid, integer) from public, anon, authenticated;
grant execute on function public.admin_record_payout_settlement_pre286(uuid, integer) to service_role;
create or replace function public.admin_record_payout_settlement(p_payout_id uuid, p_amount_minor integer)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if not public.payout_is_split(p_payout_id) then
    raise exception 'not_split' using errcode = '22023';
  end if;
  return public.admin_record_payout_settlement_pre286(p_payout_id, p_amount_minor);
end;
$$;
revoke all on function public.admin_record_payout_settlement(uuid, integer) from public, anon;
grant execute on function public.admin_record_payout_settlement(uuid, integer) to authenticated, service_role;

alter function public.service_payout_record_settlement(text, integer, text) rename to service_payout_record_settlement_pre286;
revoke all on function public.service_payout_record_settlement_pre286(text, integer, text) from public, anon, authenticated;
grant execute on function public.service_payout_record_settlement_pre286(text, integer, text) to service_role;
create or replace function public.service_payout_record_settlement(p_reference text, p_amount_minor integer, p_provider_ref text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.role() is not null and auth.role() <> 'service_role' and not public.is_admin() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select id into v_id from public.payouts where reference = p_reference;
  if v_id is not null and not public.payout_is_split(v_id) then
    return jsonb_build_object('ok', true, 'ignored', true, 'reason', 'not_split');
  end if;
  return public.service_payout_record_settlement_pre286(p_reference, p_amount_minor, p_provider_ref);
end;
$$;
revoke all on function public.service_payout_record_settlement(text, integer, text) from public, anon, authenticated;
grant execute on function public.service_payout_record_settlement(text, integer, text) to service_role;

-- "Not reported settled by the provider" is only news for a split payout.
do $do$
declare
  v_def text := pg_get_functiondef('public.flag_unsettled_payouts()'::regprocedure);
  v_new text := replace(v_def, 'method = ''direct_split'' and', 'public.payout_is_split(id) and');
begin
  if v_new = v_def then raise exception 'flag_unsettled_payouts did not match'; end if;
  execute v_new;
end $do$;

-- Reconciliation: expected is money due from the provider to AskAlert, once per payment. ----------
alter function public.admin_payout_reconciliation(text) rename to admin_payout_reconciliation_pre286;
revoke all on function public.admin_payout_reconciliation_pre286(text) from public, anon, authenticated;
grant execute on function public.admin_payout_reconciliation_pre286(text) to service_role;
create or replace function public.admin_payout_reconciliation(p_state text default 'attention')
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  s public.booking_policy_settings;
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into s from public.booking_policy_settings where id = 'default';
  with base as (
    select o.*, public.payout_is_split(o.id) as split, p.paid_at as money_in_at, p.settled_at as money_settled_at,
           p.provider_settled_minor,
           case when public.payout_is_split(o.id) then o.amount_minor else public.provider_expected_minor(o.payment_id) end as expected,
           coalesce(o.released_at, o.created_at) as sort_at
      from public.payouts o
      left join public.payments p on p.id = o.payment_id
     where o.status <> 'cancelled' and (not public.payout_is_split(o.id) or o.status in ('processing', 'paid', 'failed'))
  ), rows as (
    select b.*,
           case when b.split then b.settled_minor when b.money_settled_at is not null then coalesce(b.provider_settled_minor, b.expected) end as settled,
           case
             when b.status = 'failed' then 'failed'
             when b.split then case
               when b.reconcile_state = 'difference' then 'difference'
               when b.status = 'processing' and b.settled_at is null
                    and b.released_at < timezone('utc', now()) - make_interval(days => s.payout_settle_after_days) then 'unsettled'
               when b.reconcile_state = 'matched' or b.status = 'paid' then 'matched'
               else 'open' end
             when b.money_settled_at is not null then
               case when coalesce(b.provider_settled_minor, b.expected) <> b.expected then 'difference' else 'matched' end
             when b.money_in_at < timezone('utc', now()) - make_interval(days => s.payout_settle_after_days) then 'unsettled'
             else 'open' end as state
      from base b
  )
  select jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(q.r order by q.sort_at desc) from (
        select jsonb_build_object(
                 'payout_id', r.id, 'reference', r.reference, 'booking_id', r.booking_id, 'stage', r.stage,
                 'method', r.method, 'status', r.status, 'split', r.split, 'payment_id', r.payment_id,
                 'expected_minor', r.expected, 'settled_minor', r.settled, 'difference_minor', r.settled - r.expected,
                 'state', r.state, 'attempts', r.attempts, 'last_error_code', r.last_error_code,
                 'released_at', r.released_at, 'money_in_at', r.money_in_at) as r, r.sort_at
          from rows r
         where p_state = 'all' or (p_state = 'attention' and r.state in ('difference', 'failed', 'unsettled')) or p_state = r.state
         order by r.sort_at desc
         limit 200) q), '[]'::jsonb),
    'totals', (
      select jsonb_build_object('expected_minor', coalesce(sum(t.expected), 0), 'settled_minor', coalesce(sum(t.settled), 0),
               'differences', count(*) filter (where t.state = 'difference'))
        -- A payment counts once however many payouts it funds.
        from (select distinct on (case when split then id else coalesce(payment_id, id) end) expected, settled, state
                from rows order by case when split then id else coalesce(payment_id, id) end) t),
    'settle_after_days', s.payout_settle_after_days)
    into v;
  return v;
end;
$$;
revoke all on function public.admin_payout_reconciliation(text) from public, anon;
grant execute on function public.admin_payout_reconciliation(text) to authenticated, service_role;
