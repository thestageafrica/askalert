-- Undo 536. Put the older functions and web app back first.
-- Lost for good: the list of late payments and what staff recorded, the list of bookings paid twice, and when payment pages were closed.
-- Look at Admin, Payments, "Late payments" first: nothing may still be waiting there.
select public.migration_patch('536', 'public.get_payment_invoice(uuid)', array[
$o$ || public.club_dollar_note(p.id) || public.late_payment_note(p.id);$o$,
$n$ || public.club_dollar_note(p.id);$n$]);
select public.migration_patch('536', 'public.service_record_payment_mismatch(text,text)', array[
$o$  if v_reason = 'late_payment' then return; end if;
  select coalesce((select p.id from public.payments p where p.tx_ref = p_tx_ref limit 1),$o$,
$n$  select coalesce((select p.id from public.payments p where p.tx_ref = p_tx_ref limit 1),$n$]);
select public.migration_patch('536', 'public.buyer_choose_split(uuid,integer)', array[
$o$  if v_plan is distinct from b.payout_plan then
    perform public.payment_link_refuse(p.id) from public.payments p
     where p.booking_id = b.id and public.payment_stage(p) = 'job' and p.status in ('pending', 'pending_payment', 'processing', 'failed') and public.payment_link_unchecked(p.id);
  end if;
  update public.bookings set payout_plan = v_plan,$o$,
$n$  update public.bookings set payout_plan = v_plan,$n$]);
select public.migration_patch('536', 'public.payout_fee_apply(uuid)', array[
$o$       and not public.payout_awaits_settlement(q.payment_id) and not public.payout_refund_open(q.payment_id)
       and not public.payout_paid_twice(q.booking_id, q.payment_id)$o$,
$n$       and not public.payout_awaits_settlement(q.payment_id) and not public.payout_refund_open(q.payment_id)$n$]);
select public.migration_patch('536', 'public.service_payout_transfer_claim(integer,integer)', array[
$o$       and not public.vendor_bank_payouts_paused(p.vendor_profile_id)
       and not public.payout_paid_twice(p.booking_id, p.payment_id)
       and not exists (select 1 from public.payouts tw where tw.carried_by = p.id and public.payout_paid_twice(tw.booking_id, tw.payment_id))$o$,
$n$       and not public.vendor_bank_payouts_paused(p.vendor_profile_id)$n$]);
select public.migration_patch('536', 'public.service_apply_flutterwave_charge_pre271(text,text,text,integer,text,text,bigint,integer,integer,integer,uuid)', array[
$o$     where id = v_pay.id and status in ('draft', 'pending', 'pending_payment', 'processing', 'failed');$o$,
$n$     where id = v_pay.id and status not in ('paid');$n$]);
select public.migration_patch('536', 'public.service_apply_flutterwave_charge_pre424(text,text,text,integer,text,text,bigint,integer,integer,integer,uuid,text,text,boolean,integer)', array[
$o$    update public.payment_attempts set status = 'completed', flw_tx_id = coalesce(p_flw_tx_id, flw_tx_id) where id = a.id;
    perform public.late_payment_store(p.id, 'taken_twice', p_tx_ref, p_flw_tx_id, p_provider_ref, p_amount_minor, p_currency, coalesce(p_app_fee_minor, 0) + coalesce(p_merchant_fee_minor, 0));
    begin$o$,
$n$    update public.payment_attempts set status = 'completed', flw_tx_id = coalesce(p_flw_tx_id, flw_tx_id) where id = a.id;
    begin$n$,
$o$  v_expected := coalesce(a.charge_minor, p.amount_minor + p.processing_fee_minor);
  v_res := public.late_charge_check(p, a.id, v_ok, p_tx_ref, p_provider_ref, p_provider_event_id, p_flw_status, p_flw_tx_id, p_amount_minor, p_currency,
    coalesce(p_app_fee_minor, 0) + coalesce(p_merchant_fee_minor, 0));
  if v_res is not null then return v_res; end if;$o$,
$n$  v_expected := coalesce(a.charge_minor, p.amount_minor + p.processing_fee_minor);$n$]);

drop trigger payments_check_old_link_new on public.payments;
drop trigger payments_check_old_link on public.payments;
drop trigger payments_paid_twice on public.payments;
drop trigger payouts_paid_twice_gate on public.payouts;
drop function public.admin_clear_paid_twice(uuid, text), public.admin_record_late_return(uuid, text, text), public.admin_late_payments(),
  public.late_payment_note(uuid), public.service_payment_link_closed(uuid), public.service_payment_link_opened(uuid, text, timestamptz),
  public.service_payment_link_start(uuid), public.payments_check_old_link(), public.payment_link_refuse(uuid), public.payment_link_unchecked(uuid),
  public.payouts_wait_for_paid_twice(), public.payout_paid_twice(uuid, uuid), public.payments_paid_twice(),
  public.late_charge_check(public.payments, uuid, boolean, text, text, text, text, bigint, integer, text, integer),
  public.late_payment_alert(public.payments, integer), public.late_payment_store(uuid, text, text, bigint, text, integer, text, integer),
  public.payment_siblings(public.payments), public.payment_stage(public.payments), public.payment_booking_id(public.payments);
drop table public.booking_paid_twice, public.late_payments;
alter table public.payment_attempts drop column link_started_at, drop column link_ends_at, drop column link_closed_at;
delete from public.notification_templates where event_key = 'payment.late_received';
notify pgrst, 'reload schema';
