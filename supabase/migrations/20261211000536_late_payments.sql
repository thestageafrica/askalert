-- 536: money that arrives after its invoice closed (Round 6).
--
-- Only payment states and checks change. No fee, payout or refund amount is worked out differently.
--   1. A failed answer never changes a payment that is paid, cancelled, expired or refunded.
--   2. A success for a closed payment is written down with Flutterwave's number and the amount. Staff get one alert, the buyer one
--      notice. It never marks the payment paid, moves the booking or makes a payout. Staff return it in Flutterwave and record it.
--   3. Two paid payments for the same part of one booking: staff are told at once and that booking's payouts wait until staff clear it.
--   4. A buyer's change that replaces a payment is refused until the old payment page was checked at Flutterwave and closed
--      (link_check_needed). The function check-payment-link does that, then the same request is sent again.
--   5. Every payment page has an end time, and two Pay taps open one page.

alter table public.payment_attempts
  add column link_started_at timestamptz,
  add column link_ends_at timestamptz,
  add column link_closed_at timestamptz;
comment on column public.payment_attempts.link_closed_at is 'When we asked Flutterwave, heard "not paid", and closed the page.';

create table public.late_payments (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments (id) on delete cascade,
  tx_ref text not null,
  flw_tx_id bigint,
  provider_ref text,
  amount_minor integer not null check (amount_minor >= 0),
  currency text not null default 'NGN',
  provider_fee_minor integer,
  reason text not null check (reason in ('closed', 'already_paid', 'taken_twice')),
  status text not null default 'open' check (status in ('open', 'returned')),
  received_at timestamptz not null default timezone('utc', now()),
  returned_at timestamptz,
  returned_by uuid,
  return_reference text,
  return_note text,
  check ((status = 'returned') = (returned_at is not null and return_reference is not null))
);
create unique index late_payments_charge_idx on public.late_payments (tx_ref, coalesce(flw_tx_id, 0));
create index late_payments_payment_idx on public.late_payments (payment_id);
create index late_payments_open_idx on public.late_payments (received_at) where status = 'open';

create table public.booking_paid_twice (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  stage text not null,
  created_at timestamptz not null default timezone('utc', now()),
  cleared_at timestamptz,
  cleared_by uuid,
  clear_note text
);
create unique index booking_paid_twice_open_idx on public.booking_paid_twice (booking_id, stage) where cleared_at is null;

