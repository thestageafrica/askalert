-- =============================================================================
-- Prompt 135: sending payouts (transfer path), retries with backoff, and
-- reconciliation of expected versus settled amounts.
--
--  * A payout made by transfer is sent by the worker (process-jobs) through the
--    Flutterwave Transfers API. The worker claims due payouts, sends them with a
--    deterministic reference, and reports the outcome here.
--  * A definite failure retries with growing waits (5 min, 20 min, 80 min ...) up to
--    payout_transfer_max_attempts, then the payout is marked failed and admin is told.
--    A failure never touches the buyer's payment: no automatic refund, ever.
--  * An unclear outcome (timeout) retries with the SAME reference, so the provider
--    rejects a second send and the payout cannot go out twice.
--  * The transfer path runs only when staged strategies are on and either the provider
--    is in sandbox or both written confirmations are on file.
--  * Direct-split payouts are reconciled: expected amount versus the amount the
--    provider settled; a difference raises an admin alert and stays in the list.
-- Down: supabase/rollbacks/20261211000050_payout_transfers_reconciliation.down.sql
-- =============================================================================

alter table public.booking_policy_settings
  add column if not exists payout_transfer_max_attempts integer not null default 5
    check (payout_transfer_max_attempts between 1 and 10),
  add column if not exists payout_settle_after_days integer not null default 3
    check (payout_settle_after_days between 1 and 30);

alter table public.payouts
  add column if not exists attempts integer not null default 0,
  add column if not exists definite_failures integer not null default 0,
  add column if not exists next_attempt_at timestamptz,
  add column if not exists lease_until timestamptz,
  add column if not exists last_error_code text,
  add column if not exists provider_transfer_id text,
  add column if not exists settled_minor integer check (settled_minor is null or settled_minor >= 0),
  add column if not exists settled_at timestamptz,
  add column if not exists reconcile_state text not null default 'open'
    check (reconcile_state in ('open', 'matched', 'difference'));

alter table public.vendor_bank_accounts
  add column if not exists transfer_beneficiary_ref text;

create or replace function public.payout_transfers_allowed()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select staged_strategies_enabled
            and (sandbox or (flutterwave_hold_confirmed and legal_opinion_on_file))
       from public.payment_provider_settings where id = 'default'),
    false);
$$;
revoke all on function public.payout_transfers_allowed() from public, anon, authenticated;
grant execute on function public.payout_transfers_allowed() to service_role;

-- A new payout takes the transfer path only while the switch allows it.
create or replace function public.payouts_choose_method()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.method is distinct from 'transfer' and public.payout_transfers_allowed() then
    new.method := 'transfer';
  end if;
  return new;
end;
$$;
drop trigger if exists payouts_choose_method on public.payouts;
create trigger payouts_choose_method
  before insert on public.payouts
  for each row execute function public.payouts_choose_method();

