-- =============================================================================
-- Migration 246: the refund rules a buyer reads before paying.
--
-- get_refund_rules(payment) or get_refund_rules(null, quote) answers only the buyer who pays, and staff. The sentences
-- describe what the refund code does (migrations 008 and 037) with the admin settings of the moment:
--   * an early cancellation returns the whole fee,
--   * a late one returns late_cancel_refund_pct of the fee less AskAlert's share (the share is never stated),
--   * no refund is sent until staff approve it.
-- get_booking_refund_rules stays service-only.
-- Down: supabase/rollbacks/20261211000246_refund_rules_before_paying.down.sql
-- =============================================================================

create or replace function public.get_refund_rules(p_payment_id uuid default null, p_quote_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid        uuid := auth.uid();
  v_service    boolean := coalesce(auth.role(), '') = 'service_role';
  s            public.booking_policy_settings;
  v_pay        public.payments;
  v_quote      public.quotes;
  v_kind       text;
  v_commission integer;
  v_bd         jsonb;
  v_vat        text;
  v_pct        text;
  v_early      text;
  v_late       text;
  v_approval   constant text := 'Our team checks each refund before it is sent. It goes back the way you paid.';
  v_rules      jsonb;
begin
  if v_uid is null and not v_service then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if (p_payment_id is null) = (p_quote_id is null) then
    raise exception 'one_id_required' using errcode = '22023';
  end if;

  -- A missing id and somebody else's id get the same answer.
  if p_payment_id is not null then
    select * into v_pay from public.payments where id = p_payment_id;
    if v_pay.id is null or not (v_service or v_pay.buyer_user_id is not distinct from v_uid or public.is_admin()) then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
    v_commission := v_pay.commission_minor;
    if v_pay.purpose = 'inspection_fee' then
      v_kind := case when exists (
        select 1 from public.bookings b
         where b.visit_only
           and (b.id = v_pay.booking_id
                or (v_pay.inspection_booking_id is not null and b.inspection_booking_id = v_pay.inspection_booking_id))
      ) then 'viewing' else 'inspection' end;
    elsif v_pay.purpose in ('inspection_balance', 'service_payment', 'change_order', 'booking', 'job_balance') then
      v_kind := 'job';
    end if;
    v_bd := v_pay.breakdown_snapshot;
    if coalesce((v_bd->>'vat_enabled')::boolean, false) and coalesce((v_bd->>'vat_minor')::integer, 0) > 0 then
      v_vat := format('%s (%s%%, %s). A full refund includes it.',
        coalesce(nullif(v_bd->>'vat_label', ''), 'VAT'), v_bd->>'vat_pct',
        case when coalesce((v_bd->>'vat_inclusive')::boolean, false) then 'included in the total' else 'added' end);
    end if;
  else
    select * into v_quote from public.quotes where id = p_quote_id;
    if v_quote.id is null or not (v_service or public.buyer_owns_request(v_quote.request_id, v_uid) or public.is_admin()) then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
    v_kind := case
      when v_quote.kind is distinct from 'inspection_offer' then 'job'
      when (public.viewing_rules_for_request(v_quote.request_id)).visit_only then 'viewing'
      else 'inspection' end;
    v_vat := 'The invoice shows any VAT before you pay.';
  end if;

  if v_kind is null then
    return jsonb_build_object('ok', true, 'kind', null, 'rules', '[]'::jsonb, 'vat_note', null);
  end if;

  select * into s from public.booking_policy_settings where id = 'default';
  v_pct := rtrim(rtrim(s.late_cancel_refund_pct::text, '0'), '.');
  v_early := case when s.cancel_free_hours = 0
    then 'Cancel before the visit time and you get the whole fee back.'
    else format('Cancel at least %s hours before the visit and you get the whole fee back.', s.cancel_free_hours) end;
  v_late := case
    when s.late_cancel_refund_pct = 0 then 'Cancel later than that and the fee is not returned.'
    when coalesce(v_commission, 1) = 0 and s.late_cancel_refund_pct = 100 then 'Cancel later than that and you still get the whole fee back.'
    when coalesce(v_commission, 1) = 0 then format('Cancel later than that and you get %s%% of the fee back.', v_pct)
    when s.late_cancel_refund_pct = 100 then 'Cancel later than that and you get the fee back less a late cancellation charge.'
    else format('Cancel later than that and you get back %s%% of what is left after a late cancellation charge.', v_pct) end;

  v_rules := case v_kind
    when 'inspection' then jsonb_build_array(
      format('You get the whole fee back if the vendor does not show up, cancels, or sends no job price within %s days of the visit.', s.no_job_price_days),
      v_early, v_late,
      'If you decline the job after the visit, the fee is not returned. It pays for the visit.',
      'If you hire this vendor, the whole fee counts toward the job price.',
      v_approval)
    when 'viewing' then jsonb_build_array(
      'This fee pays for the viewing only. It does not count toward rent or a price.',
      'You get the whole fee back if the vendor does not show up or cancels.',
      v_early, v_late,
      'If you view and decide not to go ahead, the fee is not returned.',
      v_approval)
    else jsonb_build_array(
      'If the job is not done, or something is wrong, report it on your booking. Our team checks and decides any refund.',
      format('When the vendor marks the job done, you have %s hours to confirm it or report a problem. After that it counts as done.', s.job_auto_confirm_hours),
      'Changing your mind after you pay does not return the money by itself.',
      v_approval)
  end;

  return jsonb_build_object('ok', true, 'kind', v_kind, 'rules', v_rules, 'vat_note', v_vat);
end;
$$;
revoke all on function public.get_refund_rules(uuid, uuid) from public, anon;
grant execute on function public.get_refund_rules(uuid, uuid) to authenticated, service_role;
