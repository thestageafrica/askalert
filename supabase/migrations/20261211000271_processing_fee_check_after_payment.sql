-- =============================================================================
-- Migration 271: check the fee after payment.
--
-- The provider's verification is used as before. This wraps the function that applies it:
--   * the amount expected is the amount of the checkout attempt (price plus fee line),
--   * the cost is compared with the fee line: a shortfall holds the payment (status fee_shortfall) until the buyer
--     pays the difference, and an excess from a local card on the international choice is queued back,
--   * a second successful charge for a paid payment is recorded and admins are told.
-- Only the card country class (local, international, unknown) is kept. No card digits, issuer or names.
-- Payouts of payments taken this way wait for settlement. Tickets and jobs do not.
-- Down: supabase/rollbacks/20261211000271_processing_fee_check_after_payment.down.sql
-- =============================================================================

alter table public.payments drop constraint if exists payments_status_check;
alter table public.payments add constraint payments_status_check check (status in (
  'pending', 'draft', 'pending_payment', 'processing', 'paid',
  'failed', 'expired', 'cancelled', 'refunded', 'partially_refunded', 'fee_shortfall'));
alter table public.payments drop constraint if exists payments_purpose_check;
alter table public.payments add constraint payments_purpose_check check (purpose in (
  'booking', 'inspection_fee', 'job_balance', 'milestone', 'booking_fee', 'service_payment', 'inspection_balance',
  'change_order', 'plan', 'buyer_starter', 'vendor_pro', 'credit_topup', 'staged_fee', 'fee_topup'));

alter table public.payments
  add column if not exists parent_payment_id uuid references public.payments (id) on delete cascade,
  add column if not exists card_class text check (card_class in ('local', 'international', 'unknown')),
  add column if not exists provider_cost_minor integer,
  add column if not exists provider_cost_vat_minor integer,
  add column if not exists stampduty_minor integer,
  -- Fee line collected (without our own VAT on it) less what the provider charged, VAT included.
  add column if not exists processing_variance_minor integer,
  add column if not exists fee_shortfall_minor integer,
  add column if not exists fee_shortfall_deadline timestamptz,
  add column if not exists settled_at timestamptz,
  add column if not exists settlement_source text;

create table if not exists public.payment_fee_events (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments (id) on delete cascade,
  kind text not null check (kind in ('shortfall', 'shortfall_paid', 'shortfall_cancelled', 'excess', 'double_charge', 'chargeback')),
  amount_minor integer not null default 0 check (amount_minor >= 0),
  fee_minor integer not null default 0 check (fee_minor >= 0),
  ref text,
  note text not null default '',
  created_by uuid,
  created_at timestamptz not null default timezone('utc', now())
);
create unique index if not exists payment_fee_events_once_idx on public.payment_fee_events (payment_id, kind, ref) where ref is not null;
alter table public.payment_fee_events enable row level security;
drop policy if exists payment_fee_events_admin_read on public.payment_fee_events;
create policy payment_fee_events_admin_read on public.payment_fee_events for select to authenticated using (public.is_admin());
drop policy if exists payment_fee_events_service on public.payment_fee_events;
create policy payment_fee_events_service on public.payment_fee_events for all to service_role using (true) with check (true);
revoke all on public.payment_fee_events from anon, authenticated;
grant select on public.payment_fee_events to authenticated;
grant select, insert, update, delete on public.payment_fee_events to service_role;

