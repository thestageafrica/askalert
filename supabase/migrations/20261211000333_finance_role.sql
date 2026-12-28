-- A fifth staff role, admin_finance: money duties without super admin. is_admin() still means the first four, so
-- finance is refused everywhere it is not named here. Functions are restated from the live definitions with only
-- their guards changed (and, where noted in docs/ADMIN_ROLES.md, what finance may see or send).

alter table public.user_roles drop constraint user_roles_role_check;
alter table public.user_roles add constraint user_roles_role_check check (role in ('buyer', 'vendor', 'admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly'));
alter table public.admin_invitations drop constraint admin_invitations_role_check;
alter table public.admin_invitations add constraint admin_invitations_role_check check (role in ('admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly'));

CREATE OR REPLACE FUNCTION public.admin_mark_payment_settled(p_payment_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.admin_mark_payment_settled_pre296(p_payment_id, p_reason);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_mark_payment_settled_pre296(p_payment_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_res jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  v_res := public.service_record_payment_settlement(p_payment_id, null, null, 'admin');
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'payment_marked_settled', 'payments', p_payment_id, jsonb_build_object('reason', left(btrim(p_reason), 500)));
  return v_res;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_record_chargeback(p_payment_id uuid, p_amount_minor integer, p_fee_minor integer, p_provider_ref text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.admin_record_chargeback_pre296(p_payment_id, p_amount_minor, p_fee_minor, p_provider_ref, p_note);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_record_chargeback_pre296(p_payment_id uuid, p_amount_minor integer, p_fee_minor integer, p_provider_ref text, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_id uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_amount_minor is null or p_amount_minor < 0 or coalesce(p_fee_minor, 0) < 0 or p_amount_minor > 1000000000
     or coalesce(p_fee_minor, 0) > 100000000 then
    raise exception 'out_of_bounds: amount' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) < 5 or char_length(btrim(coalesce(p_provider_ref, ''))) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  insert into public.payment_fee_events (payment_id, kind, amount_minor, fee_minor, ref, note, created_by)
  values (p_payment_id, 'chargeback', p_amount_minor, coalesce(p_fee_minor, 0), left(btrim(p_provider_ref), 100), left(btrim(p_note), 500), auth.uid())
  on conflict (payment_id, kind, ref) where ref is not null do nothing
  returning id into v_id;
  if v_id is not null then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'chargeback_recorded', 'payments', p_payment_id,
            jsonb_build_object('amount_minor', p_amount_minor, 'fee_minor', coalesce(p_fee_minor, 0)));
  end if;
  return jsonb_build_object('ok', true, 'recorded', v_id is not null);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_record_provider_fee_returned(p_payment_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.admin_record_provider_fee_returned_pre296(p_payment_id, p_reason);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_record_provider_fee_returned_pre296(p_payment_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  v_n integer := 0;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  for r in select f.amount_minor, f.reason_code from public.refunds f
            join public.payments p on p.id = f.payment_id
           where f.payment_id = p_payment_id and f.covers = 'price' and f.status <> 'failed'
             and p.processing_snapshot->'refund_policy'->>public.processing_refund_reason(f.reason_code) = 'provider_returns'
  loop
    if public.add_processing_fee_refund(p_payment_id, r.amount_minor, r.reason_code, auth.uid()) is not null then
      v_n := v_n + 1;
    end if;
  end loop;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'provider_fee_returned', 'payments', p_payment_id, jsonb_build_object('reason', left(btrim(p_reason), 500), 'refunds', v_n));
  return jsonb_build_object('ok', true, 'refunds', v_n);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_release_payout(p_payout_id uuid, p_note text DEFAULT ''::text, p_route text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p public.payouts;
  v_route text;
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_route is not null and p_route not in ('transfer', 'manual') then
    raise exception 'invalid_route' using errcode = '22023';
  end if;
  select * into p from public.payouts where id = p_payout_id for update;
  -- Only a payout still waiting changes route; a second press finds it released and changes nothing.
  if p.id is not null and p.status = 'pending' and not p.frozen and not public.payout_is_split(p.id) then
    v_route := coalesce(p_route, public.payout_default_route());
    if v_route = 'transfer' then
      if not public.payout_transfers_allowed() then
        raise exception 'transfer_off' using errcode = '22023';
      end if;
    elsif public.payout_transfer_maybe_sent(p) then
      raise exception 'transfer_unconfirmed' using errcode = '22023';
    end if;
    update public.payouts set method = case v_route when 'transfer' then 'transfer' else 'direct_split' end where id = p.id;
  end if;
  v := public.admin_release_payout_pre288(p_payout_id, p_note);
  return v || jsonb_build_object('route', (select case method when 'transfer' then 'transfer' else 'manual' end
                                             from public.payouts where id = p_payout_id));
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_release_payout_pre288(p_payout_id uuid, p_note text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p public.payouts;
  a public.vendor_bank_accounts;
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into p from public.payouts where id = p_payout_id for update;
  if p.id is not null and p.status = 'pending' and p.method = 'transfer' and not p.frozen then
    if not public.payout_transfers_allowed() then
      raise exception 'transfer_off' using errcode = '22023';
    end if;
    select * into a from public.vendor_bank_accounts where vendor_profile_id = p.vendor_profile_id;
    if a.vendor_profile_id is null then
      raise exception 'bank_missing' using errcode = '22023';
    elsif a.name_match <> 'match' then
      raise exception 'bank_name_mismatch' using errcode = '22023';
    elsif a.confirmed_at is null or a.transfer_beneficiary_ref is null then
      raise exception 'bank_unverified' using errcode = '22023';
    end if;
  end if;
  v := public.admin_release_payout_pre285(p_payout_id, p_note);
  if v->>'status' = 'processing' and v->>'idempotent' is null then
    update public.payouts set failure_reason = null where id = p_payout_id;
    -- Only a transfer payout is sent by us.
    v := v || jsonb_build_object('will_send', p.method = 'transfer');
  end if;
  return v;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_release_payout_pre285(p_payout_id uuid, p_note text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_p   public.payouts;
  v_vendor_user uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into v_p from public.payouts where id = p_payout_id for update;
  if not found then
    raise exception 'payout_not_found' using errcode = 'P0002';
  end if;
  if v_p.status = 'processing' or v_p.status = 'paid' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_p.status);
  end if;
  if v_p.status <> 'pending' then
    raise exception 'payout_not_releasable' using errcode = '22023';
  end if;
  if v_p.frozen then
    raise exception 'payout_frozen' using errcode = '22023',
      detail = 'a dispute is open on this booking';
  end if;
  if public.vendor_bank_payouts_paused(v_p.vendor_profile_id) then
    raise exception 'payouts_paused' using errcode = '22023',
      detail = 'the vendor changed the payout account recently';
  end if;
  if v_p.eligible_at is null or v_p.eligible_at > timezone('utc', now()) then
    raise exception 'payout_not_eligible' using errcode = '22023',
      detail = 'the stage that releases this payout has not been reached';
  end if;

  if not public.payout_fee_apply(p_payout_id) then
    return jsonb_build_object('ok', true, 'status', 'pending', 'reason', 'below_minimum');
  end if;
  update public.payouts
     set status = 'processing', released_by = v_uid, released_at = timezone('utc', now()),
         release_note = left(coalesce(p_note, ''), 500)
   where id = p_payout_id;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(v_uid::text, 'admin'), 'payout_released', 'payouts', p_payout_id,
          jsonb_build_object('reference', v_p.reference, 'amount_minor', v_p.amount_minor));

  if v_p.booking_id is not null then
    perform public.booking_write_event(v_p.booking_id, 'payout_released', 'admin', v_p.amount_minor,
      jsonb_build_object('stage', v_p.stage), 'payout_released:' || p_payout_id::text);
  end if;

  select vp.user_id into v_vendor_user from public.vendor_profiles vp where vp.id = v_p.vendor_profile_id;
  if v_vendor_user is not null then
    perform public.notify(v_vendor_user::text, 'vendor', 'payout.processing',
      jsonb_build_object('amount', public.format_naira_minor(v_p.amount_minor)),
      null, 'payout_processing:' || p_payout_id::text, p_payout_id::text, null);
  end if;

  return jsonb_build_object('ok', true, 'status', 'processing', 'reference', v_p.reference);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_retry_payout(p_payout_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_p public.payouts;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into v_p from public.payouts where id = p_payout_id for update;
  if not found or v_p.status <> 'failed' then
    raise exception 'payout_not_retryable' using errcode = '22023';
  end if;
  update public.payouts
     set status = 'pending', failure_reason = null, attempts = 0, next_attempt_at = null,
         lease_until = null, last_error_code = null, provider_transfer_id = null
   where id = p_payout_id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(auth.uid()::text, 'admin'), 'payout_retry', 'payouts', p_payout_id,
          jsonb_build_object('reference', v_p.reference));
  return jsonb_build_object('ok', true, 'status', 'pending');
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_request_payout_status_check(p_payout_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  update public.payouts set status_check_requested_at = timezone('utc', now())
   where id = p_payout_id and method = 'transfer' and status = 'processing' and provider_transfer_id is not null;
  if not found then
    raise exception 'nothing_to_check' using errcode = '22023';
  end if;
  perform public.kick_process_jobs();
  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_refund_attempt(p_attempt_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  a public.refund_attempts;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into a from public.refund_attempts where id = p_attempt_id;
  if a.id is null then
    raise exception 'attempt_not_found' using errcode = 'P0002';
  end if;
  return public.refund_attempt_json(a);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_refund_queue()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s public.refund_send_settings;
  v_open jsonb;
  v_sent jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into s from public.refund_send_settings where id = 'default';
  select coalesce(jsonb_agg(row_to_json(q)::jsonb order by q.approved_at), '[]'::jsonb) into v_open from (
    select p.id as payment_id, coalesce(p.receipt_number, p.pay_number) as payment_ref, p.provider,
           sum(r.amount_minor)::integer as amount_minor,
           coalesce(sum(r.amount_minor) filter (where r.covers = 'processing_fee'), 0)::integer as fee_minor,
           min(r.created_at) as approved_at,
           case when a.id is null then 'approved' else 'sending' end as state,
           a.id as attempt_id, a.created_at as sending_since, a.provider_status, a.checked_at,
           (a.not_found_at is not null and a.provider_refund_id is null
             and a.created_at <= timezone('utc', now()) - make_interval(mins => s.check_after_minutes)) as can_release,
           (select f.reason from public.refund_attempts f where f.payment_id = p.id and f.state = 'failed'
             order by f.created_at desc limit 1) as last_failure
      from public.refunds r
      join public.payments p on p.id = r.payment_id
      left join public.refund_attempts a on a.payment_id = p.id and a.state = 'sending'
     where r.status = 'processing'
     group by p.id, a.id
  ) q;
  select coalesce(jsonb_agg(row_to_json(q)::jsonb order by q.finished_at desc), '[]'::jsonb) into v_sent from (
    select t.id as attempt_id, coalesce(p.receipt_number, p.pay_number) as payment_ref, t.method, t.amount_minor,
           t.processing_fee_minor as fee_minor, t.provider_fee_kept_minor, t.manual_reference, t.finished_at
      from public.refund_attempts t join public.payments p on p.id = t.payment_id
     where t.state = 'sent' order by t.finished_at desc limit 20
  ) q;
  return jsonb_build_object(
    'include_processing_fee', s.include_processing_fee, 'check_after_minutes', s.check_after_minutes,
    'count', jsonb_array_length(v_open), 'oldest_approved_at', v_open->0->>'approved_at', 'open', v_open, 'sent', v_sent);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_claim_refund_send(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  a public.refund_attempts;
  v_ids uuid[];
  v_total integer;
  v_id uuid := gen_random_uuid();
begin
  if not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  perform 1 from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;
  select * into a from public.refund_attempts where payment_id = p_payment_id and state = 'sending';
  if a.id is not null then
    return jsonb_build_object('ok', false, 'code', 'already_sending', 'attempt_id', a.id);
  end if;
  select array_agg(x.id), sum(x.amount_minor)::integer into v_ids, v_total
    from (select id, amount_minor from public.refunds
           where payment_id = p_payment_id and status = 'processing' and provider_ref is null for update) x;
  if v_ids is null then
    return jsonb_build_object('ok', false, 'code', 'nothing_to_send');
  end if;
  insert into public.refund_attempts (id, payment_id, refund_ids, amount_minor, reference, method, requested_by)
  values (v_id, p_payment_id, v_ids, v_total, 'askalert-refund-' || v_id::text, 'provider', auth.uid())
  returning * into a;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'refund_send_started', 'refund_attempts', a.id,
          jsonb_build_object('payment_id', p_payment_id, 'amount_minor', v_total));
  return jsonb_build_object('ok', true) || public.refund_attempt_json(a);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_mark_refunded_manually(p_payment_id uuid, p_reason text, p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  a public.refund_attempts;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_ref text := btrim(coalesce(p_reference, ''));
  v_ids uuid[];
  v_total integer;
  v_res jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  -- A ten digit number is an account number, not a reference.
  if char_length(v_ref) < 3 or char_length(v_ref) > 80 or v_ref ~ '(^|[^0-9])[0-9]{10}([^0-9]|$)' then
    raise exception 'reference_required' using errcode = '22023';
  end if;
  perform 1 from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;
  select * into a from public.refund_attempts where payment_id = p_payment_id and state = 'sending' for update;
  if a.id is not null then
    -- Only when the provider has been looked at and has nothing: otherwise the buyer could be paid twice.
    if a.not_found_at is null or a.provider_refund_id is not null then
      raise exception 'send_in_progress' using errcode = '22023';
    end if;
    update public.refund_attempts set state = 'failed', reason = 'Not found at the provider', finished_at = timezone('utc', now()) where id = a.id;
  end if;
  select array_agg(x.id), sum(x.amount_minor)::integer into v_ids, v_total
    from (select id, amount_minor from public.refunds where payment_id = p_payment_id and status = 'processing' for update) x;
  if v_ids is null then
    if exists (select 1 from public.refund_attempts m where m.payment_id = p_payment_id and m.method = 'manual' and m.manual_reference = v_ref) then
      return jsonb_build_object('ok', true, 'idempotent', true);
    end if;
    raise exception 'nothing_to_send' using errcode = '22023';
  end if;
  insert into public.refund_attempts (payment_id, refund_ids, amount_minor, reference, method, reason, manual_reference, requested_by)
  values (p_payment_id, v_ids, v_total, 'manual-' || gen_random_uuid()::text, 'manual', left(v_reason, 200), v_ref, auth.uid())
  returning * into a;
  v_res := public.refund_attempt_confirm(a.id, null);
  -- confirm clears reason (it holds send failures); keep the staff reason for the record.
  update public.refund_attempts set reason = left(v_reason, 200) where id = a.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'refund_marked_manual', 'refund_attempts', a.id,
          jsonb_build_object('payment_id', p_payment_id, 'amount_minor', v_total, 'reason', left(v_reason, 500), 'reference', v_ref));
  return v_res;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_mark_payout_paid_manually_pre292(p_payout_id uuid, p_reason text, p_bank_reference text, p_fee_override_minor integer DEFAULT NULL::integer, p_fee_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  p public.payouts;
  v_ref text := btrim(coalesce(p_bank_reference, ''));
  v_why text := btrim(coalesce(p_reason, ''));
  v_fee_why text := btrim(coalesce(p_fee_reason, ''));
  v_table jsonb;
  v_table_fee integer;
begin
  if not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'super_admin_required' using errcode = '42501';
  end if;
  select * into p from public.payouts where id = p_payout_id for update;
  if not found then
    raise exception 'payout_not_found' using errcode = 'P0002';
  end if;
  if p.status = 'paid' then
    if p.manual_reference is not null then
      return jsonb_build_object('ok', true, 'idempotent', true, 'status', 'paid');
    end if;
    raise exception 'payout_already_paid' using errcode = '22023';
  end if;
  if p.status not in ('pending', 'processing') then
    raise exception 'payout_not_releasable' using errcode = '22023';
  end if;
  if public.payout_is_split(p.id) then
    raise exception 'split_payout' using errcode = '22023';
  end if;
  if p.carried_by is not null then
    raise exception 'payout_sent_with_another' using errcode = '22023';
  end if;
  if public.payout_transfer_maybe_sent(p) then
    raise exception 'transfer_already_sent' using errcode = '22023';
  end if;
  if char_length(v_why) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  -- A reference, never an account number: ten digits standing alone is one.
  if char_length(v_ref) not between 3 and 60 or v_ref ~ '(^|[^0-9])[0-9]{10}([^0-9]|$)' or v_why ~ '(^|[^0-9])[0-9]{10}([^0-9]|$)'
     or v_fee_why ~ '(^|[^0-9])[0-9]{10}([^0-9]|$)' then
    raise exception 'bad_bank_reference' using errcode = '22023';
  end if;
  if p_fee_override_minor is not null and char_length(v_fee_why) < 5 then
    raise exception 'fee_reason_required' using errcode = '22023';
  end if;
  if p.frozen then
    raise exception 'payout_frozen' using errcode = '22023';
  end if;

  if p.status = 'pending' then
    if public.vendor_bank_payouts_paused(p.vendor_profile_id) then
      raise exception 'payouts_paused' using errcode = '22023';
    end if;
    if p.eligible_at is null or p.eligible_at > timezone('utc', now()) then
      raise exception 'payout_not_eligible' using errcode = '22023';
    end if;
    if not public.payout_fee_apply(p.id) then
      return jsonb_build_object('ok', true, 'status', 'pending', 'reason', 'below_minimum');
    end if;
    update public.payouts
       set status = 'processing', released_by = auth.uid(), released_at = timezone('utc', now()), failure_reason = null
     where id = p.id;
    if p.booking_id is not null then
      perform public.booking_write_event(p.booking_id, 'payout_released', 'admin', p.amount_minor,
        jsonb_build_object('stage', p.stage), 'payout_released:' || p.id::text);
    end if;
  elsif p.payout_fee_minor = 0 and p.payout_fee_cost_minor = 0 and p.stamp_duty_cost_minor = 0 then
    -- Released before the fee applied to this route.
    v_table := public.payout_fee_for(coalesce(p.fee_snapshot, public.payout_fee_current_snapshot()), (p.amount_minor + p.carried_in_minor)::bigint);
    update public.payouts
       set payout_fee_minor = (v_table->>'deducted_fee_minor')::integer, stamp_duty_minor = (v_table->>'deducted_stamp_minor')::integer,
           payout_fee_cost_minor = (v_table->>'fee_minor')::integer, stamp_duty_cost_minor = (v_table->>'stamp_duty_minor')::integer
     where id = p.id;
  end if;

  select * into p from public.payouts where id = p_payout_id;
  if p_fee_override_minor is not null then
    if p_fee_override_minor < 0 or p_fee_override_minor >= p.amount_minor + p.carried_in_minor then
      raise exception 'out_of_bounds: fee' using errcode = '22023';
    end if;
    v_table_fee := p.payout_fee_minor + p.stamp_duty_minor;
    update public.payouts
       set payout_fee_minor = p_fee_override_minor, stamp_duty_minor = 0, fee_override_minor = p_fee_override_minor,
           fee_override_reason = left(v_fee_why, 500), fee_override_by = auth.uid()
     where id = p.id;
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'payout_fee_overridden', 'payouts', p.id,
            jsonb_build_object('table_fee_minor', v_table_fee, 'fee_minor', p_fee_override_minor, 'reason', left(v_fee_why, 500)));
  end if;

  update public.payouts set method = 'direct_split', manual_paid_by = auth.uid(), manual_reference = v_ref, manual_reason = left(v_why, 500) where id = p.id;
  perform public.service_mark_payout_paid(p.id, null);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'payout_marked_paid_manually', 'payouts', p.id,
          jsonb_build_object('reason', left(v_why, 500), 'bank_reference', v_ref));
  return jsonb_build_object('ok', true, 'status', 'paid');
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_mark_payout_paid_manually(p_payout_id uuid, p_reason text, p_bank_reference text, p_fee_override_minor integer DEFAULT NULL::integer, p_fee_reason text DEFAULT NULL::text, p_fee_vendor_message text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_message text := btrim(regexp_replace(coalesce(p_fee_vendor_message, ''), '[[:cntrl:][:space:]]+', ' ', 'g'));
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'super_admin_required' using errcode = '42501';
  end if;
  if (p_fee_override_minor is not null or btrim(coalesce(p_fee_reason, '')) <> '' or v_message <> '')
     and not public.has_admin_role(array['admin_super']) then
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_search_payments_unrecorded(p_search text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_like text;
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  v_like := nullif(btrim(coalesce(p_search, '')), '');
  if v_like is not null then
    v_like := '%' || replace(replace(replace(v_like, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  with found as (
    select p.id, p.created_at, public.admin_payment_row(p) as r
      from public.payments p
     where (p_status is null or p.status = p_status)
       and (v_like is null
            or p.id::text ilike v_like or public.admin_payment_has_code(p.id, v_like) or p.pay_number ilike v_like or p.tx_ref ilike v_like
            or p.invoice_number ilike v_like or p.receipt_number ilike v_like
            or exists (select 1 from public.invoices i where i.payment_id = p.id and i.invoice_number ilike v_like)
            or exists (select 1 from public.profiles pr where pr.id = p.buyer_user_id and pr.display_name ilike v_like)
            or exists (select 1 from public.vendor_profiles vp where vp.id = p.vendor_profile_id
                        and (vp.business_name ilike v_like or vp.display_name ilike v_like))
            or exists (select 1 from public.requests q where q.id = public.admin_payment_request_id(p.id)
                        and public.request_reference(q.id, q.request_ref) ilike v_like))
  )
  select jsonb_build_object('total', (select count(*) from found), 'rows', coalesce((
           select jsonb_agg(x.r order by x.created_at desc)
             from (select r, created_at from found order by created_at desc limit greatest(1, least(coalesce(p_limit, 100), 200))) x), '[]'::jsonb))
    into v;
  return v;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_payment_links(p_kind text, p_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_kind = 'recent_visit_fees' then
    return jsonb_build_object('recent', coalesce((
      select jsonb_agg(public.admin_payment_row(p) order by p.created_at desc)
        from public.payments p
       where p.id in (select id from public.payments where purpose = 'inspection_fee' order by created_at desc limit 20)), '[]'::jsonb));
  end if;
  if p_kind not in ('request', 'booking', 'user', 'vendor', 'payout', 'refund', 'refund_attempt') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  select coalesce(jsonb_object_agg(k.key, k.rows), '{}'::jsonb) into v from (
    select i.key, (select jsonb_agg(public.admin_payment_row(p) order by p.created_at desc)
                     from public.payments p
                    where p.id in (
                      select q.id from public.payments q
                       where case p_kind
                               when 'booking' then q.booking_id = i.key or q.inspection_booking_id = i.key
                               when 'user' then q.buyer_user_id = i.key
                               when 'vendor' then q.vendor_profile_id = i.key
                               when 'refund' then q.id = (select f.payment_id from public.refunds f where f.id = i.key)
                               when 'refund_attempt' then q.id = (select a.payment_id from public.refund_attempts a where a.id = i.key)
                               when 'payout' then q.id = (select o.payment_id from public.payouts o where o.id = i.key)
                               else public.admin_payment_request_id(q.id) = i.key end
                       order by q.created_at desc limit 50)) as rows
      from unnest(p_ids[1:200]) as i(key)
  ) k where k.rows is not null;
  return v;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_payment_summary(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  v := public.payment_page_summary(p_payment_id);
  if v is not null then
    perform public.staff_read_record('payment_record', p_payment_id);
  end if;
  return v;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_payment_money(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.payment_page_money(p_payment_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_payment_page_unrecorded(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.payment_page_summary(p_payment_id) || public.payment_page_money(p_payment_id)
    || public.payment_page_payouts(p_payment_id) || public.payment_page_refunds(p_payment_id) || public.payment_page_history(p_payment_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_payment_history(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  v := public.payment_page_history(p_payment_id);
  if v is not null then
    perform public.staff_read_record('payment_record', p_payment_id);
  end if;
  return v;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_payment_payouts(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.payment_page_payouts(p_payment_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_payment_refunds(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return public.payment_page_refunds(p_payment_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_payout_todo()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
             'released_unpaid', count(*) filter (where o.status = 'processing' and o.carried_by is null and not public.payout_is_split(o.id)),
             'oldest_released_at', min(o.released_at) filter (where o.status = 'processing' and o.carried_by is null and not public.payout_is_split(o.id)),
             'waiting_settlement', count(*) filter (where o.status = 'pending' and o.eligible_at <= timezone('utc', now())
                                                      and public.payout_awaits_settlement(o.payment_id)),
             'waiting_finish', count(*) filter (where o.status = 'pending' and (o.eligible_at is null or o.eligible_at > timezone('utc', now()))),
             'business_days', (select payout_business_days from public.booking_policy_settings where id = 'default'))
      from public.payouts o);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_release_queue_pre280(p_state text DEFAULT 'all'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_mode text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select payout_release_mode into v_mode from public.booking_policy_settings where id = 'default';
  return jsonb_build_object(
    'release_mode', v_mode,
    'rows', coalesce((
      select jsonb_agg(row_json order by sort_at) from (
        select
          jsonb_build_object(
            'id', po.id, 'booking_id', po.booking_id, 'stage', po.stage, 'reference', po.reference,
            'amount_minor', po.amount_minor, 'status', po.status, 'frozen', po.frozen,
            'eligible_at', po.eligible_at, 'release_note', po.release_note,
            'failure_reason', po.failure_reason,
            'paused_until', (select a.payouts_paused_until from public.vendor_bank_accounts a
                              where a.vendor_profile_id = po.vendor_profile_id
                                and a.payouts_paused_until > timezone('utc', now())),
            'vendor_name', coalesce(nullif(vp.business_name, ''), vp.display_name),
            'state', case
              when po.status in ('processing', 'paid') then po.status
              when po.status = 'failed' then 'failed'
              when po.frozen then 'frozen'
              when public.vendor_bank_payouts_paused(po.vendor_profile_id) then 'paused'
              when po.eligible_at is not null and po.eligible_at <= timezone('utc', now()) then 'ready'
              else 'waiting' end,
            'ledger', coalesce((
              select jsonb_agg(jsonb_build_object(
                       'account', l.account, 'debit_minor', l.debit_minor, 'credit_minor', l.credit_minor,
                       'memo', l.memo) order by l.created_at, l.id)
                from public.ledger_entries l
               where l.payment_id = po.payment_id and l.refund_id is null and l.entry_group_id is not null), '[]'::jsonb)
          ) as row_json,
          coalesce(po.eligible_at, po.created_at) as sort_at
        from public.payouts po
        left join public.vendor_profiles vp on vp.id = po.vendor_profile_id
        where po.status in ('pending', 'processing', 'failed')
          and (p_state is null or p_state = 'all'
               or (p_state = 'ready' and po.status = 'pending' and not po.frozen and not public.vendor_bank_payouts_paused(po.vendor_profile_id) and po.eligible_at is not null and po.eligible_at <= timezone('utc', now()))
               or (p_state = 'frozen' and po.frozen)
               or (p_state = 'paused' and public.vendor_bank_payouts_paused(po.vendor_profile_id))
               or (p_state = 'failed' and po.status = 'failed'))
        limit 200
      ) q), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_payout_locks()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('vendor_profile_id', v.id, 'until', r.payout_locked_until))
                     from public.whatsapp_password_resets r join public.vendor_profiles v on v.user_id = r.user_id
                    where r.payout_locked_until > timezone('utc', now())), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_payout_route_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(d) order by d.day desc) from (
      select (o.released_at + interval '1 hour')::date as day,
             count(*) filter (where o.method = 'transfer' and o.manual_reference is null) as by_transfer,
             count(*) filter (where not (o.method = 'transfer' and o.manual_reference is null)) as by_hand
        from public.payouts o
       where o.status in ('processing', 'paid') and o.carried_by is null
         and o.released_at >= timezone('utc', now()) - interval '7 days' and not public.payout_is_split(o.id)
       group by 1) d), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_payout_handling(p_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_payout_staff(p_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_object_agg(o.id, jsonb_build_object('released_by', o.released_by, 'reviewed_by', o.reviewed_by,
             'manual_paid_by', o.manual_paid_by, 'fee_override_by', o.fee_override_by, 'handled_by', o.handled_by,
             'release_note', o.release_note, 'review_note', o.review_note, 'manual_reason', o.manual_reason))
      from public.payouts o where o.id = any(p_ids)), '{}'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_provider_settlements(p_state text DEFAULT 'attention'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s public.booking_policy_settings;
  v_late timestamptz;
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into s from public.booking_policy_settings where id = 'default';
  v_late := timezone('utc', now()) - make_interval(days => s.payout_settle_after_days);
  with po as (
    select o.*, public.payout_is_split(o.id) as split
      from public.payouts o where o.status <> 'cancelled' and o.payment_id is not null
  ), grouped as (
    -- A split payout is settled on its own; otherwise all payouts of a payment share one row.
    select po.payment_id, po.split, case when po.split then po.id end as own_id,
           (array_agg(po.id order by po.created_at))[1] as payout_id,
           coalesce(bool_or(po.status = 'paid' and po.handled_method = 'manual'), false) as by_hand,
           sum(po.amount_minor) as share, max(po.settled_minor) as split_settled, max(po.reconcile_state) as split_state,
           coalesce(bool_or(po.status = 'processing' and po.settled_at is null and po.released_at < v_late), false) as split_late,
           jsonb_agg(jsonb_build_object('payout_id', po.id, 'amount_minor', po.amount_minor, 'status', po.status,
             'method', po.handled_method, 'paid_at', po.paid_at, 'split', po.split,
             'waiting_settlement', po.status = 'pending' and public.payout_awaits_settlement(po.payment_id))
             order by po.created_at) as payouts
      from po
     group by po.payment_id, po.split, case when po.split then po.id end
  ), figures as (
    select g.*, p.purpose, p.paid_at, p.settled_at, p.provider_settled_minor, m.buyer_paid, m.fee, m.cost
      from grouped g
      join public.payments p on p.id = g.payment_id
      cross join lateral (
        select coalesce(sum(t.amount_minor + t.processing_fee_minor), 0) as buyer_paid,
               coalesce(sum(t.processing_fee_minor), 0) as fee,
               coalesce(sum(coalesce(t.provider_cost_minor, a.fee_minor, 0)), 0) as cost
          from public.payments t
          left join public.processor_fee_actuals a on a.payment_id = t.id
         where t.id = g.payment_id
            or (t.parent_payment_id = g.payment_id and t.purpose = 'fee_topup' and t.status in ('paid', 'partially_refunded', 'refunded'))) m
  ), amounts as (
    select f.*,
           case when f.split then f.share else f.buyer_paid - f.cost end as expected,
           case when f.split then f.split_settled
                when f.settled_at is not null then coalesce(f.provider_settled_minor, f.buyer_paid - f.cost) end as settled
      from figures f
  ), rows as (
    select a.*,
           case
             when a.split then case when a.split_state = 'difference' then 'difference' when a.split_late then 'unsettled'
                                    when a.split_state = 'matched' then 'matched' else 'open' end
             when a.settled is not null then case when a.settled <> a.expected then 'difference' else 'matched' end
             -- Paid by hand: recording the settlement is optional, so it never turns into something to chase.
             when a.by_hand then 'open'
             when a.paid_at < v_late then 'unsettled'
             else 'open' end as state
      from amounts a
  )
  select jsonb_build_object(
    'rows', coalesce((
      select jsonb_agg(q.r order by q.paid_at desc nulls last) from (
        select jsonb_build_object(
                 'payment_id', r.payment_id, 'payout_id', r.payout_id, 'split', r.split, 'by_hand', r.by_hand,
                 'purpose', r.purpose, 'paid_at', r.paid_at, 'short_ref', upper(right(replace(r.payment_id::text, '-', ''), 8)),
                 'buyer_paid_minor', r.buyer_paid, 'fee_minor', r.fee, 'cost_minor', r.cost, 'expected_minor', r.expected,
                 'settled_minor', r.settled, 'difference_minor', r.settled - r.expected, 'state', r.state,
                 'payouts', r.payouts) as r, r.paid_at
          from rows r
         where p_state = 'all' or (p_state = 'attention' and r.state in ('difference', 'unsettled')) or p_state = r.state
         order by r.paid_at desc nulls last
         limit 200) q), '[]'::jsonb),
    'totals', (select jsonb_build_object('expected_minor', coalesce(sum(expected), 0), 'settled_minor', coalesce(sum(settled), 0),
                 'differences', count(*) filter (where state = 'difference')) from rows),
    'settle_after_days', s.payout_settle_after_days)
    into v;
  return v;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_payout_reconciliation(p_state text DEFAULT 'attention'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s public.booking_policy_settings;
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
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
               when b.reconcile_state = 'matched' then 'matched'
               else 'open' end
             when b.money_settled_at is not null then
               case when coalesce(b.provider_settled_minor, b.expected) <> b.expected then 'difference' else 'matched' end
             when b.status = 'paid' and b.handled_method = 'manual' then 'paid_by_hand'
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_get_payout_method()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'method', (select default_payout_method from public.booking_policy_settings where id = 'default'),
    'effective', public.payout_default_route(),
    'missing', to_jsonb(public.payout_transfer_missing()));
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_payments(p_status text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_rows jsonb;
  v_total integer;
begin
  if not (public.is_admin() or public.has_admin_role(array['admin_finance'])) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select count(*)::int into v_total
    from public.payments p
   where p_status is null or p.status = p_status;

  select coalesce(jsonb_agg(row_to_json(x)::jsonb), '[]'::jsonb)
    into v_rows
    from (
      select p.id, p.purpose, p.status, p.amount_minor, p.currency, p.provider,
             p.tx_ref, p.provider_ref, p.mode, p.booking_id, p.buyer_user_id,
             p.vendor_profile_id, p.paid_at, p.created_at, p.failed_reason,
             p.split
        from public.payments p
       where p_status is null or p.status = p_status
       order by p.created_at desc
       limit greatest(1, least(coalesce(p_limit, 50), 200))
       offset greatest(0, coalesce(p_offset, 0))
    ) x;

  return jsonb_build_object('rows', v_rows, 'total', v_total);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_search_payments(p_search text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$declare v_out jsonb; begin v_out := public.admin_search_payments_unrecorded(p_search, p_status, p_limit); if not (public.is_admin() or public.has_admin_role(array['admin_finance'])) then raise exception 'permission_denied' using errcode = '42501'; end if; perform public.staff_read_record('payment_search', null); return v_out; end$function$;

CREATE OR REPLACE FUNCTION public.admin_payment_page(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$declare v_out jsonb; begin v_out := public.admin_payment_page_unrecorded(p_payment_id); if not (public.is_admin() or public.has_admin_role(array['admin_finance'])) then raise exception 'permission_denied' using errcode = '42501'; end if; perform public.staff_read_record('payment_record', p_payment_id); return v_out; end$function$;

CREATE OR REPLACE FUNCTION public.admin_list_payouts(p_status text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_rows jsonb;
  v_total integer;
begin
  if not (public.is_admin() or public.has_admin_role(array['admin_finance'])) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select count(*)::int into v_total
    from public.payouts p
   where p_status is null or p.status = p_status;

  select coalesce(jsonb_agg(row_to_json(x)::jsonb), '[]'::jsonb)
    into v_rows
    from (
      select p.id, p.vendor_profile_id, p.payment_id, p.booking_id,
             p.amount_minor, p.currency, p.status, p.provider_ref,
             p.flutterwave_subaccount_id, p.failure_reason,
             p.created_at, p.paid_at
        from public.payouts p
       where p_status is null or p.status = p_status
       order by p.created_at desc
       limit greatest(1, least(coalesce(p_limit, 50), 200))
       offset greatest(0, coalesce(p_offset, 0))
    ) x;

  return jsonb_build_object('rows', v_rows, 'total', v_total);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_fees_report(p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_from timestamptz;
  v_to   timestamptz;
begin
  if not (public.is_admin() or public.has_admin_role(array['admin_finance'])) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  v_to   := coalesce(p_to, timezone('utc', now()));
  v_from := coalesce(p_from, v_to - interval '30 days');

  return jsonb_build_object(
    'from', v_from,
    'to',   v_to,
    'collection_fees', (
      select jsonb_build_object(
        'total_minor',    coalesce(sum(pf.amount_minor), 0),
        'estimate_count', count(*) filter (where pf.source = 'estimate'),
        'rows', coalesce(jsonb_agg(jsonb_build_object(
          'id', pf.id,
          'payment_id', pf.payment_id,
          'amount_minor', pf.amount_minor,
          'source', pf.source,
          'created_at', pf.created_at
        ) order by pf.created_at desc), '[]'::jsonb)
      )
      from public.processor_fees pf
      where pf.kind = 'collection'
        and pf.created_at between v_from and v_to
    ),
    'payout_fees', (
      select jsonb_build_object(
        'vendor_borne_minor',   coalesce(sum(pf.amount_minor) filter (where pf.bearer = 'vendor'), 0),
        'platform_borne_minor', coalesce(sum(pf.amount_minor) filter (where pf.bearer = 'platform'), 0),
        'rows', coalesce(jsonb_agg(jsonb_build_object(
          'id', pf.id,
          'payout_id', pf.payout_id,
          'amount_minor', pf.amount_minor,
          'bearer', pf.bearer,
          'source', pf.source,
          'created_at', pf.created_at
        ) order by pf.created_at desc), '[]'::jsonb)
      )
      from public.processor_fees pf
      where pf.kind = 'payout'
        and pf.created_at between v_from and v_to
    ),
    'staged_fees', (
      select jsonb_build_object(
        'total_minor', coalesce(sum(py.staged_payment_fee_minor), 0),
        'count',       count(*)
      )
      from public.payments py
      where py.paid_at between v_from and v_to
        and py.status = 'paid'
        and coalesce(py.staged_payment_fee_minor, 0) > 0
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.staff_read_record(p_kind text, p_record_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor text := auth.uid()::text;
begin
  if v_actor is null or not (public.is_admin() or public.has_admin_role(array['admin_finance'])) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if exists (select 1 from public.audit_log a
              where a.actor = v_actor and a.action = 'staff_read' and a.table_name = p_kind
                and a.record_id is not distinct from p_record_id
                and a.created_at > timezone('utc', now()) - interval '10 minutes') then
    return;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (v_actor, 'staff_read', p_kind, p_record_id, '{}'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_person_name(p_id uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when p_id is null then null
              when public.has_admin_role(array['admin_finance']) and not public.is_admin()
                   and not exists (select 1 from public.user_roles r where r.user_id = p_id and r.role like 'admin\_%') then 'Hidden'
              else coalesce((select nullif(btrim(display_name), '') from public.profiles where id = p_id), 'No name') end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_can_see_notification(p_audience text, p_audience_role text, p_audience_admin_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select (public.is_admin() or public.has_admin_role(array['admin_finance'])) and (
    (p_audience = 'all' and public.is_admin())
    or (
      p_audience = 'role'
      and exists (
        select 1
        from public.user_roles ur
        where ur.user_id = auth.uid()
          and ur.status = 'active'
          and ur.role = p_audience_role
      )
    )
    or (p_audience = 'admin' and p_audience_admin_id = auth.uid())
  );
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_notifications(p_limit integer DEFAULT 20, p_offset integer DEFAULT 0, p_unread_only boolean DEFAULT false, p_severity text DEFAULT NULL::text, p_type text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_items jsonb;
  v_unread integer;
  v_attention integer;
begin
  if not (public.is_admin() or public.has_admin_role(array['admin_finance'])) then
    raise exception 'not_admin';
  end if;

  select count(*)::int into v_unread
  from public.admin_notifications n
  left join public.admin_notification_reads r
    on r.notification_id = n.id
   and r.admin_id = auth.uid()
  where public.admin_can_see_notification(n.audience, n.audience_role, n.audience_admin_id)
    and (n.expires_at is null or n.expires_at > timezone('utc', now()))
    and r.read_at is null;

  v_attention := case when public.is_admin() then public.admin_desk_attention_count() else 0 end;

  select coalesce(jsonb_agg(row_to_json(x)::jsonb), '[]'::jsonb)
  into v_items
  from (
    select
      n.id,
      n.type,
      n.severity,
      n.title,
      n.body,
      n.entity_type as "entityType",
      n.entity_id as "entityId",
      n.deep_link as "deepLink",
      n.created_at as "createdAt",
      r.read_at as "readAt"
    from public.admin_notifications n
    left join public.admin_notification_reads r
      on r.notification_id = n.id
     and r.admin_id = auth.uid()
    where public.admin_can_see_notification(n.audience, n.audience_role, n.audience_admin_id)
      and (n.expires_at is null or n.expires_at > timezone('utc', now()))
      and (not coalesce(p_unread_only, false) or r.read_at is null)
      and (nullif(trim(coalesce(p_severity, '')), '') is null or n.severity = p_severity)
      and (nullif(trim(coalesce(p_type, '')), '') is null or n.type = p_type)
    order by n.created_at desc
    limit v_limit
    offset v_offset
  ) x;

  return jsonb_build_object(
    'ok', true,
    'unread', coalesce(v_unread, 0),
    'attention', coalesce(v_attention, 0),
    'items', v_items
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_mark_notification_read(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_visible boolean;
begin
  if not (public.is_admin() or public.has_admin_role(array['admin_finance'])) then
    raise exception 'not_admin';
  end if;

  select public.admin_can_see_notification(n.audience, n.audience_role, n.audience_admin_id)
  into v_visible
  from public.admin_notifications n
  where n.id = p_id;

  if not coalesce(v_visible, false) then
    raise exception 'notification_not_found';
  end if;

  insert into public.admin_notification_reads (notification_id, admin_id, read_at)
  values (p_id, auth.uid(), timezone('utc', now()))
  on conflict (notification_id, admin_id) do update
    set read_at = coalesce(public.admin_notification_reads.read_at, excluded.read_at);

  perform public.admin_write_audit(
    'notification_read',
    'admin_notifications',
    p_id::text,
    jsonb_build_object('notification_id', p_id)
  );

  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_mark_all_notifications_read()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_count integer;
begin
  if not (public.is_admin() or public.has_admin_role(array['admin_finance'])) then
    raise exception 'not_admin';
  end if;

  insert into public.admin_notification_reads (notification_id, admin_id, read_at)
  select n.id, auth.uid(), timezone('utc', now())
  from public.admin_notifications n
  left join public.admin_notification_reads r
    on r.notification_id = n.id
   and r.admin_id = auth.uid()
  where public.admin_can_see_notification(n.audience, n.audience_role, n.audience_admin_id)
    and (n.expires_at is null or n.expires_at > timezone('utc', now()))
    and r.read_at is null
  on conflict (notification_id, admin_id) do update
    set read_at = coalesce(public.admin_notification_reads.read_at, excluded.read_at);

  get diagnostics v_count = row_count;

  perform public.admin_write_audit(
    'notification_read_all',
    'admin_notifications',
    '',
    jsonb_build_object('count', v_count)
  );

  return jsonb_build_object('ok', true, 'count', v_count);
end;
$function$;

CREATE OR REPLACE FUNCTION public.staff_list(p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.staff_actor_check(p_actor);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', s.user_id, 'email', u.email, 'name', p.display_name, 'role', s.role, 'active', s.active,
             'two_factor', exists (select 1 from auth.mfa_factors f join public.mfa_approved_factors a on a.factor_id = f.id
                                    where f.user_id = s.user_id and f.status::text = 'verified'),
             'last_sign_in_at', u.last_sign_in_at, 'self', s.user_id = p_actor)
           order by s.active desc, lower(u.email))
      -- One line each: the strongest active role, or the strongest role where none is active.
      from (select distinct on (r.user_id) r.user_id, r.role, r.status = 'active' as active
              from public.user_roles r
             where r.role in ('admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly')
             order by r.user_id, (r.status = 'active') desc,
                      array_position(array['admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly'], r.role)) s
      join auth.users u on u.id = s.user_id
      left join public.profiles p on p.id = s.user_id), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.staff_set_role(p_actor uuid, p_user_id uuid, p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_old text;
  v_status text;
begin
  -- One change at a time, so two super admins cannot remove each other at once.
  perform pg_advisory_xact_lock(hashtext('staff_admin'));
  perform public.staff_actor_check(p_actor);
  if p_user_id = p_actor then return jsonb_build_object('ok', false, 'reason', 'not_yourself'); end if;
  if p_role not in ('admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly') then
    return jsonb_build_object('ok', false, 'reason', 'bad_role');
  end if;
  select role, status into v_old, v_status from public.user_roles
   where user_id = p_user_id and role in ('admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly')
   order by (status = 'active') desc, array_position(array['admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly'], role)
   limit 1;
  if v_old is null then return jsonb_build_object('ok', false, 'reason', 'not_staff'); end if;
  if p_role <> 'admin_super' and public.staff_is_last_super(p_user_id) then
    return jsonb_build_object('ok', false, 'reason', 'last_super');
  end if;
  delete from public.user_roles where user_id = p_user_id and role like 'admin\_%' and role <> p_role;
  insert into public.user_roles (user_id, role, status) values (p_user_id, p_role, v_status)
  on conflict (user_id, role) do update set status = v_status, updated_at = timezone('utc', now());
  perform public.staff_audit(p_actor, 'staff.role_changed', 'user_roles', p_user_id, jsonb_build_object('from', v_old, 'to', p_role));
  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.staff_set_active(p_actor uuid, p_user_id uuid, p_active boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform pg_advisory_xact_lock(hashtext('staff_admin'));
  perform public.staff_actor_check(p_actor);
  if p_user_id = p_actor then return jsonb_build_object('ok', false, 'reason', 'not_yourself'); end if;
  if not p_active and public.staff_is_last_super(p_user_id) then
    return jsonb_build_object('ok', false, 'reason', 'last_super');
  end if;
  update public.user_roles set status = case when p_active then 'active' else 'suspended' end, updated_at = timezone('utc', now())
   where user_id = p_user_id and role in ('admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly');
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_staff'); end if;
  if not p_active then
    perform public.account_revoke_access(p_user_id);
  end if;
  perform public.staff_audit(p_actor, case when p_active then 'staff.reactivated' else 'staff.deactivated' end,
    'user_roles', p_user_id, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.staff_invitation_create(p_actor uuid, p_email text, p_role text, p_note text, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_problem text;
  v_hours integer;
  v_id uuid;
begin
  perform public.staff_actor_check(p_actor);
  perform pg_advisory_xact_lock(hashtext('staff_admin'));
  v_problem := public.staff_email_problem(v_email);
  if v_problem is not null then return jsonb_build_object('ok', false, 'reason', v_problem); end if;
  if p_role not in ('admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly') then
    return jsonb_build_object('ok', false, 'reason', 'bad_role');
  end if;
  update public.admin_invitations set status = 'expired', token_hash = null where status = 'pending' and expires_at <= now();
  if exists (select 1 from public.admin_invitations where status = 'pending' and lower(email) = v_email) then
    return jsonb_build_object('ok', false, 'reason', 'already_open');
  end if;
  if exists (select 1 from public.user_roles r join auth.users u on u.id = r.user_id where lower(u.email) = v_email and r.role like 'admin\_%') then
    return jsonb_build_object('ok', false, 'reason', 'already_staff');
  end if;
  if (select count(*) from public.admin_invitations where status = 'pending') >= 10 then
    return jsonb_build_object('ok', false, 'reason', 'too_many_open');
  end if;
  if (select count(*) from public.admin_invitation_sends where inviter = p_actor and sent_at > timezone('utc', now()) - interval '1 hour') >= 3 then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  v_hours := public.staff_invite_lifetime();
  insert into public.admin_invitations (email, role, invited_by, note, token_hash, expires_at)
  values (v_email, p_role, p_actor, left(coalesce(p_note, ''), 500), p_token_hash, now() + make_interval(hours => v_hours))
  returning id into v_id;
  insert into public.admin_invitation_sends (inviter) values (p_actor);
  perform public.staff_audit(p_actor, 'staff.invite', 'admin_invitations', v_id,
    jsonb_build_object('email', public.staff_mask_email(v_email), 'role', p_role));
  return jsonb_build_object('ok', true, 'id', v_id, 'email', v_email, 'hours', v_hours);
end;
$function$;

notify pgrst, 'reload schema';
