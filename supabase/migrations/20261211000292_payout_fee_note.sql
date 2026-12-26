-- =============================================================================
-- Migration 292: the reason for a changed payout fee is internal. The vendor is told "Payout fee adjusted by
-- AskAlert" with the original fee and the fee charged, and an optional message written for them.
-- Down: supabase/rollbacks/20261211000292_payout_fee_note.down.sql
-- =============================================================================

alter table public.payouts
  add column if not exists fee_table_minor integer check (fee_table_minor >= 0),
  add column if not exists fee_vendor_message text check (char_length(fee_vendor_message) <= 140);
grant select (fee_table_minor, fee_vendor_message) on public.payouts to authenticated;
revoke select (fee_override_reason) on public.payouts from authenticated;

-- The fee from the table is kept when an admin replaces it.
update public.payouts p set fee_table_minor = (a.payload->>'table_fee_minor')::integer
  from public.audit_log a
 where a.table_name = 'payouts' and a.action = 'payout_fee_overridden' and a.record_id = p.id
   and p.fee_override_minor is not null and p.fee_table_minor is null;

create or replace function public.payouts_keep_table_fee()
returns trigger
language plpgsql set search_path = public
as $$
begin
  if old.fee_override_minor is null and new.fee_override_minor is not null then
    new.fee_table_minor := old.payout_fee_minor + old.stamp_duty_minor;
  end if;
  return new;
end;
$$;
revoke all on function public.payouts_keep_table_fee() from public, anon, authenticated;
create trigger payouts_keep_table_fee before update of fee_override_minor on public.payouts
  for each row execute function public.payouts_keep_table_fee();

-- The override form takes a message for the vendor, masked like chat text. -----------------------------
alter function public.admin_mark_payout_paid_manually(uuid, text, text, integer, text) rename to admin_mark_payout_paid_manually_pre292;
revoke all on function public.admin_mark_payout_paid_manually_pre292(uuid, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.admin_mark_payout_paid_manually_pre292(uuid, text, text, integer, text) to service_role;

create function public.admin_mark_payout_paid_manually(
  p_payout_id uuid, p_reason text, p_bank_reference text,
  p_fee_override_minor integer default null, p_fee_reason text default null, p_fee_vendor_message text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_message text := btrim(regexp_replace(coalesce(p_fee_vendor_message, ''), '[[:cntrl:][:space:]]+', ' ', 'g'));
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'super_admin_required' using errcode = '42501';
  end if;
  if char_length(v_message) > 140 then
    raise exception 'message_too_long' using errcode = '22023';
  end if;
  if p_fee_override_minor is not null and v_message <> '' then
    v_message := btrim(left(public.mask_street_address(public.conversation_hub_mask_body(v_message)->>'body'), 140));
    -- Set first, so the "paid" notice carries it. A refusal below undoes it with everything else.
    update public.payouts set fee_vendor_message = v_message where id = p_payout_id and status in ('pending', 'processing');
  end if;
  v := public.admin_mark_payout_paid_manually_pre292(p_payout_id, p_reason, p_bank_reference, p_fee_override_minor, p_fee_reason);
  -- Nothing was paid, so there is no changed fee to explain.
  update public.payouts set fee_vendor_message = null where id = p_payout_id and fee_override_minor is null;
  return v;
end;
$$;
revoke all on function public.admin_mark_payout_paid_manually(uuid, text, text, integer, text, text) from public, anon;
grant execute on function public.admin_mark_payout_paid_manually(uuid, text, text, integer, text, text) to authenticated, service_role;

-- Notices. ----------------------------------------------------------------------------------------------
create or replace function public.payout_notice_fee_line()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  p public.payouts;
  v_gross integer;
  v_fee integer;
  v_changed boolean;
begin
  if new.dedupe_key ~ '^payout_(processing|paid):[0-9a-f-]{36}$' then
    select * into p from public.payouts where id = split_part(new.dedupe_key, ':', 2)::uuid;
    v_fee := p.payout_fee_minor + p.stamp_duty_minor;
    v_gross := p.amount_minor + p.carried_in_minor;
    v_changed := p.fee_override_minor is not null;
    if v_changed or v_fee > 0 or p.carried_in_minor > 0 then
      new.body := replace(new.body, public.format_naira_minor(p.amount_minor), public.format_naira_minor(v_gross))
        || case when v_changed then
             ' Payout fee adjusted by AskAlert: original fee ' || public.format_naira_minor(coalesce(p.fee_table_minor, v_fee))
             || ', fee charged ' || public.format_naira_minor(v_fee) || '.'
           else ' Payout fee: ' || public.format_naira_minor(v_fee) || ', the cost of sending money to your bank.' end
        || ' You receive ' || public.format_naira_minor(v_gross - v_fee) || '.'
        || case when v_changed and p.fee_vendor_message is not null then ' Message from AskAlert: ' || p.fee_vendor_message else '' end;
      new.data := coalesce(new.data, '{}'::jsonb) || jsonb_build_object(
        'amount', public.format_naira_minor(v_gross - v_fee), 'amount_minor', v_gross - v_fee,
        'payout_gross_minor', v_gross, 'payout_fee_minor', v_fee);
      if v_changed then
        new.data := new.data || jsonb_strip_nulls(jsonb_build_object(
          'payout_fee_original_minor', coalesce(p.fee_table_minor, v_fee), 'payout_fee_message', p.fee_vendor_message));
      end if;
    end if;
  end if;
  return new;
end;
$$;

do $do$
declare
  v_def text := pg_get_functiondef('public.vendor_event_email_facts(uuid)'::regprocedure);
  v_new text := replace(v_def, $a$'payoutFeeMinor', (v_data->>'payout_fee_minor')::bigint);$a$,
    $b$'payoutFeeMinor', (v_data->>'payout_fee_minor')::bigint)
      || jsonb_strip_nulls(jsonb_build_object('payoutFeeOriginalMinor', (v_data->>'payout_fee_original_minor')::bigint,
           'payoutFeeMessage', v_data->>'payout_fee_message'));$b$);