insert into public.notification_templates (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('payment.fee_shortfall', null, 'One more step for your payment',
   'Your card cost more to process than the fee shown. Pay the difference of {{amount}} to continue, or cancel for a refund.',
   '/app/invoices/', '["in_app","push","email"]'::jsonb, null)
on conflict do nothing;

-- The fee line in the books, on its own accounts so refunds of the price never reverse it.
create or replace function public.write_processing_fee_ledger(p_payment_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  p public.payments;
  v_group uuid := gen_random_uuid();
begin
  select * into p from public.payments where id = p_payment_id;
  if p.id is null or p.processing_fee_minor <= 0
     or exists (select 1 from public.ledger_entries where payment_id = p.id and memo_code = 'proc_line_recv') then
    return;
  end if;
  insert into public.ledger_entries (entry_group_id, payment_id, account, direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo)
  values (v_group, p.id, 'booking_funds', 'debit', p.processing_fee_minor, p.processing_fee_minor, 0, 'NGN', 'proc_line_recv', 'Processing fee received');
  insert into public.ledger_entries (entry_group_id, payment_id, account, direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo)
  values (v_group, p.id, 'processing_fee_income', 'credit', p.processing_fee_minor - p.processing_fee_vat_minor, 0,
          p.processing_fee_minor - p.processing_fee_vat_minor, 'NGN', 'proc_line', 'Processing fee paid by the buyer');
  if p.processing_fee_vat_minor > 0 then
    insert into public.ledger_entries (entry_group_id, payment_id, account, direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo)
    values (v_group, p.id, 'processing_fee_vat', 'credit', p.processing_fee_vat_minor, 0, p.processing_fee_vat_minor, 'NGN', 'proc_line_vat', 'VAT on processing fee');
  end if;
  perform public.assert_ledger_group_balanced(v_group);
end;
$$;
revoke all on function public.write_processing_fee_ledger(uuid) from public, anon, authenticated;
grant execute on function public.write_processing_fee_ledger(uuid) to service_role;

-- A buyer refund or adjustment waits in the existing admin refund queue. Nothing is sent from here.
create or replace function public.queue_fee_refund(p_payment_id uuid, p_amount_minor integer, p_reason text, p_note text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
  v_booking uuid;
begin
  if p_amount_minor is null or p_amount_minor <= 0 then
    return null;
  end if;
  select coalesce(p.booking_id, (select ib.booking_id from public.inspection_bookings ib where ib.id = p.inspection_booking_id))
    into v_booking from public.payments p where p.id = p_payment_id;
  insert into public.refund_requests (payment_id, booking_id, amount_minor, reason_code, note, due_at)
  values (p_payment_id, v_booking, p_amount_minor, p_reason, p_note, timezone('utc', now()) + interval '24 hours')
  on conflict (payment_id) where status = 'pending' do nothing
  returning id into v_id;
  if v_id is not null then
    begin
      perform public.notify_admins('system', 'A refund is waiting for approval',
        'A payment processing adjustment is waiting. Open the refund queue to decide it.',
        'payment', p_payment_id::text, '/admin/disputes/', 'refund_request:' || v_id::text, 'all', null, 'admin_operations');
    exception when others then null;
    end;
  end if;
  return v_id;
end;
$$;
revoke all on function public.queue_fee_refund(uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.queue_fee_refund(uuid, integer, text, text) to service_role;

-- While a payment is held for a shortfall, no second invoice is made for the same thing.
create or replace function public.payments_block_while_fee_shortfall()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.purpose <> 'fee_topup' and exists (
    select 1 from public.payments p
     where p.status = 'fee_shortfall' and p.purpose = new.purpose and p.buyer_user_id = new.buyer_user_id
       and p.booking_id is not distinct from new.booking_id
       and p.inspection_booking_id is not distinct from new.inspection_booking_id
       and not exists (select 1 from public.payment_fee_events e where e.payment_id = p.id and e.kind = 'shortfall_cancelled')
  ) then
    raise exception 'fee_shortfall_open' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.payments_block_while_fee_shortfall() from public, anon, authenticated;
drop trigger if exists payments_no_second_invoice_on_shortfall on public.payments;
create trigger payments_no_second_invoice_on_shortfall before insert on public.payments
  for each row execute function public.payments_block_while_fee_shortfall();

alter function public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid)
  rename to service_apply_flutterwave_charge_pre271;

create or replace function public.service_apply_flutterwave_charge(
  p_tx_ref text, p_provider_ref text, p_provider_event_id text, p_amount_minor integer,
  p_currency text default 'NGN', p_flw_status text default 'successful', p_flw_tx_id bigint default null,
  p_app_fee_minor integer default null, p_merchant_fee_minor integer default null,
  p_amount_settled_minor integer default null, p_requested_payment_id uuid default null,
  p_card_country text default null, p_payment_type text default null,
  p_is_local boolean default null, p_stampduty_minor integer default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  p public.payments;
  a public.payment_attempts;
  s jsonb;
  v_ok boolean := p_flw_status in ('successful', 'completed');
  v_fee integer;
  v_fee_vat integer;
  v_expected integer;
  v_group text;
  v_class text;
  v_country text := upper(btrim(coalesce(p_card_country, '')));
  v_reported integer;
  v_cost integer;
  v_cost_vat integer;
  v_line integer;
  v_diff integer;
  v_tolerance integer;
  v_estimate jsonb;
  v_res jsonb;
  v_topup uuid;
  v_parent uuid;
  v_deadline timestamptz;
begin
  select * into p from public.payments where tx_ref = p_tx_ref for update;
  if p.id is null then
    select py.* into p from public.payments py
      join public.payment_attempts x on x.payment_id = py.id where x.tx_ref = p_tx_ref for update of py;
  end if;
  if p.id is null or (p_requested_payment_id is not null and p_requested_payment_id <> p.id) then
    return public.service_apply_flutterwave_charge_pre271(p_tx_ref, p_provider_ref, p_provider_event_id, p_amount_minor,
      p_currency, p_flw_status, p_flw_tx_id, p_app_fee_minor, p_merchant_fee_minor, p_amount_settled_minor, p_requested_payment_id);
  end if;
  select * into a from public.payment_attempts where payment_id = p.id and tx_ref = p_tx_ref;
  v_group := coalesce(a.method_group, p.processing_method_group);
  v_fee := case when a.charge_minor is not null then a.fee_minor else p.processing_fee_minor end;
  v_fee_vat := case when a.charge_minor is not null then a.fee_vat_minor else p.processing_fee_vat_minor end;
  v_expected := coalesce(a.charge_minor, p.amount_minor + p.processing_fee_minor);

  -- A failed answer never moves a held payment.
  if p.status = 'fee_shortfall' and not v_ok then
    return jsonb_build_object('ok', false, 'reason', 'fee_shortfall');
  end if;

  -- Money taken twice.
  if v_ok and p.status in ('paid', 'fee_shortfall', 'partially_refunded', 'refunded') and a.id is not null and a.status <> 'completed' then
    insert into public.payment_fee_events (payment_id, kind, amount_minor, fee_minor, ref)
    values (p.id, 'double_charge', greatest(p_amount_minor, 0),
            coalesce(p_app_fee_minor, 0) + coalesce(p_merchant_fee_minor, 0), p_tx_ref)
    on conflict (payment_id, kind, ref) where ref is not null do nothing;
    update public.payment_attempts set status = 'completed', flw_tx_id = coalesce(p_flw_tx_id, flw_tx_id) where id = a.id;
    begin
      perform public.notify_admins('system', 'A payment was taken twice',
        'A second successful charge arrived for a payment that was already paid. Refund it from the provider.',
        'payment', p.id::text, '/admin/payments/', 'double_charge:' || p_tx_ref, 'all', null, 'admin_operations');
    exception when others then null;
    end;
    return jsonb_build_object('ok', true, 'double_charge', true, 'payment_id', p.id, 'status', p.status);
  end if;
  if p.status = 'fee_shortfall' then
    return jsonb_build_object('ok', false, 'reason', 'fee_shortfall', 'payment_id', p.id);
  end if;

  -- The inner function compares with the price, so the fee line is taken off what arrived. Anything other than the
  -- attempt's amount therefore stays a mismatch.
  if not v_ok or p.status not in ('pending', 'pending_payment', 'processing', 'failed')
     or v_group is null or p_amount_minor is distinct from v_expected or upper(coalesce(p_currency, 'NGN')) <> p.currency then
    return public.service_apply_flutterwave_charge_pre271(p_tx_ref, p_provider_ref, p_provider_event_id, p_amount_minor - v_fee,
      p_currency, p_flw_status, p_flw_tx_id, p_app_fee_minor, p_merchant_fee_minor, p_amount_settled_minor, p_requested_payment_id);
  end if;

  s := coalesce(p.processing_snapshot, '{}'::jsonb);
  v_class := case
    when p_is_local is true or v_country ~ '(^|[^A-Z])(NG|NGA|NIGERIA)([^A-Z]|$)' then 'local'
    when p_is_local is false or v_country <> '' then 'international'
    when lower(coalesce(p_payment_type, '')) in ('bank_transfer', 'banktransfer', 'ussd', 'account') then 'local'
    else 'unknown' end;

  -- What the charge cost. The settled amount is the money that really arrives; without it, the reported fee plus VAT.
  v_reported := case when p_app_fee_minor is null and p_merchant_fee_minor is null then null
                     else coalesce(p_app_fee_minor, 0) + coalesce(p_merchant_fee_minor, 0) end;
  if p_amount_settled_minor > 0 and p_amount_settled_minor <= p_amount_minor then
    v_cost := p_amount_minor - p_amount_settled_minor;
    v_cost_vat := greatest(v_cost - coalesce(v_reported, v_cost), 0);
  elsif v_reported is not null then
    v_cost_vat := floor(v_reported::numeric * coalesce((s->>'fee_vat_bps')::integer, 0) / 10000 + 0.5)::integer;
    v_cost := v_reported + v_cost_vat;
  elsif v_class <> 'unknown' and s ? 'local_bps' then
    -- No figure from the provider: price the card's own class on what was charged.
    v_estimate := to_jsonb(floor(p_amount_minor::numeric * (case when v_class = 'international' then (s->>'intl_bps')::integer
      else (s->>'local_bps')::integer end) * (10000 + (s->>'fee_vat_bps')::integer) / 100000000 + 0.5)::integer);
    v_cost := (v_estimate #>> '{}')::integer;
    v_cost_vat := null;
  end if;
  v_line := v_fee - v_fee_vat;
  v_diff := v_line - v_cost;
  v_tolerance := coalesce((s->>'tolerance_minor')::integer, 100);

  update public.payments
     set card_class = v_class, provider_cost_minor = v_cost, provider_cost_vat_minor = v_cost_vat,
         stampduty_minor = p_stampduty_minor, processing_variance_minor = v_diff,
         processing_method_group = v_group, processing_fee_minor = v_fee, processing_fee_vat_minor = v_fee_vat
   where id = p.id;

  if coalesce((s->>'enabled')::boolean, false) and p.purpose <> 'fee_topup' and v_diff < -v_tolerance then
    -- Held: nothing is confirmed, so no ticket, job or vendor notice.
    v_deadline := timezone('utc', now()) + make_interval(hours => coalesce((s->>'wait_hours')::integer, 24));
    update public.payments
       set status = 'fee_shortfall', fee_shortfall_minor = -v_diff, fee_shortfall_deadline = v_deadline,
           provider_ref = coalesce(nullif(btrim(coalesce(p_provider_ref, '')), ''), provider_ref),
           flw_tx_id = coalesce(flw_tx_id, p_flw_tx_id), provider_app_fee_minor = p_app_fee_minor,
           provider_merchant_fee_minor = p_merchant_fee_minor, provider_settled_minor = p_amount_settled_minor,
           expires_at = null, updated_at = timezone('utc', now())
     where id = p.id;
    update public.payment_attempts set status = case when tx_ref = p_tx_ref then 'completed' else 'timed_out' end,
           flw_tx_id = case when tx_ref = p_tx_ref then coalesce(p_flw_tx_id, flw_tx_id) else flw_tx_id end
     where payment_id = p.id and status = 'open';
    insert into public.payments (buyer_user_id, provider, purpose, amount_minor, currency, status, description,
      pay_number, parent_payment_id, expires_at, processing_snapshot)
    values (p.buyer_user_id, p.provider, 'fee_topup', -v_diff, p.currency, 'pending', 'Processing fee difference',
      public.get_next_pay_number(), p.id, v_deadline,
      s || jsonb_build_object('enabled', true, 'forced_group', 'international'))
    returning id into v_topup;
    insert into public.payment_fee_events (payment_id, kind, amount_minor, ref)
    values (p.id, 'shortfall', -v_diff, p_tx_ref)
    on conflict (payment_id, kind, ref) where ref is not null do nothing;
    begin
      perform public.notify(p.buyer_user_id::text, 'buyer', 'payment.fee_shortfall',
        jsonb_build_object('amount', public.format_naira_minor(
          (public.processing_line(s || jsonb_build_object('enabled', true), -v_diff, 'international')->>'total_minor')::integer)),
        '/checkout/?id=' || v_topup::text, 'fee_shortfall:' || p.id::text);
    exception when others then
      raise warning 'fee shortfall notice failed: %', sqlstate;
    end;
    return jsonb_build_object('ok', false, 'reason', 'fee_shortfall', 'payment_id', p.id, 'topup_payment_id', v_topup);
  end if;

  v_res := public.service_apply_flutterwave_charge_pre271(p_tx_ref, p_provider_ref, p_provider_event_id, p_amount_minor - v_fee,
    p_currency, p_flw_status, p_flw_tx_id, p_app_fee_minor, p_merchant_fee_minor, p_amount_settled_minor, p_requested_payment_id);
  if not coalesce((v_res->>'ok')::boolean, false) then
    return v_res;
  end if;
  perform public.write_processing_fee_ledger(p.id);

  if coalesce((s->>'enabled')::boolean, false) and v_class = 'local' and v_group = 'international' and v_diff > v_tolerance then
    insert into public.payment_fee_events (payment_id, kind, amount_minor, ref, note)
    values (p.id, 'excess', v_diff, p_tx_ref, coalesce(s->>'excess_handling', 'refund'))
    on conflict (payment_id, kind, ref) where ref is not null do nothing;
    if coalesce(s->>'excess_handling', 'refund') = 'refund' then
      perform public.queue_fee_refund(p.id, v_diff, 'processing_fee_adjustment', 'Local card used on the international choice');
    else
      begin
        perform public.notify_admins('system', 'A buyer is owed a processing fee credit',
          'A local card was used on the international choice. Grant the credit from the payment.',
          'payment', p.id::text, '/admin/payments/', 'fee_credit:' || p.id::text, 'all', null, 'admin_operations');
      exception when others then null;
      end;
    end if;
  end if;

  -- The difference has arrived: confirm the payment it was for.
  if p.purpose = 'fee_topup' and p.parent_payment_id is not null then
    select id into v_parent from public.payments where id = p.parent_payment_id and status = 'fee_shortfall' for update;
    if v_parent is not null and not exists (
         select 1 from public.payment_fee_events where payment_id = v_parent and kind = 'shortfall_cancelled') then
      update public.payments set status = 'processing' where id = v_parent;
      perform public.service_confirm_payment_verified(v_parent, null, 'fee_release:' || v_parent::text, 'charge.completed');
      perform public.write_processing_fee_ledger(v_parent);
      insert into public.payment_fee_events (payment_id, kind, amount_minor, ref)
      values (v_parent, 'shortfall_paid', p.amount_minor, p_tx_ref)
      on conflict (payment_id, kind, ref) where ref is not null do nothing;
    elsif v_parent is not null or exists (select 1 from public.payment_fee_events where payment_id = p.parent_payment_id and kind = 'shortfall_cancelled') then
      perform public.queue_fee_refund(p.id, p.amount_minor, 'fee_shortfall_cancel', 'Difference paid after cancelling');
    end if;
  end if;
  return v_res;
end;
$$;
revoke all on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid, text, text, boolean, integer)
  from public, anon, authenticated;
grant execute on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid, text, text, boolean, integer)
  to service_role;

-- The buyer cancels, or the wait runs out: the payment less what the provider charged goes to the admin refund queue.
create or replace function public.fee_shortfall_close(p_payment_id uuid, p_note text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  p public.payments;
  v_amount integer;
begin
  select * into p from public.payments where id = p_payment_id for update;
  if p.id is null or p.status <> 'fee_shortfall' then
    return jsonb_build_object('ok', false, 'error', 'not_held');
  end if;
  if exists (select 1 from public.payment_fee_events where payment_id = p.id and kind = 'shortfall_cancelled') then
    return jsonb_build_object('ok', true, 'idempotent', true);
  end if;
  v_amount := p.amount_minor + p.processing_fee_minor - coalesce(p.provider_cost_minor, p.processing_fee_minor);
  insert into public.payment_fee_events (payment_id, kind, amount_minor, ref, note)
  values (p.id, 'shortfall_cancelled', greatest(v_amount, 0), p.id::text, left(p_note, 200));
  update public.payments set status = 'cancelled', cancelled_at = timezone('utc', now())
   where parent_payment_id = p.id and purpose = 'fee_topup' and status in ('pending', 'pending_payment', 'processing', 'failed');
  perform public.queue_fee_refund(p.id, v_amount, 'fee_shortfall_cancel', left(p_note, 200));
  return jsonb_build_object('ok', true, 'refund_minor', v_amount);
end;
$$;
revoke all on function public.fee_shortfall_close(uuid, text) from public, anon, authenticated;
grant execute on function public.fee_shortfall_close(uuid, text) to service_role;

create or replace function public.cancel_fee_shortfall(p_payment_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_parent uuid;
begin
  -- Either the held payment or its difference invoice may be named.
  select coalesce(p.parent_payment_id, p.id) into v_parent from public.payments p
   where p.id = p_payment_id and p.buyer_user_id = auth.uid();
  if v_parent is null then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return public.fee_shortfall_close(v_parent, 'Buyer cancelled');
end;
$$;
revoke all on function public.cancel_fee_shortfall(uuid) from public, anon;
grant execute on function public.cancel_fee_shortfall(uuid) to authenticated, service_role;

create or replace function public.fee_shortfall_expire()
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  r record;
  v_n integer := 0;
begin
  for r in select id from public.payments p
    where p.status = 'fee_shortfall' and p.fee_shortfall_deadline < timezone('utc', now())
      and not exists (select 1 from public.payment_fee_events e where e.payment_id = p.id and e.kind = 'shortfall_cancelled')
  loop
    perform public.fee_shortfall_close(r.id, 'No answer in time');
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.fee_shortfall_expire() from public, anon, authenticated;
grant execute on function public.fee_shortfall_expire() to service_role;
do $do$ begin
  perform cron.schedule('askalert-fee-shortfall-expiry', '*/15 * * * *', $job$select public.fee_shortfall_expire();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end $do$;

-- The invoice for the difference, for the buyer of a held payment.
create or replace function public.get_payment_fee_hold(p_payment_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  p public.payments;
begin
  select * into p from public.payments where id = p_payment_id;
  if p.id is null or auth.uid() is null or not (p.buyer_user_id is not distinct from auth.uid() or public.is_admin()) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return jsonb_build_object('ok', true, 'difference_payment_id', (
    select t.id from public.payments t where t.parent_payment_id = p.id and t.purpose = 'fee_topup'
       and t.status in ('pending', 'pending_payment', 'processing', 'failed') limit 1));
end;
$$;
revoke all on function public.get_payment_fee_hold(uuid) from public, anon;
grant execute on function public.get_payment_fee_hold(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Settlement. No provider feed exists in this repository: a service job or an admin records it.
-- ---------------------------------------------------------------------------
create or replace function public.service_record_payment_settlement(
  p_payment_id uuid, p_settled_minor integer default null, p_stampduty_minor integer default null, p_source text default 'provider')
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  update public.payments
     set settled_at = coalesce(settled_at, timezone('utc', now())), settlement_source = coalesce(settlement_source, left(p_source, 40)),
         provider_settled_minor = coalesce(p_settled_minor, provider_settled_minor),
         stampduty_minor = coalesce(p_stampduty_minor, stampduty_minor)
   where id = p_payment_id and status in ('paid', 'partially_refunded');
  return jsonb_build_object('ok', found);
end;
$$;
revoke all on function public.service_record_payment_settlement(uuid, integer, integer, text) from public, anon, authenticated;
grant execute on function public.service_record_payment_settlement(uuid, integer, integer, text) to service_role;

create or replace function public.admin_mark_payment_settled(p_payment_id uuid, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_res jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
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
$$;
revoke all on function public.admin_mark_payment_settled(uuid, text) from public, anon;
grant execute on function public.admin_mark_payment_settled(uuid, text) to authenticated, service_role;

-- True while a payout must wait: the payment was charged through the fee checkout and has not settled.
create or replace function public.payout_awaits_settlement(p_payment_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.payments p
     where p.id = p_payment_id and p.processing_method_group is not null and p.settled_at is null
       and coalesce((select r.payout_requires_settlement from public.get_active_rate_settings() r), true));
$$;
revoke all on function public.payout_awaits_settlement(uuid) from public, anon, authenticated;
grant execute on function public.payout_awaits_settlement(uuid) to service_role;

create or replace function public.payouts_wait_for_settlement()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if old.status = 'pending' and new.status in ('processing', 'paid') and public.payout_awaits_settlement(new.payment_id) then
    raise exception 'awaiting_settlement' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.payouts_wait_for_settlement() from public, anon, authenticated;
drop trigger if exists payouts_settlement_gate on public.payouts;
create trigger payouts_settlement_gate before update on public.payouts
  for each row execute function public.payouts_wait_for_settlement();

-- The automatic release skips the waiting ones instead of failing on them.
do $do$
declare
  v_def text := pg_get_functiondef('public.release_due_payouts()'::regprocedure);
  v_new text;
begin
  v_new := replace(v_def, 'where status = ''pending'' and not frozen',
    'where status = ''pending'' and not frozen and not public.payout_awaits_settlement(payment_id)');
  if v_new = v_def then
    raise exception 'release_due_payouts did not match';
  end if;
  execute v_new;
end $do$;

-- The buyer's receipt notices (app, push and email) name the fee as its own line. Vendor notices are not touched.
create or replace function public.payment_receipt_fee_line()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  p public.payments;
begin
  if new.dedupe_key ~ '^payment\.(receipt|confirmed):[0-9a-f-]{36}$' then
    select * into p from public.payments where id = split_part(new.dedupe_key, ':', 2)::uuid;
    if p.processing_fee_minor > 0 and new.user_id = p.buyer_user_id::text then
      new.body := new.body || ' Payment processing fee: ₦' || to_char(p.processing_fee_minor / 100.0, 'FM999,999,990.00')
        || '. Total charged: ₦' || to_char((p.amount_minor + p.processing_fee_minor) / 100.0, 'FM999,999,990.00') || '.';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.payment_receipt_fee_line() from public, anon, authenticated;
drop trigger if exists notifications_receipt_fee_line on public.notifications;
create trigger notifications_receipt_fee_line before insert on public.notifications
  for each row execute function public.payment_receipt_fee_line();
