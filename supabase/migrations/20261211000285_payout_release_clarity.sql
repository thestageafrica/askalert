-- =============================================================================
-- Migration 285: a payout never sits looking "in progress" without saying who is doing what.
--   * release refuses a transfer payout when it cannot be sent, with a reason;
--   * a super admin can close a payout paid by hand, with the same ledger result as an automatic one;
--   * a send Flutterwave refused goes back to "ready" with the reason;
--   * sent transfers are checked with the provider after a set number of minutes;
--   * money returned after "paid" alerts the admins.
-- No rate, fee or share changes.
-- Down: supabase/rollbacks/20261211000285_payout_release_clarity.down.sql
-- =============================================================================

alter table public.payouts
  add column if not exists manual_paid_by uuid,
  add column if not exists manual_reference text,
  add column if not exists manual_reason text,
  add column if not exists status_checked_at timestamptz,
  add column if not exists status_check_requested_at timestamptz,
  add column if not exists returned_at timestamptz;

alter table public.booking_policy_settings
  add column if not exists payout_status_check_minutes integer not null default 15
    check (payout_status_check_minutes between 1 and 1440);

-- True when money left, or may have left, through Flutterwave. A timeout counts: it may have gone. Internal.
create or replace function public.payout_transfer_maybe_sent(p public.payouts)
returns boolean
language sql stable set search_path = public
as $$
  select p.provider_transfer_id is not null or p.attempts > p.definite_failures
      or coalesce(p.lease_until > timezone('utc', now()), false);
$$;
revoke all on function public.payout_transfer_maybe_sent(public.payouts) from public, anon, authenticated;