begin
  if v_new = v_def then raise exception 'vendor_event_email_facts did not match'; end if;
  execute v_new;
end $do$;

-- What the vendor reads. ---------------------------------------------------------------------------------
alter function public.vendor_list_earnings() rename to vendor_list_earnings_pre292;
revoke all on function public.vendor_list_earnings_pre292() from public, anon, authenticated;
grant execute on function public.vendor_list_earnings_pre292() to service_role;
create function public.vendor_list_earnings()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  -- The older function returns only the signed-in vendor's rows.
  v jsonb := public.vendor_list_earnings_pre292();
begin
  if jsonb_typeof(v) <> 'array' then
    return v;
  end if;
  return coalesce((
    select jsonb_agg(x.v || case when p.fee_override_minor is null then '{}'::jsonb else
             jsonb_build_object('fee_original_minor', p.fee_table_minor, 'fee_message', p.fee_vendor_message) end order by x.n)
      from jsonb_array_elements(v) with ordinality as x(v, n)
      join public.payouts p on p.id = (x.v->>'id')::uuid), '[]'::jsonb);
end;
$$;
revoke all on function public.vendor_list_earnings() from public, anon;
grant execute on function public.vendor_list_earnings() to authenticated, service_role;

-- Admins keep the reason, on the payout card. -------------------------------------------------------------
create or replace function public.admin_payout_handling(p_ids uuid[])
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_object_agg(o.id, jsonb_build_object(
             'method', o.handled_method,
             'handled_by', case when o.handled_by is null then null else coalesce(nullif(p.display_name, ''), 'Admin') end,
             'scheduled', o.handled_by_schedule,
             'handled_at', o.handled_at,
             'bank_reference', o.manual_reference,
             'fee_change', case when o.fee_override_minor is not null then jsonb_build_object('original_minor', o.fee_table_minor,
               'fee_minor', o.fee_override_minor, 'reason', o.fee_override_reason, 'message', o.fee_vendor_message) end))
      from public.payouts o
      left join public.profiles p on p.id = o.handled_by
     -- A payout waiting again after a refused transfer has not been handled yet.
     where o.id = any(p_ids) and o.status in ('processing', 'paid', 'failed')), '{}'::jsonb);
end;
$$;
