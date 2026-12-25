-- =============================================================================
-- Migration 270: the buyer pays the payment processing fee.
--
-- payments.amount_minor stays what it was (the price plus VAT on AskAlert's fee). The processing fee is held apart in
-- payments.processing_fee_minor and only the charge sent to Flutterwave includes it, so commission, VAT, payouts and
-- ledger figures are computed on the price as before.
--
--   gross = ceil(net * 10^12 / (10^12 - fee_bps * (10000 + fee_vat_bps) * (10000 + line_vat_bps)))
--   fee line = gross - net
--
-- Every new payment takes a snapshot of the rates and method lists. Older rows have none and are charged as before.
-- Down: supabase/rollbacks/20261211000270_processing_fee_settings_and_charge.down.sql
-- =============================================================================

alter table public.rate_settings
  add column if not exists proc_fee_local_bps integer not null default 200 check (proc_fee_local_bps between 0 and 1000),
  add column if not exists proc_fee_intl_bps integer not null default 480 check (proc_fee_intl_bps between 0 and 2000),
  add column if not exists proc_fee_vat_bps integer not null default 750 check (proc_fee_vat_bps between 0 and 2500),
  add column if not exists proc_fee_purposes jsonb not null default '{}'::jsonb,
  add column if not exists proc_methods_local text[] not null default '{card,banktransfer,ussd}',
  add column if not exists proc_methods_intl text[] not null default '{card}',
  -- 500,000 naira. Owner to confirm with Flutterwave.
  add column if not exists bank_transfer_max_minor bigint not null default 50000000 check (bank_transfer_max_minor between 0 and 1000000000),
  add column if not exists proc_excess_handling text not null default 'refund' check (proc_excess_handling in ('refund', 'credit')),
  add column if not exists shortfall_wait_hours integer not null default 24 check (shortfall_wait_hours between 1 and 168),
  -- Differences up to this are rounding, not a shortfall or an excess.
  add column if not exists shortfall_tolerance_minor integer not null default 100 check (shortfall_tolerance_minor between 0 and 10000),
  add column if not exists payout_requires_settlement boolean not null default true,
  -- The owner's accountant must confirm before this is switched on.
  add column if not exists proc_fee_is_vatable boolean not null default false,
  add column if not exists proc_fee_refund_policy jsonb not null
    default '{"buyer_cancels":"never","vendor_fails":"never","askalert_error":"never","dispute":"never"}'::jsonb,
  add column if not exists min_commission_minor integer not null default 0 check (min_commission_minor between 0 and 10000000);

alter table public.payments
  add column if not exists processing_snapshot jsonb,
  add column if not exists processing_method_group text check (processing_method_group in ('local', 'international')),
  add column if not exists processing_fee_minor integer not null default 0 check (processing_fee_minor >= 0),
  add column if not exists processing_fee_vat_minor integer not null default 0 check (processing_fee_vat_minor >= 0);

alter table public.payment_attempts
  add column if not exists method_group text check (method_group in ('local', 'international')),
  add column if not exists charge_minor integer check (charge_minor > 0),
  add column if not exists fee_minor integer not null default 0 check (fee_minor >= 0),
  add column if not exists fee_vat_minor integer not null default 0 check (fee_vat_minor >= 0);

-- ---------------------------------------------------------------------------
-- The formula. Integer kobo in and out.
-- ---------------------------------------------------------------------------
create or replace function public.processing_gross_minor(
  p_net_minor bigint, p_fee_bps integer, p_fee_vat_bps integer, p_line_vat_bps integer default 0)
returns bigint
language sql immutable set search_path = public
as $$
  select case
    when p_net_minor is null or p_net_minor <= 0 then coalesce(p_net_minor, 0)
    else div(p_net_minor::numeric * 1000000000000 + d - 1, d)::bigint
  end
  from (select 1000000000000 - p_fee_bps::numeric * (10000 + p_fee_vat_bps) * (10000 + p_line_vat_bps) as d) x;
$$;
revoke all on function public.processing_gross_minor(bigint, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.processing_gross_minor(bigint, integer, integer, integer) to service_role;

-- The line for one method group, from a snapshot. transfer_unavailable: the total is above the bank transfer limit.
create or replace function public.processing_line(p_snapshot jsonb, p_net_minor integer, p_group text)
returns jsonb
language sql immutable set search_path = public
as $$
  with s as (
    select coalesce((p_snapshot->>'enabled')::boolean, false) as enabled,
           case when p_group = 'international' then (p_snapshot->>'intl_bps')::integer else (p_snapshot->>'local_bps')::integer end as bps,
           coalesce((p_snapshot->>'fee_vat_bps')::integer, 0) as vat_bps,
           coalesce((p_snapshot->>'line_vat_bps')::integer, 0) as line_bps,
           coalesce(case when p_group = 'international' then p_snapshot->'methods_intl' else p_snapshot->'methods_local' end,
                    '[]'::jsonb) as methods,
           coalesce((p_snapshot->>'bank_transfer_max_minor')::bigint, 0) as transfer_max
  ), g as (
    select s.*, case when s.enabled then public.processing_gross_minor(p_net_minor, s.bps, s.vat_bps, s.line_bps)
                     else p_net_minor end as gross
      from s
  )
  select jsonb_build_object(
    'group', p_group,
    'fee_minor', gross - p_net_minor,
    'fee_vat_minor', floor((gross - p_net_minor)::numeric * line_bps / (10000 + line_bps) + 0.5)::integer,
    'total_minor', gross,
    'methods', case when gross > transfer_max then methods - 'banktransfer' else methods end,
    'transfer_unavailable', gross > transfer_max and methods ? 'banktransfer')
  from g;
$$;
revoke all on function public.processing_line(jsonb, integer, text) from public, anon, authenticated;
grant execute on function public.processing_line(jsonb, integer, text) to service_role;

create or replace function public.processing_snapshot_for(p_rates public.rate_settings, p_purpose text)
returns jsonb
language sql immutable set search_path = public
as $$
  select jsonb_build_object(
    'enabled', coalesce((p_rates.proc_fee_purposes->>p_purpose)::boolean, true),
    'local_bps', p_rates.proc_fee_local_bps,
    'intl_bps', p_rates.proc_fee_intl_bps,
    'fee_vat_bps', p_rates.proc_fee_vat_bps,
    'line_vat_bps', case when p_rates.proc_fee_is_vatable then round(p_rates.vat_pct * 100)::integer else 0 end,
    'methods_local', to_jsonb(p_rates.proc_methods_local),
    'methods_intl', to_jsonb(p_rates.proc_methods_intl),
    'bank_transfer_max_minor', p_rates.bank_transfer_max_minor,
    'refund_policy', p_rates.proc_fee_refund_policy,
    'excess_handling', p_rates.proc_excess_handling,
    'wait_hours', p_rates.shortfall_wait_hours,
    'tolerance_minor', p_rates.shortfall_tolerance_minor);
$$;
revoke all on function public.processing_snapshot_for(public.rate_settings, text) from public, anon, authenticated;
grant execute on function public.processing_snapshot_for(public.rate_settings, text) to service_role;

create or replace function public.payments_take_processing_snapshot()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_rates public.rate_settings;
begin
  if new.processing_snapshot is null then
    select * into v_rates from public.get_active_rate_settings();
    if v_rates.id is not null then
      new.processing_snapshot := public.processing_snapshot_for(v_rates, new.purpose);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.payments_take_processing_snapshot() from public, anon, authenticated;
drop trigger if exists payments_processing_snapshot on public.payments;
create trigger payments_processing_snapshot before insert on public.payments
  for each row execute function public.payments_take_processing_snapshot();

-- ---------------------------------------------------------------------------
-- What the payer reads before choosing, and after paying.
-- ---------------------------------------------------------------------------
create or replace function public.get_payment_processing(p_payment_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  p public.payments;
  v_open boolean;
begin
  select * into p from public.payments where id = p_payment_id;
  -- A missing id and somebody else's id get the same answer.
  if p.id is null or not (coalesce(auth.role(), '') = 'service_role'
       or (v_uid is not null and (p.buyer_user_id is not distinct from v_uid or public.is_admin()))) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_open := p.status in ('pending', 'pending_payment', 'processing', 'failed');
  return jsonb_build_object(
    'ok', true,
    'status', p.status,
    'enabled', coalesce((p.processing_snapshot->>'enabled')::boolean, false),
    'price_minor', p.amount_minor,
    'fee_minor', case when v_open then null else p.processing_fee_minor end,
    'fee_vat_minor', case when v_open then null else p.processing_fee_vat_minor end,
    'total_minor', case when v_open then null else p.amount_minor + p.processing_fee_minor end,
    'method_group', p.processing_method_group,
    'options', case
      when not v_open or not coalesce((p.processing_snapshot->>'enabled')::boolean, false) then '[]'::jsonb
      when p.processing_snapshot->>'forced_group' is not null then
        jsonb_build_array(public.processing_line(p.processing_snapshot, p.amount_minor, p.processing_snapshot->>'forced_group'))
      else jsonb_build_array(
        public.processing_line(p.processing_snapshot, p.amount_minor, 'local'),
        public.processing_line(p.processing_snapshot, p.amount_minor, 'international'))
    end);
end;
$$;
revoke all on function public.get_payment_processing(uuid) from public, anon;
grant execute on function public.get_payment_processing(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Checkout: record the choice and make the attempt whose amount the charge must match.
-- ---------------------------------------------------------------------------
create or replace function public.prepare_payment_charge(p_payment_id uuid, p_group text default 'local')
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  p public.payments;
  a public.payment_attempts;
  v_group text := p_group;
  v_line jsonb;
  v_why text;
  v_fee integer;
  v_fee_vat integer;
  v_charge integer;
  v_reused boolean := true;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into p from public.payments where id = p_payment_id for update;
  if p.id is null or p.buyer_user_id is distinct from v_uid then
    raise exception 'invoice_forbidden' using errcode = '42501';
  end if;
  if p_group is null or p_group not in ('local', 'international') then
    raise exception 'invalid_method_group' using errcode = '22023';
  end if;
  v_why := public.payment_lock_reason(p_payment_id);
  if v_why is not null or p.status not in ('pending', 'pending_payment', 'processing', 'failed') then
    raise exception 'invoice_not_payable: %', coalesce(v_why, p.status) using errcode = '22023';
  end if;
  if p.expires_at is not null and p.expires_at < timezone('utc', now()) then
    raise exception 'invoice_expired' using errcode = '22023';
  end if;
  v_group := coalesce(p.processing_snapshot->>'forced_group', v_group);
  v_line := public.processing_line(coalesce(p.processing_snapshot, '{}'::jsonb), p.amount_minor, v_group);
  v_fee := (v_line->>'fee_minor')::integer;
  v_fee_vat := (v_line->>'fee_vat_minor')::integer;
  v_charge := p.amount_minor + v_fee;

  select * into a from public.payment_attempts
   where payment_id = p.id and status = 'open' and method_group = v_group and charge_minor = v_charge
     and created_at > timezone('utc', now()) - interval '15 minutes'
   order by created_at desc limit 1;
  if a.id is null then
    v_reused := false;
    insert into public.payment_attempts (payment_id, tx_ref, method_group, charge_minor, fee_minor, fee_vat_minor)
    values (p.id, 'aa_' || p.purpose || '_' || replace(v_uid::text, '-', '') || '_'
                  || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10),
            v_group, v_charge, v_fee, v_fee_vat)
    returning * into a;
  end if;

  update public.payments
     set status = case when status in ('pending', 'pending_payment', 'failed') then 'processing' else status end,
         tx_ref = a.tx_ref,
         processing_method_group = v_group,
         processing_fee_minor = v_fee,
         processing_fee_vat_minor = v_fee_vat
   where id = p.id;

  return jsonb_build_object(
    'attempt_id', a.id, 'tx_ref', a.tx_ref, 'checkout_url', a.checkout_url, 'idempotent', v_reused,
    'charge_minor', v_charge, 'fee_minor', v_fee,
    -- Empty when no list applies: the provider then offers what its dashboard allows.
    'payment_options', case when p.processing_snapshot is null then '[]'::jsonb else v_line->'methods' end);
end;
$$;
revoke all on function public.prepare_payment_charge(uuid, text) from public, anon;
grant execute on function public.prepare_payment_charge(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Minimum commission per payment (default 0, which changes nothing).
-- ---------------------------------------------------------------------------
alter function public.split_payment(integer, text, jsonb, integer, integer) rename to split_payment_pre270;

create or replace function public.split_payment(
  p_amount_minor integer, p_purpose text, p_settings jsonb,
  p_credited_commission integer default 0, p_full_job_price_minor integer default null)
returns jsonb
language plpgsql immutable
as $$
declare
  v jsonb := public.split_payment_pre270(p_amount_minor, p_purpose, p_settings, p_credited_commission, p_full_job_price_minor);
  v_min integer := coalesce((p_settings->>'min_commission_minor')::integer, 0);
  v_comm integer;
  v_vat integer;
  v_vendor integer;
begin
  if v_min <= (v->>'commission_minor')::integer or p_purpose in ('buyer_starter', 'vendor_pro', 'credit_topup', 'plan') then
    return v;
  end if;
  v_comm := least(v_min, p_amount_minor);
  v_vat := case when (v->>'vat_enabled')::boolean then floor(v_comm * (v->>'vat_pct')::numeric / 100.0 + 0.5)::integer else 0 end;
  v_vendor := p_amount_minor - v_comm - case when (v->>'vat_on_top')::boolean then 0 else v_vat end
              - case when v->>'fee_bearer' = 'vendor' then (v->>'processor_fee_minor')::integer else 0 end;
  if v_vendor < 0 then
    return v;
  end if;
  return v || jsonb_build_object(
    'commission_minor', v_comm, 'vat_minor', v_vat, 'vendor_amount_minor', v_vendor,
    'platform_net_minor', v_comm - case when v->>'fee_bearer' = 'platform' then (v->>'processor_fee_minor')::integer else 0 end,
    'gross_minor', p_amount_minor + case when (v->>'vat_on_top')::boolean then v_vat else 0 end);
end;
$$;
revoke all on function public.split_payment(integer, text, jsonb, integer, integer) from public, anon, authenticated;
grant execute on function public.split_payment(integer, text, jsonb, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- The admin rates screen: every figure, super admin only, with a reason, bounds and an audit row.
-- ---------------------------------------------------------------------------
alter function public.admin_update_rate_settings(jsonb, timestamptz, text) rename to admin_update_rate_settings_pre270;
revoke all on function public.admin_update_rate_settings_pre270(jsonb, timestamptz, text) from public, anon, authenticated;
grant execute on function public.admin_update_rate_settings_pre270(jsonb, timestamptz, text) to service_role;

create or replace function public.admin_update_rate_settings(
  p_patch jsonb, p_effective_from timestamptz default null, p_note text default '')
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_old public.rate_settings;
  v_new public.rate_settings;
  v_res jsonb;
  v_reason text := btrim(coalesce(nullif(p_note, ''), p_patch->>'note', ''));
  v_key text;
  v_bound record;
  v_list jsonb;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied: only admin_super may update rate settings' using errcode = '42501';
  end if;
  if char_length(v_reason) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  for v_bound in
    select * from (values
      ('commission_pct', 0, 50), ('vat_pct', 0, 25), ('insp_fee_platform_share_pct', 0, 100),
      ('insp_fee_platform_min_minor', 0, 10000000), ('staged_fee_pct', 0, 10),
      ('staged_fee_min_minor', 0, 10000000), ('staged_fee_max_minor', 0, 100000000),
      ('proc_fee_local_bps', 0, 1000), ('proc_fee_intl_bps', 0, 2000), ('proc_fee_vat_bps', 0, 2500),
      ('bank_transfer_max_minor', 0, 1000000000), ('shortfall_wait_hours', 1, 168),
      ('shortfall_tolerance_minor', 0, 10000), ('min_commission_minor', 0, 10000000)
    ) as b(key, lo, hi)
  loop
    if p_patch ? v_bound.key and p_patch->>v_bound.key is not null
       and ((p_patch->>v_bound.key)::numeric < v_bound.lo or (p_patch->>v_bound.key)::numeric > v_bound.hi) then
      raise exception 'out_of_bounds: % must be between % and %', v_bound.key, v_bound.lo, v_bound.hi using errcode = '22023';
    end if;
  end loop;
  foreach v_key in array array['proc_methods_local', 'proc_methods_intl'] loop
    if p_patch ? v_key then
      v_list := p_patch->v_key;
      if jsonb_typeof(v_list) <> 'array' or jsonb_array_length(v_list) = 0
         or exists (select 1 from jsonb_array_elements_text(v_list) m
                     where m not in ('card', 'banktransfer', 'ussd', 'account', 'applepay', 'googlepay')) then
        raise exception 'out_of_bounds: % is not a list of known payment methods', v_key using errcode = '22023';
      end if;
    end if;
  end loop;
  if p_patch ? 'proc_fee_purposes' and (jsonb_typeof(p_patch->'proc_fee_purposes') <> 'object'
       or exists (select 1 from jsonb_each(p_patch->'proc_fee_purposes') e where jsonb_typeof(e.value) <> 'boolean')) then
    raise exception 'out_of_bounds: proc_fee_purposes' using errcode = '22023';
  end if;
  if p_patch ? 'proc_fee_refund_policy' and (jsonb_typeof(p_patch->'proc_fee_refund_policy') <> 'object'
       or exists (select 1 from jsonb_each_text(p_patch->'proc_fee_refund_policy') e
                   where e.key not in ('buyer_cancels', 'vendor_fails', 'askalert_error', 'dispute')
                      or e.value not in ('never', 'always', 'provider_returns'))) then
    raise exception 'out_of_bounds: proc_fee_refund_policy' using errcode = '22023';
  end if;

  select * into v_old from public.get_active_rate_settings();
  v_res := public.admin_update_rate_settings_pre270(p_patch, p_effective_from, v_reason);
  -- The older copy knows only the older columns, so these are carried over here.
  update public.rate_settings set
    proc_fee_local_bps = coalesce((p_patch->>'proc_fee_local_bps')::integer, v_old.proc_fee_local_bps),
    proc_fee_intl_bps = coalesce((p_patch->>'proc_fee_intl_bps')::integer, v_old.proc_fee_intl_bps),
    proc_fee_vat_bps = coalesce((p_patch->>'proc_fee_vat_bps')::integer, v_old.proc_fee_vat_bps),
    proc_fee_purposes = v_old.proc_fee_purposes || coalesce(p_patch->'proc_fee_purposes', '{}'::jsonb),
    proc_methods_local = case when p_patch ? 'proc_methods_local'
      then array(select jsonb_array_elements_text(p_patch->'proc_methods_local')) else v_old.proc_methods_local end,
    proc_methods_intl = case when p_patch ? 'proc_methods_intl'
      then array(select jsonb_array_elements_text(p_patch->'proc_methods_intl')) else v_old.proc_methods_intl end,
    bank_transfer_max_minor = coalesce((p_patch->>'bank_transfer_max_minor')::bigint, v_old.bank_transfer_max_minor),
    proc_excess_handling = coalesce(p_patch->>'proc_excess_handling', v_old.proc_excess_handling),
    shortfall_wait_hours = coalesce((p_patch->>'shortfall_wait_hours')::integer, v_old.shortfall_wait_hours),
    shortfall_tolerance_minor = coalesce((p_patch->>'shortfall_tolerance_minor')::integer, v_old.shortfall_tolerance_minor),
    payout_requires_settlement = coalesce((p_patch->>'payout_requires_settlement')::boolean, v_old.payout_requires_settlement),
    proc_fee_is_vatable = coalesce((p_patch->>'proc_fee_is_vatable')::boolean, v_old.proc_fee_is_vatable),
    proc_fee_refund_policy = v_old.proc_fee_refund_policy || coalesce(p_patch->'proc_fee_refund_policy', '{}'::jsonb),
    min_commission_minor = coalesce((p_patch->>'min_commission_minor')::integer, v_old.min_commission_minor)
  where id = (v_res->>'id')::uuid
  returning * into v_new;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'payment_figures_changed', 'rate_settings', v_new.id, (
    select jsonb_build_object('reason', left(v_reason, 500),
             'old', coalesce(jsonb_object_agg(n.key, o.value), '{}'::jsonb),
             'new', coalesce(jsonb_object_agg(n.key, n.value), '{}'::jsonb))
      from jsonb_each(to_jsonb(v_new)) n join jsonb_each(to_jsonb(v_old)) o using (key)
     where n.value is distinct from o.value
       and n.key not in ('id', 'effective_from', 'created_at', 'created_by', 'note')));
  return v_res;
end;
$$;
revoke all on function public.admin_update_rate_settings(jsonb, timestamptz, text) from public, anon;
grant execute on function public.admin_update_rate_settings(jsonb, timestamptz, text) to authenticated, service_role;

-- Preview: what a buyer would pay now, line by line.
create or replace function public.admin_preview_payment(p_amount_minor integer, p_purpose text, p_job_price_minor integer default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  r public.rate_settings;
  v_split jsonb;
  v_snapshot jsonb;
  v_vat integer;
  v_price integer;
  v_plan boolean := p_purpose in ('buyer_starter', 'vendor_pro', 'credit_topup', 'plan');
begin
  if not public.is_admin() then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 or p_amount_minor > 1000000000 then
    raise exception 'out_of_bounds: amount' using errcode = '22023';
  end if;
  select * into r from public.get_active_rate_settings();
  v_split := public.split_payment(p_amount_minor, p_purpose, to_jsonb(r), 0,
    case when p_purpose = 'inspection_balance' then coalesce(p_job_price_minor, p_amount_minor) end);
  v_vat := case
    when v_plan and r.prices_include_vat then 0
    when v_plan or (v_split->>'vat_on_top')::boolean then (v_split->>'vat_minor')::integer
    else 0 end;
  v_price := p_amount_minor + v_vat;
  v_snapshot := public.processing_snapshot_for(r, p_purpose);
  return jsonb_build_object(
    'ok', true, 'amount_minor', p_amount_minor, 'vat_on_top_minor', v_vat, 'price_minor', v_price,
    'commission_minor', (v_split->>'commission_minor')::integer,
    'vendor_amount_minor', (v_split->>'vendor_amount_minor')::integer,
    'local', public.processing_line(v_snapshot, v_price, 'local'),
    'international', public.processing_line(v_snapshot, v_price, 'international'));
end;
$$;
revoke all on function public.admin_preview_payment(integer, text, integer) from public, anon;
grant execute on function public.admin_preview_payment(integer, text, integer) to authenticated, service_role;
