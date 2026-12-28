-- Phase 15, prompt 154: the gate, the payment window and the lock. One checkout: the order makes an ordinary
-- invoice in payments. Money is sandbox only: a club invoice is refused unless club_payments is on AND the
-- payment provider is in sandbox. Refunds are approved rows in the existing refund queue; a person sends them.
-- Down: supabase/rollbacks/20261211000363_club_orders.down.sql

create table if not exists public.club_orders (
  id             uuid primary key default gen_random_uuid(),
  batch_id       uuid not null references public.club_batches (id),
  user_id        uuid not null,
  units          integer not null check (units > 0),
  unit_minor     integer not null check (unit_minor > 0),
  total_minor    integer not null check (total_minor > 0),
  terms_version  text not null,
  status         text not null default 'reserved' check (status in ('reserved', 'paid', 'released', 'refund_due', 'refunded', 'collected')),
  payment_id     uuid unique references public.payments (id),
  reserved_until timestamptz not null,
  paid_at        timestamptz,
  created_at     timestamptz not null default timezone('utc', now())
);
create index if not exists club_orders_batch_idx on public.club_orders (batch_id, status);
create index if not exists club_orders_user_idx on public.club_orders (user_id, created_at desc);
create table if not exists public.club_ledger (
  id           bigint generated always as identity primary key,
  batch_id     uuid not null references public.club_batches (id),
  order_id     uuid references public.club_orders (id),
  refund_id    uuid unique,
  kind         text not null check (kind in ('payment_in', 'refund_out', 'supplier_payment', 'cost', 'adjustment')),
  amount_minor integer not null check (amount_minor <> 0),
  note         text not null default '' check (length(note) <= 500),
  actor        uuid,
  created_at   timestamptz not null default timezone('utc', now())
);
do $$
declare t text;
begin
  foreach t in array array['club_orders', 'club_ledger'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('create policy %I on public.%I to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end $$;

alter table public.payments drop constraint if exists payments_purpose_check;
alter table public.payments add constraint payments_purpose_check check (purpose in (
  'booking', 'inspection_fee', 'job_balance', 'milestone', 'booking_fee', 'service_payment', 'inspection_balance',
  'change_order', 'plan', 'buyer_starter', 'vendor_pro', 'credit_topup', 'staged_fee', 'fee_topup', 'club_order'));

create or replace function public.club_units(p_batch uuid, p_user uuid default null, p_live boolean default true)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce(sum(units), 0)::integer from public.club_orders
   where batch_id = p_batch and (p_user is null or user_id = p_user)
     and (status in ('paid', 'collected') or (p_live and status = 'reserved' and reserved_until > timezone('utc', now())));
$$;
revoke all on function public.club_units(uuid, uuid, boolean) from public, anon, authenticated;

create or replace function public.club_checkout(p_batch uuid, p_units integer, p_terms_version text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.club_caller('import');
  b public.club_batches; p public.club_products; r public.rate_settings;
  v_order uuid := gen_random_uuid(); v_payment uuid; v_net integer; v_vat integer; v_total integer;
  v_until timestamptz := timezone('utc', now()) + interval '10 minutes'; v_label text;
begin
  select * into b from public.club_batches where id = p_batch for update;
  select * into p from public.club_products where id = b.product_id;
  if not public.feature_on('club_payments')
     or not coalesce((select sandbox from public.payment_provider_settings where id = 'default'), false) then
    raise exception 'payments_closed' using errcode = '42501';
  end if;
  if b.id is null or b.state <> 'PAYMENT_OPEN' or b.window_ends_at <= timezone('utc', now()) or not p.published
     or (p.demo and not exists (select 1 from public.club_testers where user_id = v_uid)) then
    raise exception 'window_closed' using errcode = '22023';
  end if;
  if p_terms_version is distinct from 'preorder-v1' then
    raise exception 'terms_required' using errcode = '22023';
  end if;
  if timezone('utc', now()) < b.window_opened_at + make_interval(hours => b.priority_hours)
     and not exists (select 1 from public.club_interest where batch_id = b.id and user_id = v_uid and status = 'active')
     and not exists (select 1 from public.club_members where user_id = v_uid and side = 'import' and level = 'ivy') then
    raise exception 'priority_only' using errcode = '22023';
  end if;
  -- Asking again gives up the earlier hold on a place.
  update public.payments set status = 'cancelled', cancelled_at = timezone('utc', now())
   where status = 'pending_payment' and id in (select payment_id from public.club_orders where batch_id = b.id and user_id = v_uid and status = 'reserved');
  update public.club_orders set status = 'released' where batch_id = b.id and user_id = v_uid and status = 'reserved';
  if p_units < p.min_units or public.club_units(b.id, v_uid) + p_units > least(public.club_unit_limit(v_uid, p.id), b.target_units) then
    raise exception 'units_invalid' using errcode = '22023';
  end if;
  if public.club_units(b.id) + p_units > b.target_units then
    raise exception 'sold_out' using errcode = '22023';
  end if;
  r := public.get_active_rate_settings();
  v_net := (b.price->>'unit_minor')::integer * p_units;
  v_vat := (b.price->>'vat_minor')::integer * p_units;
  v_total := v_net + v_vat;
  v_label := 'Ivy Club order: ' || p.name || ' × ' || p_units;
  insert into public.payments (buyer_user_id, provider, purpose, amount_minor, currency, status, description, pay_number,
    breakdown_snapshot, expires_at, net_minor, gross_minor, vat_minor, meta, rates_snapshot)
  values (v_uid, 'flutterwave', 'club_order', v_total, 'NGN', 'pending_payment', v_label, public.get_next_pay_number(),
    jsonb_build_object('purpose', 'club_order', 'mode', 'buyer',
      'line_items', jsonb_build_array(jsonb_build_object('label', p.name, 'unit_minor', (b.price->>'unit_minor')::integer, 'quantity', p_units, 'total_minor', v_net)),
      'subtotal_minor', v_net, 'discount_minor', 0, 'vat_enabled', v_vat > 0, 'vat_pct', r.vat_pct, 'vat_inclusive', r.prices_include_vat,
      'vat_minor', v_vat, 'net_minor', v_net, 'staged_fee_minor', 0, 'total_minor', v_total, 'currency', 'NGN', 'rates_id', r.id,
      'for_label', 'AskAlert is the seller. Pre-order terms preorder-v1.'
        || coalesce(' Expected ' || to_char(b.delivery_from, 'FMDD Mon') || ' to ' || to_char(b.delivery_to, 'FMDD Mon YYYY') || '.', ''),
      'billed_to_label', coalesce((select business_name from public.club_business where user_id = v_uid), 'Your AskAlert account'),
      'computed_at', timezone('utc', now())),
    v_until, v_net, v_total, v_vat,
    jsonb_build_object('purpose', 'club_order', 'mode', 'buyer', 'order_id', v_order, 'terms_version', p_terms_version), row_to_json(r)::jsonb)
  returning id into v_payment;
  insert into public.club_orders (id, batch_id, user_id, units, unit_minor, total_minor, terms_version, payment_id, reserved_until)
  values (v_order, b.id, v_uid, p_units, (b.price->>'unit_total_minor')::integer, v_total, p_terms_version, v_payment, v_until);
  return jsonb_build_object('ok', true, 'order_id', v_order, 'payment_id', v_payment, 'total_minor', v_total, 'reserved_until', v_until);
end;
$$;
revoke all on function public.club_checkout(uuid, integer, text) from public, anon;
grant execute on function public.club_checkout(uuid, integer, text) to authenticated, service_role;

-- An approved refund of what an order paid, in the existing queue. Once per order.
create or replace function public.club_queue_refund(p_order uuid, p_reason text, p_amount_minor integer default null)
returns void language plpgsql security definer set search_path = public as $$
declare o public.club_orders;
begin
  select * into o from public.club_orders where id = p_order for update;
  if o.id is null or o.status not in ('paid', 'collected') then
    return;
  end if;
  insert into public.refunds (payment_id, amount_minor, kind, status, reason)
  values (o.payment_id, coalesce(p_amount_minor, o.total_minor), case when coalesce(p_amount_minor, o.total_minor) < o.total_minor then 'partial' else 'full' end, 'processing', left(p_reason, 200));
  if coalesce(p_amount_minor, o.total_minor) >= o.total_minor then
    update public.club_orders set status = 'refund_due' where id = o.id;
  end if;
  perform public.club_tell(o.user_id, 'import', 'Refund started', 'We are returning your payment the way you paid.', 'club.refund:' || o.id::text);
end;
$$;
revoke all on function public.club_queue_refund(uuid, text, integer) from public, anon, authenticated;

create or replace function public.club_lock(p_batch uuid)
returns void language plpgsql security definer set search_path = public as $$
declare b public.club_batches; v_next uuid := gen_random_uuid(); r record;
begin
  select * into b from public.club_batches where id = p_batch;
  perform public.club_set_state(p_batch, 'LOCKED', 'target reached');
  insert into public.club_batches (id, product_id, state, target_units, gate_multiple, window_hours, priority_hours, cost,
      rate_kobo_per_usd, rate_source, rate_at, fx_buffer_pct, price, show_interest_count)
  values (v_next, b.product_id, 'INTEREST', b.target_units, b.gate_multiple, b.window_hours, b.priority_hours, b.cost,
      b.rate_kobo_per_usd, b.rate_source, b.rate_at, b.fx_buffer_pct, b.price, b.show_interest_count);
  insert into public.club_interest (batch_id, user_id, units, ceiling_minor, priority)
  select v_next, i.user_id, i.units, i.ceiling_minor, true from public.club_interest i
   where i.batch_id = p_batch and i.status = 'active'
     and not exists (select 1 from public.club_orders o where o.batch_id = p_batch and o.user_id = i.user_id and o.status = 'paid');
  for r in select user_id from public.club_interest where batch_id = v_next loop
    perform public.club_tell(r.user_id, 'import', 'This shipment is full', 'You are on the list for the next one, with priority.', 'club.full:' || v_next::text || ':' || r.user_id::text);
  end loop;
end;
$$;
revoke all on function public.club_lock(uuid) from public, anon, authenticated;

-- Called only by the payment confirmation. The batch row is locked, so the last places cannot be sold twice.
create or replace function public.club_confirm_payment(p_payment_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  pay public.payments; o public.club_orders; b public.club_batches; v_group uuid := gen_random_uuid(); v_fits boolean;
begin
  select * into pay from public.payments where id = p_payment_id for update;
  select * into o from public.club_orders where payment_id = p_payment_id;
  if o.id is null or pay.status <> 'paid' then
    raise exception 'club_payment_invalid' using errcode = '22023';
  end if;
  select * into b from public.club_batches where id = o.batch_id for update;
  select * into o from public.club_orders where id = o.id for update;
  if o.status in ('paid', 'refund_due', 'refunded', 'collected') then
    return jsonb_build_object('ok', true, 'idempotent', true);
  end if;
  update public.payments set invoice_number = coalesce(invoice_number, public.get_next_invoice_number()),
         receipt_number = coalesce(receipt_number, public.get_next_receipt_number()) where id = pay.id;

  insert into public.ledger_entries (entry_group_id, payment_id, account, direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo)
  values (v_group, pay.id, 'booking_funds', 'debit', pay.amount_minor, pay.amount_minor, 0, 'NGN', 'club_in', 'Ivy Club order received'),
         (v_group, pay.id, 'club_deposits', 'credit', pay.amount_minor - coalesce(pay.vat_minor, 0), 0, pay.amount_minor - coalesce(pay.vat_minor, 0), 'NGN', 'club_deposit', 'Owed as goods');
  if coalesce(pay.vat_minor, 0) > 0 then
    insert into public.ledger_entries (entry_group_id, payment_id, account, direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo)
    values (v_group, pay.id, 'vat_payable', 'credit', pay.vat_minor, 0, pay.vat_minor, 'NGN', 'club_vat', 'VAT on the AskAlert fee');
  end if;
  perform public.assert_ledger_group_balanced(v_group);
  insert into public.club_ledger (batch_id, order_id, kind, amount_minor) values (b.id, o.id, 'payment_in', pay.amount_minor);

  v_fits := b.state = 'PAYMENT_OPEN' and public.club_units(b.id, null, false) + o.units <= b.target_units
            and public.club_units(b.id, o.user_id, false) + o.units <= public.club_unit_limit(o.user_id, b.product_id);
  update public.club_orders set status = 'paid', paid_at = timezone('utc', now()) where id = o.id;
  if not v_fits then
    perform public.club_queue_refund(o.id, 'Ivy Club: paid after the places were taken');
    return jsonb_build_object('ok', true, 'accepted', false);
  end if;
  perform public.club_tell(o.user_id, 'import', 'Your units are locked', 'Your payment was received. Follow the shipment on your Ivy Club page.', 'club.paid:' || o.id::text);
  if public.club_units(b.id, null, false) >= b.target_units then
    perform public.club_lock(b.id);
  end if;
  return jsonb_build_object('ok', true, 'accepted', true);
end;
$$;
revoke all on function public.club_confirm_payment(uuid) from public, anon, authenticated;

create or replace function public.club_refund_settled()
returns trigger language plpgsql security definer set search_path = public as $$
declare o public.club_orders;
begin
  if new.status = 'succeeded' and old.status is distinct from 'succeeded' then
    select * into o from public.club_orders where payment_id = new.payment_id;
    if o.id is not null then
      insert into public.club_ledger (batch_id, order_id, refund_id, kind, amount_minor)
      values (o.batch_id, o.id, new.id, 'refund_out', -new.amount_minor) on conflict (refund_id) do nothing;
      update public.club_orders set status = 'refunded' where id = o.id and status = 'refund_due';
      if not exists (select 1 from public.club_orders where batch_id = o.batch_id and status in ('paid', 'refund_due')) then
        if exists (select 1 from public.club_batches where id = o.batch_id and state = 'REFUNDING') then
          perform public.club_set_state(o.batch_id, 'REFUNDED', 'all returned');
        end if;
      end if;
      perform public.club_tell(o.user_id, 'import', 'Refund completed', 'Your payment has been returned.', 'club.refunded:' || new.id::text);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.club_refund_settled() from public, anon, authenticated;
drop trigger if exists club_refund_settled on public.refunds;
create trigger club_refund_settled after update of status on public.refunds for each row execute function public.club_refund_settled();

-- Cancelling a batch queues every refund at once.
create or replace function public.club_batch_cancelled()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if new.state = 'CANCELLED' and old.state <> 'CANCELLED' then
    update public.payments set status = 'cancelled', cancelled_at = timezone('utc', now())
     where status = 'pending_payment' and id in (select payment_id from public.club_orders where batch_id = new.id and status = 'reserved');
    update public.club_orders set status = 'released' where batch_id = new.id and status = 'reserved';
    for r in select id from public.club_orders where batch_id = new.id and status = 'paid' loop
      perform public.club_queue_refund(r.id, 'Ivy Club: shipment cancelled');
    end loop;
    if exists (select 1 from public.club_orders where batch_id = new.id and status = 'refund_due') then
      perform public.club_set_state(new.id, 'REFUNDING', 'refunds queued');
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.club_batch_cancelled() from public, anon, authenticated;
drop trigger if exists club_batch_cancelled on public.club_batches;
create trigger club_batch_cancelled after update of state on public.club_batches for each row execute function public.club_batch_cancelled();

create or replace function public.admin_open_club_window(p_batch uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.club_batches; d jsonb; r record;
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  select * into b from public.club_batches where id = p_batch for update;
  if b.id is null or b.state not in ('INTEREST', 'GATE_READY') then
    raise exception 'transition_refused' using errcode = '22023';
  end if;
  d := public.admin_club_demand(p_batch);
  if not (d->>'gate_open')::boolean then
    raise exception 'gate_not_met' using errcode = '22023';
  end if;
  update public.club_batches set window_opened_at = timezone('utc', now()),
         window_ends_at = timezone('utc', now()) + make_interval(hours => window_hours) where id = p_batch;
  perform public.club_set_state(p_batch, 'PAYMENT_OPEN', 'gate met');
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_window_opened', 'club_batches', p_batch, d - 'curve');
  for r in select user_id from public.club_interest where batch_id = p_batch and status = 'active'
           union select user_id from public.club_watchers loop
    perform public.club_tell(r.user_id, 'import', 'Payment is open', 'A shipment you follow is open for payment.', 'club.open:' || p_batch::text || ':' || r.user_id::text);
  end loop;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_open_club_window(uuid) from public, anon;
grant execute on function public.admin_open_club_window(uuid) to authenticated, service_role;

-- A window that ended short of its target.
create or replace function public.admin_close_club_window(p_batch uuid, p_rule text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.club_batches; v_paid integer; r record;
begin
  perform public.club_staff(array['admin_super']);
  if length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into b from public.club_batches where id = p_batch for update;
  if b.id is null or b.state <> 'PAYMENT_OPEN' or b.window_ends_at > timezone('utc', now()) then
    raise exception 'window_still_open' using errcode = '22023';
  end if;
  v_paid := public.club_units(p_batch, null, false);
  if p_rule = 'extend' and not b.extended then
    update public.club_batches set extended = true, window_ends_at = timezone('utc', now()) + make_interval(hours => window_hours) where id = p_batch;
    insert into public.club_batch_events (batch_id, from_state, to_state, actor, note) values (p_batch, b.state, b.state, auth.uid(), 'extended: ' || left(p_reason, 200));
  elsif p_rule = 'top_up' and v_paid > 0 then
    perform public.club_set_state(p_batch, 'LOCKED', 'AskAlert takes the remaining units: ' || left(p_reason, 200));
  elsif p_rule = 'reduce' and v_paid > 0 then
    update public.club_batches set target_units = v_paid where id = p_batch;
    perform public.club_set_state(p_batch, 'LOCKED', 'reduced to the units paid: ' || left(p_reason, 200));
  elsif p_rule = 'cancel' then
    perform public.club_set_state(p_batch, 'CANCELLED', left(p_reason, 200));
  else
    raise exception 'rule_refused' using errcode = '22023';
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_window_closed', 'club_batches', p_batch, jsonb_build_object('rule', p_rule, 'paid_units', v_paid, 'reason', left(p_reason, 200)));
  for r in select distinct user_id from public.club_orders where batch_id = p_batch and status in ('paid', 'refund_due') loop
    perform public.club_tell(r.user_id, 'import', 'Shipment update', case p_rule when 'extend' then 'The payment window was extended.' when 'cancel' then 'This shipment was cancelled.' else 'This shipment is going ahead.' end,
      'club.close:' || p_batch::text || ':' || p_rule || ':' || r.user_id::text);
  end loop;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_close_club_window(uuid, text, text) from public, anon;
grant execute on function public.admin_close_club_window(uuid, text, text) to authenticated, service_role;

create or replace function public.club_cancel_order(p_order uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import'); o public.club_orders; v_state text;
begin
  select * into o from public.club_orders where id = p_order and user_id = v_uid;
  if o.id is null then
    raise exception 'order_not_found' using errcode = '22023';
  end if;
  select state into v_state from public.club_batches where id = o.batch_id for update;
  if v_state <> 'PAYMENT_OPEN' or o.status not in ('paid', 'reserved') then
    raise exception 'cancel_needs_staff' using errcode = '22023';
  end if;
  if o.status = 'reserved' then
    update public.payments set status = 'cancelled', cancelled_at = timezone('utc', now()) where id = o.payment_id and status = 'pending_payment';
    update public.club_orders set status = 'released' where id = o.id;
  else
    perform public.club_queue_refund(o.id, 'Ivy Club: cancelled by the member before the lock');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.club_cancel_order(uuid) from public, anon;
grant execute on function public.club_cancel_order(uuid) to authenticated, service_role;

create or replace function public.club_my_orders()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'batch_id', o.batch_id, 'name', p.name, 'units', o.units,
      'total_minor', o.total_minor, 'status', case when o.status = 'reserved' and o.reserved_until <= timezone('utc', now()) then 'released' else o.status end,
      'payment_id', o.payment_id, 'batch_state', b.state, 'terms_version', o.terms_version) order by o.created_at desc)
    from public.club_orders o join public.club_batches b on b.id = o.batch_id join public.club_products p on p.id = b.product_id
   where o.user_id = v_uid), '[]'::jsonb);
end;
$$;
revoke all on function public.club_my_orders() from public, anon;
grant execute on function public.club_my_orders() to authenticated, service_role;

-- Confirmation, refund entries and the processor fee learn the new purpose.
CREATE OR REPLACE FUNCTION public.service_confirm_payment_verified(p_payment_id uuid, p_provider_ref text DEFAULT NULL::text, p_provider_event_id text DEFAULT NULL::text, p_event_type text DEFAULT 'charge.completed'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_pay            public.payments;
  v_event_id       uuid;
  v_plan_result    jsonb;
  v_payout_id      uuid;
  v_invoice_no     text;
  v_receipt_no     text;
  v_amount_naira   text;
  v_booking_purpose boolean;
begin
  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;

  if p_provider_event_id is not null then
    insert into public.payment_events (
      provider, provider_event_id, event_type, payment_id, payload, status, applied_at
    ) values (
      coalesce(v_pay.provider, 'flutterwave'),
      p_provider_event_id,
      p_event_type,
      p_payment_id,
      jsonb_build_object('provider_ref', p_provider_ref),
      'applied',
      timezone('utc', now())
    )
    on conflict (provider, provider_event_id) do nothing
    returning id into v_event_id;

    if v_event_id is null then
      return jsonb_build_object(
        'ok', true, 'idempotent', true, 'payment_id', p_payment_id, 'status', v_pay.status);
    end if;
  end if;

  if v_pay.status = 'paid' then
    return jsonb_build_object(
      'ok',                    true,
      'idempotent',            true,
      'payment_id',            p_payment_id,
      'status',                'paid',
      'booking_id',            v_pay.booking_id,
      'inspection_booking_id', v_pay.inspection_booking_id,
      'invoice_number',        v_pay.invoice_number,
      'receipt_number',        v_pay.receipt_number,
      'payout_id',             (select id from public.payouts where payment_id = p_payment_id limit 1)
    );
  end if;

  if v_pay.status not in ('pending', 'pending_payment', 'processing', 'failed') then
    raise exception 'payment_not_confirmable: status is %', v_pay.status
      using errcode = '22023';
  end if;

  update public.payments
     set status        = 'paid',
         provider_ref  = coalesce(p_provider_ref, provider_ref),
         paid_at       = timezone('utc', now()),
         verified_at   = timezone('utc', now()),
         failed_reason = null,
         updated_at    = timezone('utc', now())
   where id = p_payment_id;

  v_amount_naira := public.format_naira_minor(v_pay.amount_minor);
  v_booking_purpose := v_pay.purpose in (
    'booking', 'inspection_fee', 'job_balance', 'milestone',
    'inspection_balance', 'service_payment', 'change_order');

  -- Bookkeeping first: the money is real whatever happens to the stage.
  if v_pay.purpose in ('booking', 'inspection_fee', 'job_balance', 'milestone', 'plan',
                       'buyer_starter', 'vendor_pro', 'credit_topup',
                       'inspection_balance', 'service_payment',
                       'booking_fee', 'change_order', 'staged_fee') then
    v_plan_result := public.service_confirm_plan_payment(p_payment_id);
  elsif v_pay.purpose = 'club_order' then
    v_plan_result := public.club_confirm_payment(p_payment_id);
  else
    perform public.write_payment_ledger_group(p_payment_id);
    if v_pay.buyer_user_id is not null then
      perform public.notify(
        p_user_id    := v_pay.buyer_user_id::text,
        p_mode       := 'buyer',
        p_event_key  := 'payment.confirmed',
        p_params     := jsonb_build_object('amount', v_amount_naira),
        p_deep_link  := '/app/requests/',
        p_dedupe_key := 'payment.confirmed:' || p_payment_id::text
      );
    end if;
  end if;

  -- State effects of a booking payment.
  if v_booking_purpose and (v_pay.booking_id is not null or v_pay.inspection_booking_id is not null) then
    begin
      perform public.booking_apply_payment(p_payment_id);
    exception when others then
      begin
        perform public.notify_admins(
          'system', 'A payment arrived but the booking did not move',
          'A booking payment was recorded, but the booking could not move to its next step. Review it by hand.',
          'payment', p_payment_id::text, '/admin/payments/',
          'payment_apply_failed:' || p_payment_id::text, 'all', null, 'admin_operations');
      exception when others then
        perform public.ops_alert('service_confirm_payment_verified', sqlstate);
      end;
    end;
  end if;

  select invoice_number, receipt_number into v_invoice_no, v_receipt_no
    from public.payments where id = p_payment_id;
  select id into v_payout_id from public.payouts where payment_id = p_payment_id limit 1;

  return jsonb_build_object(
    'ok',                    true,
    'idempotent',            false,
    'payment_id',            p_payment_id,
    'status',                'paid',
    'booking_id',            v_pay.booking_id,
    'inspection_booking_id', v_pay.inspection_booking_id,
    'invoice_number',        v_invoice_no,
    'receipt_number',        v_receipt_no,
    'payout_id',             v_payout_id,
    'split',                 v_pay.split,
    'purpose',               v_pay.purpose
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.write_booking_refund_ledger_group(p_refund_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ref      public.refunds;
  v_pay      public.payments;
  v_group    uuid := gen_random_uuid();
  v_booking  uuid;
  v_vendor   integer;
  v_vat      integer;
  v_comm     integer;
  v_proc     integer;
  v_base     integer;
  v_base_r   integer;
  v_from_proc integer;
  v_vendor_r integer;
  v_vat_r    integer;
  v_comm_r   integer;
  v_cn       text;
begin
  select * into v_ref from public.refunds where id = p_refund_id;
  select * into v_pay from public.payments where id = v_ref.payment_id;

  if exists (select 1 from public.ledger_entries where refund_id = p_refund_id) then
    return jsonb_build_object('idempotent', true);
  end if;

  v_booking := coalesce(v_pay.booking_id,
    (select ib.booking_id from public.inspection_bookings ib where ib.id = v_pay.inspection_booking_id));

  select
    coalesce(sum(credit_minor) filter (where account in ('vendor_payable', 'club_deposits')), 0),
    coalesce(sum(credit_minor) filter (where account = 'vat_payable'), 0),
    coalesce(sum(credit_minor) filter (where account = 'platform_commission'), 0),
    coalesce(sum(credit_minor) filter (where account = 'processor_fees'), 0)
  into v_vendor, v_vat, v_comm, v_proc
  from public.ledger_entries
  where payment_id = v_pay.id and refund_id is null and entry_group_id is not null;

  v_base := v_vendor + v_vat + v_comm;
  if v_base <= 0 then
    raise exception 'no_ledger_to_reverse' using errcode = '23000';
  end if;

  -- The refund comes first out of the vendor, VAT and commission lines in
  -- proportion; only if it is bigger than those does it reach the processor fee.
  v_base_r    := least(v_ref.amount_minor, v_base);
  v_from_proc := v_ref.amount_minor - v_base_r;
  v_vat_r     := floor(v_vat::numeric  * v_base_r / v_base + 0.5)::integer;
  v_comm_r    := floor(v_comm::numeric * v_base_r / v_base + 0.5)::integer;
  v_vendor_r  := v_base_r - v_vat_r - v_comm_r;      -- remainder to the vendor line
  if v_vendor_r < 0 then
    v_comm_r := v_comm_r + v_vendor_r;
    v_vendor_r := 0;
  end if;

  insert into public.ledger_entries (
    entry_group_id, payment_id, refund_id, booking_id, account,
    direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
  ) values (
    v_group, v_pay.id, p_refund_id, v_booking, 'booking_funds',
    'credit', v_ref.amount_minor, 0, v_ref.amount_minor, 'NGN', 'refund_out', 'Refund paid out'
  );
  if v_vendor_r > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, refund_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, v_pay.id, p_refund_id, v_booking, case when v_pay.purpose = 'club_order' then 'club_deposits' else 'vendor_payable' end,
      'debit', v_vendor_r, v_vendor_r, 0, 'NGN', 'refund_vendor', case when v_pay.purpose = 'club_order' then 'Refund: goods owed reversed' else 'Refund: vendor share reversed' end);
  end if;
  if v_vat_r > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, refund_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, v_pay.id, p_refund_id, v_booking, 'vat_payable',
      'debit', v_vat_r, v_vat_r, 0, 'NGN', 'refund_vat', 'Refund: VAT reversed');
  end if;
  if v_comm_r > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, refund_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, v_pay.id, p_refund_id, v_booking, 'platform_commission',
      'debit', v_comm_r, v_comm_r, 0, 'NGN', 'refund_commission', 'Refund: commission reversed');
  end if;
  if v_from_proc > 0 then
    insert into public.ledger_entries (
      entry_group_id, payment_id, refund_id, booking_id, account,
      direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo
    ) values (
      v_group, v_pay.id, p_refund_id, v_booking, 'processor_fees',
      'debit', v_from_proc, v_from_proc, 0, 'NGN', 'refund_proc_fee', 'Refund: processing fee returned');
  end if;

  perform public.assert_ledger_group_balanced(v_group);

  v_cn := public.get_next_credit_note_number();
  update public.refunds
     set credit_note_number = v_cn,
         vat_refund_minor   = v_vat_r,
         net_refund_minor   = amount_minor - v_vat_r,
         vendor_recovery_minor = null
   where id = p_refund_id;

  return jsonb_build_object('entry_group_id', v_group, 'credit_note_number', v_cn,
    'vendor_reversed_minor', v_vendor_r, 'vat_reversed_minor', v_vat_r,
    'commission_reversed_minor', v_comm_r, 'processor_fee_returned_minor', v_from_proc,
    'idempotent', false);
end;
$function$;

create or replace function public.payments_record_purchase_fee()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reported integer := case when new.provider_app_fee_minor is null and new.provider_merchant_fee_minor is null then null
                             else coalesce(new.provider_app_fee_minor, 0) + coalesce(new.provider_merchant_fee_minor, 0) end;
begin
  if new.status = 'paid' and new.purpose in ('buyer_starter', 'vendor_pro', 'credit_topup', 'plan', 'club_order') then
    if exists (select 1 from public.processor_fees where payment_id = new.id and kind = 'collection') then
      if v_reported is not null then
        update public.processor_fees set amount_minor = v_reported, source = 'flutterwave_response'
         where payment_id = new.id and kind = 'collection' and source = 'estimate';
      end if;
    else
      insert into public.processor_fees (payment_id, kind, provider, amount_minor, currency, bearer, source)
      values (new.id, 'collection', 'flutterwave', coalesce(v_reported, 0), 'NGN', 'platform',
              case when v_reported is null then 'estimate' else 'flutterwave_response' end);
    end if;
  end if;
  return new;
end;
$$;

notify pgrst, 'reload schema';