-- Release. ------------------------------------------------------------------------------------------
alter function public.admin_release_payout(uuid, text) rename to admin_release_payout_pre285;
revoke all on function public.admin_release_payout_pre285(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_release_payout_pre285(uuid, text) to service_role;
create or replace function public.admin_release_payout(p_payout_id uuid, p_note text default '')
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  p public.payouts;
  a public.vendor_bank_accounts;
  v jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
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
$$;
revoke all on function public.admin_release_payout(uuid, text) from public, anon;
grant execute on function public.admin_release_payout(uuid, text) to authenticated, service_role;

-- A send that failed waits for a person; the automatic release does not pick it up again. -----------
do $do$
declare
  v_def text := pg_get_functiondef('public.release_due_payouts()'::regprocedure);
  v_new text;
begin
  v_new := replace(v_def, 'and not public.payout_awaits_settlement(payment_id)',
    'and not public.payout_awaits_settlement(payment_id) and failure_reason is null'
    || ' and (method is distinct from ''transfer'' or public.payout_transfers_allowed())');
  if v_new = v_def then raise exception 'release_due_payouts did not match'; end if;
  execute v_new;
end $do$;

-- Paid by hand. --------------------------------------------------------------------------------------
create or replace function public.admin_mark_payout_paid_manually(p_payout_id uuid, p_reason text, p_bank_reference text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  p public.payouts;
  v_ref text := btrim(coalesce(p_bank_reference, ''));
  v_why text := btrim(coalesce(p_reason, ''));
begin
  if not public.has_admin_role(array['admin_super']) then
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
  if char_length(v_ref) not between 3 and 60 or v_ref ~ '(^|[^0-9])[0-9]{10}([^0-9]|$)' or v_why ~ '(^|[^0-9])[0-9]{10}([^0-9]|$)' then
    raise exception 'bad_bank_reference' using errcode = '22023';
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
  end if;

  update public.payouts set manual_paid_by = auth.uid(), manual_reference = v_ref, manual_reason = left(v_why, 500) where id = p.id;
  perform public.service_mark_payout_paid(p.id, null);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'payout_marked_paid_manually', 'payouts', p.id,
          jsonb_build_object('reason', left(v_why, 500), 'bank_reference', v_ref));
  return jsonb_build_object('ok', true, 'status', 'paid');
end;
$$;
revoke all on function public.admin_mark_payout_paid_manually(uuid, text, text) from public, anon;
grant execute on function public.admin_mark_payout_paid_manually(uuid, text, text) to authenticated, service_role;

-- A send Flutterwave refused goes back to "ready", with the reason. --------------------------------
alter function public.service_payout_transfer_result(uuid, text, text, text) rename to service_payout_transfer_result_pre285;
revoke all on function public.service_payout_transfer_result_pre285(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.service_payout_transfer_result_pre285(uuid, text, text, text) to service_role;
create or replace function public.service_payout_transfer_result(
  p_payout_id uuid, p_outcome text, p_provider_id text default null, p_error_code text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  p public.payouts;
  v_code text := left(coalesce(p_error_code, 'transfer_failed'), 60);
  v_user uuid;
begin
  if auth.role() is not null and auth.role() <> 'service_role' then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into p from public.payouts where id = p_payout_id for update;
  if p_outcome <> 'definite' or p.id is null or p.status <> 'processing' then
    return public.service_payout_transfer_result_pre285(p_payout_id, p_outcome, p_provider_id, p_error_code);
  end if;
  -- "failed" first: that is what hands back any amounts this payout was carrying.
  update public.payouts set status = 'failed' where id = p.id;
  update public.payouts
     set status = 'pending', released_at = null, released_by = null, release_note = null, lease_until = null,
         next_attempt_at = null, provider_transfer_id = null, attempts = attempts + 1,
         definite_failures = definite_failures + 1, last_error_code = v_code,
         failure_reason = case v_code
           when 'no_destination' then 'No transfer account is saved for this vendor.'
           when 'provider_reversed' then 'The vendor''s bank returned the money.'
           else 'Flutterwave refused the transfer.' end
   where id = p.id;
  perform public.notify_admins(
    'system', 'A vendor payout failed',
    'A transfer was refused. The payout is ready to release again once the reason is fixed.',
    'payout', p.id::text, '/admin/payments/',
    'payout_failed:' || p.id::text || ':' || (p.definite_failures + 1)::text, 'all', null, 'admin_operations');
  select vp.user_id into v_user from public.vendor_profiles vp where vp.id = p.vendor_profile_id;
  if v_user is not null then
    perform public.notify(v_user::text, 'vendor', 'payout.failed',
      jsonb_build_object('amount', public.format_naira_minor(p.amount_minor)),
      null, 'payout_failed:' || p.id::text || ':' || (p.definite_failures + 1)::text, p.id::text, null);
  end if;
  return jsonb_build_object('ok', true, 'status', 'pending', 'returned_to_ready', true);
end;
$$;
revoke all on function public.service_payout_transfer_result(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.service_payout_transfer_result(uuid, text, text, text) to service_role;

-- Money that comes back after "paid" is never dropped. ----------------------------------------------
alter function public.service_payout_transfer_event(text, text, text) rename to service_payout_transfer_event_pre285;
revoke all on function public.service_payout_transfer_event_pre285(text, text, text) from public, anon, authenticated;
grant execute on function public.service_payout_transfer_event_pre285(text, text, text) to service_role;
create or replace function public.service_payout_transfer_event(p_reference text, p_status text, p_provider_id text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  p public.payouts;
begin
  if auth.role() is not null and auth.role() <> 'service_role' then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into p from public.payouts where reference = regexp_replace(coalesce(p_reference, ''), '-a[0-9]+$', '') for update;
  if p.id is not null and p.status = 'paid' and upper(coalesce(p_status, '')) in ('FAILED', 'REVERSED') then
    if p.returned_at is null then
      update public.payouts set returned_at = timezone('utc', now()) where id = p.id;
      perform public.notify_admins(
        'system', 'A paid payout came back',
        'Flutterwave reports that a payout marked paid was returned. Check the statement and pay the vendor again.',
        'payout', p.id::text, '/admin/payments/',
        'payout_returned:' || p.id::text, 'all', null, 'admin_operations');
    end if;
    return jsonb_build_object('ok', true, 'alert', 'returned_after_paid');
  end if;
  return public.service_payout_transfer_event_pre285(p_reference, p_status, p_provider_id);
end;
$$;
revoke all on function public.service_payout_transfer_event(text, text, text) from public, anon, authenticated;
grant execute on function public.service_payout_transfer_event(text, text, text) to service_role;

-- Sent transfers that have had no answer for a while. Reading only, so it runs even with the switch off.
create or replace function public.service_payout_status_due(p_limit integer default 10)
returns table (payout_id uuid, send_reference text, provider_transfer_id text)
language plpgsql security definer set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_minutes integer := (select s.payout_status_check_minutes from public.booking_policy_settings s where s.id = 'default');
begin
  if auth.role() is not null and auth.role() <> 'service_role' then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return query
  with due as (
    select p.id from public.payouts p
     where p.method = 'transfer' and p.status = 'processing' and p.provider_transfer_id is not null
       and (p.status_check_requested_at is not null
            or coalesce(p.status_checked_at, p.released_at, p.created_at) <= v_now - make_interval(mins => v_minutes))
     order by p.status_check_requested_at nulls last, p.released_at
     limit greatest(1, least(p_limit, 50))
     for update of p skip locked
  )
  update public.payouts p
     set status_checked_at = v_now, status_check_requested_at = null
    from due
   where p.id = due.id
  returning p.id, p.reference || case when p.definite_failures > 0 then '-a' || p.definite_failures::text else '' end,
            p.provider_transfer_id;
end;
$$;
revoke all on function public.service_payout_status_due(integer) from public, anon, authenticated;
grant execute on function public.service_payout_status_due(integer) to service_role;

create or replace function public.admin_request_payout_status_check(p_payout_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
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
$$;
revoke all on function public.admin_request_payout_status_check(uuid) from public, anon;
grant execute on function public.admin_request_payout_status_check(uuid) to authenticated, service_role;

create or replace function public.admin_set_payout_status_check_minutes(p_minutes integer)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'super_admin_required' using errcode = '42501';
  end if;
  if p_minutes is null or p_minutes not between 1 and 1440 then
    raise exception 'out_of_bounds: minutes' using errcode = '22023';
  end if;
  update public.booking_policy_settings set payout_status_check_minutes = p_minutes where id = 'default';
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'payout_status_check_minutes_changed', 'booking_policy_settings', null,
          jsonb_build_object('minutes', p_minutes));
  return jsonb_build_object('ok', true, 'minutes', p_minutes);
end;
$$;
revoke all on function public.admin_set_payout_status_check_minutes(integer) from public, anon;
grant execute on function public.admin_set_payout_status_check_minutes(integer) to authenticated, service_role;

-- The release queue carries what each card has to say. ----------------------------------------------
alter function public.admin_list_release_queue(text) rename to admin_list_release_queue_pre285;
revoke all on function public.admin_list_release_queue_pre285(text) from public, anon, authenticated;
grant execute on function public.admin_list_release_queue_pre285(text) to service_role;
create or replace function public.admin_list_release_queue(p_state text default 'all')
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  -- The older function checks the caller.
  v jsonb := public.admin_list_release_queue_pre285(p_state);
begin
  return v || jsonb_build_object(
    'transfers_allowed', public.payout_transfers_allowed(),
    'status_check_minutes', (select payout_status_check_minutes from public.booking_policy_settings where id = 'default'),
    'rows', coalesce((
      select jsonb_agg(x.v || jsonb_build_object(
               'payment_id', p.payment_id, 'method', p.method, 'released_at', p.released_at,
               'transfer_sent', public.payout_transfer_maybe_sent(p), 'status_checked_at', p.status_checked_at,
               'settlement', public.payment_settlement_info(p.payment_id)) order by x.n)
        from jsonb_array_elements(v->'rows') with ordinality as x(v, n)
        join public.payouts p on p.id = (x.v->>'id')::uuid), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_list_release_queue(text) from public, anon;
grant execute on function public.admin_list_release_queue(text) to authenticated, service_role;

-- The vendor is told "on its way" only when we have sent it. -----------------------------------------
alter function public.vendor_list_earnings() rename to vendor_list_earnings_pre285;
revoke all on function public.vendor_list_earnings_pre285() from public, anon, authenticated;
grant execute on function public.vendor_list_earnings_pre285() to service_role;
create or replace function public.vendor_list_earnings()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  -- The older function returns only the signed-in vendor's rows.
  v jsonb := public.vendor_list_earnings_pre285();
begin
  if jsonb_typeof(v) <> 'array' then
    return v;
  end if;
  return coalesce((
    select jsonb_agg(x.v || jsonb_build_object('sent', p.method = 'transfer' and p.provider_transfer_id is not null) order by x.n)
      from jsonb_array_elements(v) with ordinality as x(v, n)
      join public.payouts p on p.id = (x.v->>'id')::uuid), '[]'::jsonb);
end;
$$;
revoke all on function public.vendor_list_earnings() from public, anon;
grant execute on function public.vendor_list_earnings() to authenticated, service_role;

update public.notification_templates
   set title_tmpl = 'Your payout is approved',
       body_tmpl = 'Your payout of {{amount}} is approved. We will tell you when it has been paid.'
 where event_key = 'payout.processing' and body_tmpl = 'Your payout of {{amount}} is being sent to your bank account.';