alter table public.late_payments enable row level security;
alter table public.booking_paid_twice enable row level security;
create policy late_payments_staff_read on public.late_payments for select to authenticated
  using (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_readonly', 'admin_finance']));
create policy booking_paid_twice_staff_read on public.booking_paid_twice for select to authenticated
  using (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_readonly', 'admin_finance']));
create policy late_payments_service on public.late_payments for all to service_role using (true) with check (true);
create policy booking_paid_twice_service on public.booking_paid_twice for all to service_role using (true) with check (true);
revoke all on public.late_payments, public.booking_paid_twice from public, anon, authenticated;
grant select on public.late_payments, public.booking_paid_twice to authenticated;
grant select, insert, update, delete on public.late_payments, public.booking_paid_twice to service_role;

insert into public.notification_templates (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values ('payment.late_received', null, 'Your payment came in late',
        '{{amount}} for {{pay_number}} came in after that invoice closed. We received it and will return it.',
        '/app/invoices/', '["in_app","push","email"]'::jsonb, null)
on conflict do nothing;

-- ── Which part of a booking a payment is for ─────────────────────────────────

create function public.payment_booking_id(p public.payments)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(p.booking_id, (select i.booking_id from public.inspection_bookings i where i.id = p.inspection_booking_id),
                  (select b.id from public.bookings b where p.inspection_booking_id is not null and b.inspection_booking_id = p.inspection_booking_id limit 1));
$$;

-- Null when the payment is not for one part of a booking that is paid once.
create function public.payment_stage(p public.payments)
returns text language sql immutable set search_path = public as $$
  select case when p.booking_id is null and p.inspection_booking_id is null then null
              when p.purpose in ('service_payment', 'inspection_balance', 'booking', 'job_balance') then 'job'
              when p.purpose in ('inspection_fee', 'booking_fee') then p.purpose
              when p.purpose = 'change_order' and p.meta->>'change_id' is not null then 'change:' || (p.meta->>'change_id') end;
$$;

-- The other payments for the same part of the same booking.
create function public.payment_siblings(p public.payments)
returns setof public.payments language sql stable security definer set search_path = public as $$
  select o.* from public.payments o
   where public.payment_stage(p) is not null and o.id <> p.id
     and (o.booking_id = public.payment_booking_id(p)
          or o.inspection_booking_id in (select b.inspection_booking_id from public.bookings b where b.id = public.payment_booking_id(p) and b.inspection_booking_id is not null)
          or (p.inspection_booking_id is not null and o.inspection_booking_id = p.inspection_booking_id))
     and public.payment_stage(o) = public.payment_stage(p);
$$;

-- ── A late success ───────────────────────────────────────────────────────────

create function public.late_payment_store(p_payment_id uuid, p_reason text, p_tx_ref text, p_flw_tx_id bigint, p_ref text, p_amount integer, p_currency text, p_fee integer)
returns uuid language sql security definer set search_path = public as $$
  insert into public.late_payments (payment_id, tx_ref, flw_tx_id, provider_ref, amount_minor, currency, provider_fee_minor, reason)
  values (p_payment_id, p_tx_ref, p_flw_tx_id, nullif(btrim(coalesce(p_ref, '')), ''), greatest(coalesce(p_amount, 0), 0), upper(coalesce(p_currency, 'NGN')), p_fee, p_reason)
  on conflict (tx_ref, (coalesce(flw_tx_id, 0))) do nothing
  returning id;
$$;

-- One alert for each payment, named by its number. Another charge for it raises the same alert again.
create function public.late_payment_alert(p public.payments, p_amount integer)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_key text := 'late-payment:' || p.id::text; v_now timestamptz := timezone('utc', now());
  v_name text := coalesce(p.pay_number, left(p.id::text, 8));
begin
  insert into public.admin_notifications as n (type, severity, title, body, entity_type, entity_id, deep_link, dedupe_key, audience, first_at)
  values ('system', 'critical', 'Money came in late for ' || v_name,
          public.format_naira_minor(p_amount) || ' arrived after this invoice closed. Refund it in Flutterwave, then record it.',
          'payment', p.id::text, '/payments/#late-payments', v_key, 'all', v_now)
  on conflict (dedupe_key) do update set repeats = n.repeats + 1, created_at = v_now,
    body = 'More than one payment arrived after this invoice closed. Refund each one in Flutterwave, then record it.'
  returning id into v_id;
  delete from public.admin_notification_reads where notification_id = v_id;
end;
$$;

-- Asked before anything else happens to a charge. Null means: carry on as before.
create function public.late_charge_check(p public.payments, p_attempt_id uuid, p_ok boolean, p_tx_ref text, p_ref text, p_event_id text, p_flw_status text,
  p_flw_tx_id bigint, p_amount integer, p_currency text, p_fee integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_open constant text[] := array['draft', 'pending', 'pending_payment', 'processing', 'failed']; v_reason text; v_row uuid;
begin
  if not p_ok then
    if p.status = any (v_open) or p.status = 'fee_shortfall' then return null; end if;
    insert into public.payment_events (provider, provider_event_id, event_type, payment_id, payload, status, error)
    values ('flutterwave', p_event_id, 'charge.failed', p.id, jsonb_build_object('tx_ref', p_tx_ref, 'flw_status', p_flw_status), 'ignored', 'payment_closed')
    on conflict (provider, provider_event_id) do nothing;
    update public.payment_attempts set status = 'failed', updated_at = timezone('utc', now()) where id = p_attempt_id and status = 'open';
    return jsonb_build_object('ok', false, 'reason', 'flw_status_not_successful', 'flw_status', p_flw_status, 'kept_status', p.status);
  end if;

  if p.status in ('cancelled', 'expired') then
    v_reason := 'closed';
  elsif p.status = any (v_open) and public.payment_stage(p) is not null then
    -- Two charges for one part of a booking wait for each other here, so the second one sees the first.
    perform pg_advisory_xact_lock(hashtextextended('paid-once:' || public.payment_booking_id(p)::text, 0));
    if exists (select 1 from public.payment_siblings(p) o where o.status in ('paid', 'partially_refunded', 'fee_shortfall')) then
      v_reason := 'already_paid';
      update public.payments set status = 'cancelled', cancelled_at = timezone('utc', now()), failed_reason = 'already_paid', updated_at = timezone('utc', now()) where id = p.id;
    end if;
  end if;
  if v_reason is null then return null; end if;

  v_row := public.late_payment_store(p.id, v_reason, p_tx_ref, p_flw_tx_id, p_ref, p_amount, p_currency, p_fee);
  update public.payment_attempts set status = 'completed', flw_tx_id = coalesce(flw_tx_id, p_flw_tx_id), updated_at = timezone('utc', now()) where id = p_attempt_id;
  if v_row is not null then
    insert into public.payment_events (provider, provider_event_id, event_type, payment_id, payload, status, error)
    values ('flutterwave', p_event_id, 'charge.completed', p.id, jsonb_build_object('tx_ref', p_tx_ref, 'amount_minor', p_amount), 'ignored', 'late_payment')
    on conflict (provider, provider_event_id) do nothing;
    -- The record above stays, whatever happens to a notice.
    begin
      perform public.late_payment_alert(p, p_amount);
    exception when others then perform public.ops_alert('payment_late', sqlstate);
    end;
    begin
      if p.buyer_user_id is not null then
        perform public.notify(p.buyer_user_id::text, coalesce(p.meta->>'mode', 'buyer'), 'payment.late_received',
          jsonb_build_object('amount', public.format_naira_minor(p_amount), 'pay_number', coalesce(p.pay_number, 'your invoice')),
          '/checkout/?id=' || p.id::text, 'late_received:' || v_row::text);
      end if;
    exception when others then perform public.ops_alert('payment_late', sqlstate);
    end;
  end if;
  return jsonb_build_object('ok', false, 'reason', 'late_payment', 'payment_id', p.id);
end;
$$;

select public.migration_patch('536', 'public.service_apply_flutterwave_charge_pre424(text,text,text,integer,text,text,bigint,integer,integer,integer,uuid,text,text,boolean,integer)', array[
$o$  v_expected := coalesce(a.charge_minor, p.amount_minor + p.processing_fee_minor);$o$,
$n$  v_expected := coalesce(a.charge_minor, p.amount_minor + p.processing_fee_minor);
  v_res := public.late_charge_check(p, a.id, v_ok, p_tx_ref, p_provider_ref, p_provider_event_id, p_flw_status, p_flw_tx_id, p_amount_minor, p_currency,
    coalesce(p_app_fee_minor, 0) + coalesce(p_merchant_fee_minor, 0));
  if v_res is not null then return v_res; end if;$n$,
$o$    update public.payment_attempts set status = 'completed', flw_tx_id = coalesce(p_flw_tx_id, flw_tx_id) where id = a.id;
    begin$o$,
$n$    update public.payment_attempts set status = 'completed', flw_tx_id = coalesce(p_flw_tx_id, flw_tx_id) where id = a.id;
    perform public.late_payment_store(p.id, 'taken_twice', p_tx_ref, p_flw_tx_id, p_provider_ref, p_amount_minor, p_currency, coalesce(p_app_fee_minor, 0) + coalesce(p_merchant_fee_minor, 0));
    begin$n$]);

-- The same rule inside the older function, for any other caller.
select public.migration_patch('536', 'public.service_apply_flutterwave_charge_pre271(text,text,text,integer,text,text,bigint,integer,integer,integer,uuid)', array[
$o$     where id = v_pay.id and status not in ('paid');$o$,
$n$     where id = v_pay.id and status in ('draft', 'pending', 'pending_payment', 'processing', 'failed');$n$]);

-- ── Two paid payments for one part of a booking ──────────────────────────────

create function public.payments_paid_twice()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_booking uuid; v_stage text; v_id uuid;
begin
  v_stage := public.payment_stage(new);
  if v_stage is null then return new; end if;
  v_booking := public.payment_booking_id(new);
  if v_booking is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('paid-once:' || v_booking::text, 0));
  if not exists (select 1 from public.payment_siblings(new) o where o.status in ('paid', 'partially_refunded')) then return new; end if;
  insert into public.booking_paid_twice (booking_id, stage) values (v_booking, v_stage)
  on conflict (booking_id, stage) where cleared_at is null do nothing returning id into v_id;
  if v_id is not null then
    begin
      insert into public.admin_notifications (type, severity, title, body, entity_type, entity_id, deep_link, dedupe_key, audience)
      values ('system', 'critical', 'A booking was paid twice: ' || coalesce(new.pay_number, left(new.id::text, 8)),
              'Two payments for the same part of one booking are marked paid. Its payouts wait until you clear it.',
              'booking', v_booking::text, '/payments/#late-payments', 'paid-twice:' || v_id::text, 'all')
      on conflict (dedupe_key) do nothing;
    exception when others then perform public.ops_alert('payment_paid_twice', sqlstate);
    end;
  end if;
  return new;
end;
$$;
create trigger payments_paid_twice after update of status on public.payments
  for each row when (new.status = 'paid' and old.status is distinct from 'paid') execute function public.payments_paid_twice();

create function public.payout_paid_twice(p_booking_id uuid, p_payment_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.booking_paid_twice t where t.cleared_at is null
    and t.booking_id = coalesce(p_booking_id, (select public.payment_booking_id(p) from public.payments p where p.id = p_payment_id)));
$$;

-- AA002 is the code the automatic release already skips. The answer to a transfer that was sent is always taken.
create function public.payouts_wait_for_paid_twice()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.payout_paid_twice(new.booking_id, new.payment_id) then
    raise exception 'booking_paid_twice' using errcode = 'AA002';
  end if;
  return new;
end;
$$;
create trigger payouts_paid_twice_gate before update of status on public.payouts
  for each row when ((old.status = 'pending' and new.status in ('processing', 'paid'))
                     or (old.status = 'processing' and new.status = 'paid' and new.method is distinct from 'transfer'))
  execute function public.payouts_wait_for_paid_twice();

select public.migration_patch('536', 'public.service_payout_transfer_claim(integer,integer)', array[
$o$       and not public.vendor_bank_payouts_paused(p.vendor_profile_id)$o$,
$n$       and not public.vendor_bank_payouts_paused(p.vendor_profile_id)
       and not public.payout_paid_twice(p.booking_id, p.payment_id)
       and not exists (select 1 from public.payouts tw where tw.carried_by = p.id and public.payout_paid_twice(tw.booking_id, tw.payment_id))$n$]);
select public.migration_patch('536', 'public.payout_fee_apply(uuid)', array[
$o$       and not public.payout_awaits_settlement(q.payment_id) and not public.payout_refund_open(q.payment_id)$o$,
$n$       and not public.payout_awaits_settlement(q.payment_id) and not public.payout_refund_open(q.payment_id)
       and not public.payout_paid_twice(q.booking_id, q.payment_id)$n$]);

-- ── Before a payment is replaced ─────────────────────────────────────────────

create function public.payment_link_unchecked(p_payment_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.payment_attempts a
    where a.payment_id = p_payment_id and a.link_closed_at is null and a.status <> 'completed'
      and (a.checkout_url is not null or a.link_started_at > timezone('utc', now()) - interval '1 minute'));
$$;

-- The payment's ID follows the code, so the app knows which one to have checked.
create function public.payment_link_refuse(p_payment_id uuid)
returns void language plpgsql set search_path = public as $$
begin
  raise exception 'link_check_needed:%', p_payment_id using errcode = '22023';
end;
$$;

-- Only the buyer's own change is asked to wait. Staff, a cancelled visit and the clock close a payment as before, and money that
-- still comes in is then a late payment.
create function public.payments_check_old_link()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_old uuid;
begin
  if auth.uid() is null or auth.uid() is distinct from new.buyer_user_id then return new; end if;
  if tg_op = 'UPDATE' then
    if new.failed_reason is distinct from 'booking_cancelled' and public.payment_link_unchecked(new.id) then perform public.payment_link_refuse(new.id); end if;
  elsif public.payment_stage(new) is not null then
    select o.id into v_old from public.payment_siblings(new) o
     where o.status in ('pending', 'pending_payment', 'processing', 'failed', 'cancelled', 'expired') and public.payment_link_unchecked(o.id) limit 1;
    if v_old is not null then perform public.payment_link_refuse(v_old); end if;
  end if;
  return new;
end;
$$;
create trigger payments_check_old_link before update of status on public.payments
  for each row when (new.status = 'cancelled' and old.status in ('draft', 'pending', 'pending_payment', 'processing', 'failed', 'expired'))
  execute function public.payments_check_old_link();
create trigger payments_check_old_link_new before insert on public.payments for each row execute function public.payments_check_old_link();

-- Choosing another split changes the booking before the new invoice is made, so it asks first too.
select public.migration_patch('536', 'public.buyer_choose_split(uuid,integer)', array[
$o$  update public.bookings set payout_plan = v_plan,$o$,
$n$  if v_plan is distinct from b.payout_plan then
    perform public.payment_link_refuse(p.id) from public.payments p
     where p.booking_id = b.id and public.payment_stage(p) = 'job' and p.status in ('pending', 'pending_payment', 'processing', 'failed') and public.payment_link_unchecked(p.id);
  end if;
  update public.bookings set payout_plan = v_plan,$n$]);

-- ── Opening and closing a payment page (called by the functions only) ────────

create function public.service_payment_link_start(p_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.payment_attempts; p public.payments; v_now timestamptz := timezone('utc', now());
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'permission_denied' using errcode = '42501'; end if;
  select x.* into p from public.payments x join public.payment_attempts y on y.payment_id = x.id where y.id = p_attempt_id for update of x;
  select * into a from public.payment_attempts where id = p_attempt_id for update;
  if a.id is null or a.status <> 'open' or p.status not in ('pending', 'pending_payment', 'processing', 'failed') then
    return jsonb_build_object('state', 'closed', 'status', p.status);
  end if;
  if a.checkout_url is not null then return jsonb_build_object('state', 'ready', 'checkout_url', a.checkout_url); end if;
  if a.link_started_at > v_now - interval '30 seconds' then return jsonb_build_object('state', 'wait'); end if;
  update public.payment_attempts set link_started_at = v_now where id = a.id;
  return jsonb_build_object('state', 'go');
end;
$$;

-- No link: opening it did not work, and the next tap may try at once. Answers whether the payment is still open.
create function public.service_payment_link_opened(p_attempt_id uuid, p_checkout_url text, p_ends_at timestamptz)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'permission_denied' using errcode = '42501'; end if;
  if p_checkout_url is null then
    update public.payment_attempts set link_started_at = null where id = p_attempt_id and checkout_url is null;
    return false;
  end if;
  update public.payment_attempts set checkout_url = p_checkout_url, link_ends_at = p_ends_at, updated_at = timezone('utc', now()) where id = p_attempt_id;
  return exists (select 1 from public.payment_attempts a join public.payments p on p.id = a.payment_id
    where a.id = p_attempt_id and a.status = 'open' and p.status in ('pending', 'pending_payment', 'processing', 'failed'));
end;
$$;

create function public.service_payment_link_closed(p_attempt_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_payment uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'permission_denied' using errcode = '42501'; end if;
  update public.payment_attempts set link_closed_at = timezone('utc', now()), status = case when status = 'open' then 'timed_out' else status end, updated_at = timezone('utc', now())
   where id = p_attempt_id returning payment_id into v_payment;
  update public.payments p set status = 'pending_payment', updated_at = timezone('utc', now())
   where p.id = v_payment and p.status = 'processing' and not exists (select 1 from public.payment_attempts a where a.payment_id = p.id and a.status = 'open');
end;
$$;

-- A late payment has its own list, so it is not also "paid at the provider but not here".
select public.migration_patch('536', 'public.service_record_payment_mismatch(text,text)', array[
$o$  select coalesce((select p.id from public.payments p where p.tx_ref = p_tx_ref limit 1),$o$,
$n$  if v_reason = 'late_payment' then return; end if;
  select coalesce((select p.id from public.payments p where p.tx_ref = p_tx_ref limit 1),$n$]);

-- What the buyer sees on the invoice.
create function public.late_payment_note(p_payment_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when count(*) = 0 then '{}'::jsonb
              else jsonb_build_object('late_payment', jsonb_build_object('amount_minor', sum(l.amount_minor), 'returned', bool_and(l.status = 'returned'))) end
    from public.late_payments l where l.payment_id = p_payment_id and l.reason <> 'taken_twice';
$$;
select public.migration_patch('536', 'public.get_payment_invoice(uuid)', array[
$o$ || public.club_dollar_note(p.id);$o$,
$n$ || public.club_dollar_note(p.id) || public.late_payment_note(p.id);$n$]);

-- ── Admin ────────────────────────────────────────────────────────────────────

create function public.admin_late_payments()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_open jsonb; v_done jsonb; v_twice jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(row_to_json(q)::jsonb order by q.received_at), '[]'::jsonb) into v_open from (
    select l.id, l.payment_id, coalesce(p.pay_number, left(p.id::text, 8)) as pay_number, l.flw_tx_id::text as flw_number, l.amount_minor, l.reason, l.received_at,
           p.status::text as payment_status
      from public.late_payments l join public.payments p on p.id = l.payment_id where l.status = 'open' order by l.received_at limit 100) q;
  select coalesce(jsonb_agg(row_to_json(q)::jsonb order by q.returned_at desc), '[]'::jsonb) into v_done from (
    select l.id, l.payment_id, coalesce(p.pay_number, left(p.id::text, 8)) as pay_number, l.flw_tx_id::text as flw_number, l.amount_minor, l.returned_at, l.return_reference
      from public.late_payments l join public.payments p on p.id = l.payment_id where l.status = 'returned' order by l.returned_at desc limit 20) q;
  select coalesce(jsonb_agg(row_to_json(q)::jsonb order by q.created_at), '[]'::jsonb) into v_twice from (
    select t.id, t.booking_id, t.created_at,
           (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'pay_number', coalesce(p.pay_number, left(p.id::text, 8)), 'amount_minor', p.amount_minor, 'status', p.status) order by p.created_at), '[]'::jsonb)
              from public.payments p
             where (p.booking_id = b.id or (b.inspection_booking_id is not null and p.inspection_booking_id = b.inspection_booking_id))
               and public.payment_stage(p) = t.stage and p.status in ('paid', 'partially_refunded', 'refunded')) as payments
      from public.booking_paid_twice t join public.bookings b on b.id = t.booking_id where t.cleared_at is null order by t.created_at limit 50) q;
  return jsonb_build_object('open', v_open, 'returned', v_done, 'twice', v_twice);
end;
$$;

-- Writes down what staff did in Flutterwave. It sends no money and changes no payment.
create function public.admin_record_late_return(p_late_id uuid, p_reference text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.late_payments; v_ref text := btrim(coalesce(p_reference, '')); v_note text := btrim(coalesce(p_note, ''));
begin
  if not public.has_admin_role(array['admin_super', 'admin_finance']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if char_length(v_note) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;
  -- A ten digit number is an account number, not a reference.
  if char_length(v_ref) < 3 or char_length(v_ref) > 80 or v_ref ~ '(^|[^0-9])[0-9]{10}([^0-9]|$)' then raise exception 'reference_required' using errcode = '22023'; end if;
  select * into l from public.late_payments where id = p_late_id for update;
  if l.id is null then raise exception 'payment_not_found' using errcode = 'P0002'; end if;
  if l.status = 'returned' then return jsonb_build_object('ok', true, 'idempotent', true); end if;
  update public.late_payments set status = 'returned', returned_at = timezone('utc', now()), returned_by = auth.uid(), return_reference = v_ref, return_note = left(v_note, 500) where id = l.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'late_payment_returned', 'late_payments', l.id, jsonb_build_object('payment_id', l.payment_id, 'amount_minor', l.amount_minor, 'reference', v_ref, 'reason', left(v_note, 500)));
  return jsonb_build_object('ok', true);
end;
$$;

create function public.admin_clear_paid_twice(p_id uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.booking_paid_twice; v_note text := btrim(coalesce(p_note, ''));
begin
  if not public.has_admin_role(array['admin_super', 'admin_finance']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if char_length(v_note) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;
  select * into t from public.booking_paid_twice where id = p_id for update;
  if t.id is null then raise exception 'payment_not_found' using errcode = 'P0002'; end if;
  if t.cleared_at is not null then return jsonb_build_object('ok', true, 'idempotent', true); end if;
  update public.booking_paid_twice set cleared_at = timezone('utc', now()), cleared_by = auth.uid(), clear_note = left(v_note, 500) where id = t.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'paid_twice_cleared', 'booking_paid_twice', t.id, jsonb_build_object('booking_id', t.booking_id, 'stage', t.stage, 'reason', left(v_note, 500)));
  return jsonb_build_object('ok', true);
end;
$$;

-- ── Who may run what ─────────────────────────────────────────────────────────

revoke all on function public.payment_booking_id(public.payments), public.payment_stage(public.payments), public.payment_siblings(public.payments),
  public.late_payment_store(uuid, text, text, bigint, text, integer, text, integer), public.late_payment_alert(public.payments, integer),
  public.late_charge_check(public.payments, uuid, boolean, text, text, text, text, bigint, integer, text, integer),
  public.payments_paid_twice(), public.payout_paid_twice(uuid, uuid), public.payouts_wait_for_paid_twice(), public.payment_link_unchecked(uuid),
  public.payment_link_refuse(uuid), public.payments_check_old_link(), public.late_payment_note(uuid),
  public.service_payment_link_start(uuid), public.service_payment_link_opened(uuid, text, timestamptz), public.service_payment_link_closed(uuid)
  from public, anon, authenticated;
revoke all on function public.admin_late_payments(), public.admin_record_late_return(uuid, text, text), public.admin_clear_paid_twice(uuid, text) from public, anon;
grant execute on function public.service_payment_link_start(uuid), public.service_payment_link_opened(uuid, text, timestamptz), public.service_payment_link_closed(uuid) to service_role;
grant execute on function public.admin_late_payments(), public.admin_record_late_return(uuid, text, text), public.admin_clear_paid_twice(uuid, text) to authenticated;

notify pgrst, 'reload schema';
