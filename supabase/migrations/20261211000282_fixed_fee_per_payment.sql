-- =============================================================================
-- Migration 282: a fixed fee per payment, inside the processing fee.
--
-- rate_settings.proc_fee_fixed_minor (kobo, 0 to 100000, default 0) covers per-payment costs such as stamp duty. It is
-- added to the net before the gross-up and shows only as part of the processing fee. Snapshotted, so it reaches
-- new payments only. The three functions are those of migration 281 with this added.
-- Down: supabase/rollbacks/20261211000282_fixed_fee_per_payment.down.sql
-- =============================================================================

alter table public.rate_settings add column if not exists proc_fee_fixed_minor integer not null default 0
  check (proc_fee_fixed_minor between 0 and 100000);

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
    select s.*, case when s.enabled then
             case when coalesce((p_snapshot->>'round_to_naira')::boolean, false)
               -- Up to the next whole naira; the extra kobo are part of the fee line.
               then (public.processing_gross_minor(p_net_minor::bigint + coalesce((p_snapshot->>'fixed_fee_minor')::integer, 0), s.bps, s.vat_bps, s.line_bps) + 99) / 100 * 100
               else public.processing_gross_minor(p_net_minor::bigint + coalesce((p_snapshot->>'fixed_fee_minor')::integer, 0), s.bps, s.vat_bps, s.line_bps) end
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
    'tolerance_minor', p_rates.shortfall_tolerance_minor,
    'round_to_naira', p_rates.round_total_to_naira,
    'fixed_fee_minor', p_rates.proc_fee_fixed_minor);
$$;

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
      ('shortfall_tolerance_minor', 0, 10000), ('min_commission_minor', 0, 10000000), ('proc_fee_fixed_minor', 0, 100000)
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
  if p_patch ? 'round_total_to_naira' and jsonb_typeof(p_patch->'round_total_to_naira') <> 'boolean' then
    raise exception 'out_of_bounds: round_total_to_naira' using errcode = '22023';
  end if;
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
    min_commission_minor = coalesce((p_patch->>'min_commission_minor')::integer, v_old.min_commission_minor),
    round_total_to_naira = coalesce((p_patch->>'round_total_to_naira')::boolean, v_old.round_total_to_naira),
    proc_fee_fixed_minor = coalesce((p_patch->>'proc_fee_fixed_minor')::integer, v_old.proc_fee_fixed_minor)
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