-- The worker takes due transfers. A lease keeps two workers off the same payout. ----------------
create or replace function public.service_payout_transfer_claim(
  p_limit integer default 10,
  p_lease_seconds integer default 120
)
returns table (
  payout_id uuid,
  send_reference text,
  amount_minor integer,
  beneficiary_ref text,
  attempts integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', now());
begin
  if not public.payout_transfers_allowed() then
    return;
  end if;
  return query
  with due as (
    select p.id
      from public.payouts p
     where p.method = 'transfer'
       and p.status = 'processing'
       and not p.frozen
       and p.provider_transfer_id is null
       and (p.next_attempt_at is null or p.next_attempt_at <= v_now)
       and (p.lease_until is null or p.lease_until <= v_now)
       and not public.vendor_bank_payouts_paused(p.vendor_profile_id)
       and not exists (
         select 1 from public.bookings b
          where b.id = p.booking_id and b.current_stage = 'disputed')
     order by p.released_at nulls last, p.created_at
     limit greatest(1, least(p_limit, 50))
     for update of p skip locked
  ), taken as (
    update public.payouts p
       set lease_until = v_now + make_interval(secs => greatest(30, p_lease_seconds))
      from due
     where p.id = due.id
    returning p.id, p.reference, p.amount_minor, p.definite_failures, p.attempts,
              p.vendor_profile_id
  )
  select t.id,
         t.reference || case when t.definite_failures > 0 then '-a' || t.definite_failures::text else '' end,
         t.amount_minor,
         (select a.transfer_beneficiary_ref from public.vendor_bank_accounts a
           where a.vendor_profile_id = t.vendor_profile_id),
         t.attempts
    from taken t;
end;
$$;
revoke all on function public.service_payout_transfer_claim(integer, integer) from public, anon, authenticated;
grant execute on function public.service_payout_transfer_claim(integer, integer) to service_role;

-- The outcome of one send. -------------------------------------------------------------------
--   queued    the provider accepted it; the final answer comes by webhook
--   paid      the provider says it is done
--   definite  the provider refused it (a new reference is used for the next try)
--   unclear   no answer (timeout); the next try keeps the same reference
create or replace function public.service_payout_transfer_result(
  p_payout_id   uuid,
  p_outcome     text,
  p_provider_id text default null,
  p_error_code  text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p   public.payouts;
  s     public.booking_policy_settings;
  v_att integer;
  v_wait_minutes integer;
begin
  if p_outcome not in ('queued', 'paid', 'definite', 'unclear') then
    raise exception 'bad_outcome' using errcode = '22023';
  end if;
  select * into v_p from public.payouts where id = p_payout_id for update;
  if not found then
    raise exception 'payout_not_found' using errcode = 'P0002';
  end if;
  if v_p.status in ('paid', 'failed', 'cancelled') then
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_p.status);
  end if;
  select * into s from public.booking_policy_settings where id = 'default';

  if p_outcome = 'queued' then
    update public.payouts
       set provider_transfer_id = coalesce(left(p_provider_id, 80), 'queued'),
           attempts = attempts + 1, lease_until = null, last_error_code = null
     where id = p_payout_id;
    return jsonb_build_object('ok', true, 'status', 'processing');
  end if;

  if p_outcome = 'paid' then
    update public.payouts set provider_transfer_id = coalesce(left(p_provider_id, 80), provider_transfer_id),
           attempts = attempts + 1, lease_until = null where id = p_payout_id;
    return public.service_mark_payout_paid(p_payout_id, p_provider_id);
  end if;

  v_att := v_p.attempts + 1;
  if v_att >= s.payout_transfer_max_attempts then
    update public.payouts
       set attempts = v_att, lease_until = null, last_error_code = left(coalesce(p_error_code, 'transfer_failed'), 60),
           definite_failures = definite_failures + case when p_outcome = 'definite' then 1 else 0 end
     where id = p_payout_id;
    return public.service_mark_payout_failed(p_payout_id, coalesce(p_error_code, 'transfer_failed'));
  end if;

  v_wait_minutes := 5 * (4 ^ least(v_att - 1, 5))::integer;
  update public.payouts
     set attempts = v_att,
         lease_until = null,
         next_attempt_at = timezone('utc', now()) + make_interval(mins => v_wait_minutes),
         last_error_code = left(coalesce(p_error_code, 'transfer_failed'), 60),
         definite_failures = definite_failures + case when p_outcome = 'definite' then 1 else 0 end
   where id = p_payout_id;
  return jsonb_build_object('ok', true, 'status', 'processing', 'retry_in_minutes', v_wait_minutes);
end;
$$;
revoke all on function public.service_payout_transfer_result(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.service_payout_transfer_result(uuid, text, text, text) to service_role;

-- The provider's webhook: the final word on a transfer. The reference is the payout's
-- reference, with or without the retry suffix.
create or replace function public.service_payout_transfer_event(
  p_reference   text,
  p_status      text,
  p_provider_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref text := regexp_replace(coalesce(p_reference, ''), '-a[0-9]+$', '');
  v_p   public.payouts;
begin
  select * into v_p from public.payouts where reference = v_ref for update;
  if not found then
    return jsonb_build_object('ok', true, 'ignored', true);
  end if;
  if upper(coalesce(p_status, '')) in ('SUCCESSFUL', 'SUCCESS', 'COMPLETED') then
    if v_p.status = 'processing' then
      return public.service_mark_payout_paid(v_p.id, p_provider_id);
    end if;
    return jsonb_build_object('ok', true, 'idempotent', true, 'status', v_p.status);
  end if;
  if upper(coalesce(p_status, '')) in ('FAILED', 'REVERSED') then
    if v_p.status = 'processing' then
      -- The send is over; the next try uses a new reference.
      update public.payouts set provider_transfer_id = null where id = v_p.id;
      return public.service_payout_transfer_result(v_p.id, 'definite', p_provider_id, 'provider_' || lower(p_status));
    end if;
  end if;
  return jsonb_build_object('ok', true, 'ignored', true);
end;
$$;
revoke all on function public.service_payout_transfer_event(text, text, text) from public, anon, authenticated;
grant execute on function public.service_payout_transfer_event(text, text, text) to service_role;

-- Retry a failed transfer from the start. Still gated by dispute, bank pause and eligibility. -----
create or replace function public.admin_retry_payout(p_payout_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p public.payouts;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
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
$$;
revoke all on function public.admin_retry_payout(uuid) from public, anon;
grant execute on function public.admin_retry_payout(uuid) to authenticated;

-- Reconciliation ---------------------------------------------------------------------------
-- The provider reports what it settled for a payout. Equal: paid and matched. Different:
-- kept open as a difference and admin is told once.
create or replace function public.service_payout_record_settlement(
  p_reference    text,
  p_amount_minor integer,
  p_provider_ref text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p public.payouts;
begin
  select * into v_p from public.payouts where reference = p_reference for update;
  if not found then
    return jsonb_build_object('ok', true, 'ignored', true);
  end if;
  if v_p.settled_at is not null and v_p.reconcile_state = 'matched' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'state', 'matched');
  end if;
  update public.payouts
     set settled_minor = p_amount_minor, settled_at = timezone('utc', now()),
         reconcile_state = case when p_amount_minor = v_p.amount_minor then 'matched' else 'difference' end
   where id = v_p.id;
  if p_amount_minor = v_p.amount_minor then
    if v_p.status = 'processing' then
      perform public.service_mark_payout_paid(v_p.id, p_provider_ref);
    end if;
    return jsonb_build_object('ok', true, 'state', 'matched');
  end if;
  perform public.notify_admins(
    'system', 'A payout settled for a different amount',
    'The provider settled a different amount from the one we expected. Open Payments to review it.',
    'payout', v_p.id::text, '/admin/payments/',
    'payout_difference:' || v_p.id::text, 'all', null, 'admin_operations');
  return jsonb_build_object('ok', true, 'state', 'difference');
end;
$$;
revoke all on function public.service_payout_record_settlement(text, integer, text) from public, anon, authenticated;
grant execute on function public.service_payout_record_settlement(text, integer, text) to service_role;

-- Payouts sent for more than N days with no settlement raise one alert each. Run by the timer.
create or replace function public.flag_unsettled_payouts()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.booking_policy_settings;
  v_p record;
  v_n integer := 0;
begin
  select * into s from public.booking_policy_settings where id = 'default';
  for v_p in
    select id from public.payouts
     where method = 'direct_split' and status = 'processing' and settled_at is null
       and released_at is not null
       and released_at < timezone('utc', now()) - make_interval(days => s.payout_settle_after_days)
  loop
    perform public.notify_admins(
      'system', 'A payout has not settled',
      'A payout was released several days ago and the provider has not reported it settled.',
      'payout', v_p.id::text, '/admin/payments/',
      'payout_unsettled:' || v_p.id::text, 'all', null, 'admin_operations');
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.flag_unsettled_payouts() from public, anon, authenticated;
grant execute on function public.flag_unsettled_payouts() to service_role;

-- Admin view: expected versus settled, with differences and unsettled first.
create or replace function public.admin_payout_reconciliation(p_state text default 'attention')
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.booking_policy_settings;
  v_rows jsonb;
  v_totals jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into s from public.booking_policy_settings where id = 'default';
  select coalesce(jsonb_agg(q.r order by q.sort_at desc), '[]'::jsonb) into v_rows from (
    select jsonb_build_object(
             'payout_id', p.id, 'reference', p.reference, 'booking_id', p.booking_id,
             'stage', p.stage, 'method', p.method, 'status', p.status,
             'expected_minor', p.amount_minor, 'settled_minor', p.settled_minor,
             'difference_minor', case when p.settled_minor is null then null else p.settled_minor - p.amount_minor end,
             'state', case
               when p.reconcile_state = 'difference' then 'difference'
               when p.status = 'failed' then 'failed'
               when p.method = 'direct_split' and p.status = 'processing' and p.settled_at is null
                    and p.released_at < timezone('utc', now()) - make_interval(days => s.payout_settle_after_days)
                 then 'unsettled'
               when p.reconcile_state = 'matched' or p.status = 'paid' then 'matched'
               else 'open' end,
             'attempts', p.attempts, 'last_error_code', p.last_error_code,
             'released_at', p.released_at) as r,
           coalesce(p.released_at, p.created_at) as sort_at
      from public.payouts p
     where p.status in ('processing', 'paid', 'failed')
  ) q
  where p_state = 'all'
     or (p_state = 'attention' and (q.r->>'state') in ('difference', 'failed', 'unsettled'))
     or (p_state = (q.r->>'state'))
  limit 200;
  select jsonb_build_object(
           'expected_minor', coalesce(sum(amount_minor), 0),
           'settled_minor', coalesce(sum(settled_minor), 0),
           'differences', count(*) filter (where reconcile_state = 'difference'))
    into v_totals
    from public.payouts where status in ('processing', 'paid', 'failed');
  return jsonb_build_object('rows', v_rows, 'totals', v_totals);
end;
$$;
revoke all on function public.admin_payout_reconciliation(text) from public, anon;
grant execute on function public.admin_payout_reconciliation(text) to authenticated;

-- The beneficiary is the provider's handle to the account, so the number is never kept. ---------
create or replace function public.service_vendor_bank_set_beneficiary(p_user_id uuid, p_ref text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.vendor_bank_accounts a
     set transfer_beneficiary_ref = left(p_ref, 80)
   where a.vendor_profile_id = (select id from public.vendor_profiles where user_id = p_user_id);
end;
$$;
revoke all on function public.service_vendor_bank_set_beneficiary(uuid, text) from public, anon, authenticated;
grant execute on function public.service_vendor_bank_set_beneficiary(uuid, text) to service_role;

do $outer$
begin
  perform cron.schedule('askalert-flag-unsettled-payouts', '17 * * * *', $job$select public.flag_unsettled_payouts();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end;
$outer$;
