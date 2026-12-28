-- Phase 15, prompt 155: the batch money view, supplier payments, the reserve warning and the evidence pack.
-- Down: supabase/rollbacks/20261211000364_club_money.down.sql

alter table public.club_settings add column if not exists refund_reserve_pct integer not null default 10 check (refund_reserve_pct between 0 and 100);

create or replace function public.admin_club_batch_money(p_batch uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_in bigint; v_out bigint; v_spent bigint; v_adj bigint; v_due bigint; v_payments bigint; v_pct integer;
begin
  perform public.club_staff(array['admin_super', 'admin_finance']);
  perform public.staff_read_record('club_batch_money', p_batch);
  select coalesce(sum(amount_minor) filter (where kind = 'payment_in'), 0), coalesce(-sum(amount_minor) filter (where kind = 'refund_out'), 0),
         coalesce(-sum(amount_minor) filter (where kind in ('supplier_payment', 'cost')), 0), coalesce(sum(amount_minor) filter (where kind = 'adjustment'), 0)
    into v_in, v_out, v_spent, v_adj from public.club_ledger where batch_id = p_batch;
  select coalesce(sum(r.amount_minor), 0) into v_due from public.refunds r join public.club_orders o on o.payment_id = r.payment_id
   where o.batch_id = p_batch and r.status = 'processing';
  select coalesce(sum(p.amount_minor), 0) into v_payments from public.payments p join public.club_orders o on o.payment_id = p.id
   where o.batch_id = p_batch and p.paid_at is not null;
  select refund_reserve_pct into v_pct from public.club_settings where side = 'import';
  return jsonb_build_object('money_in', v_in, 'refunded', v_out, 'spent', v_spent, 'adjustments', v_adj, 'refunds_due', v_due,
    'balance', v_in - v_out - v_spent + v_adj, 'reserve_pct', v_pct,
    'reserve_breached', (v_in - v_out - v_spent + v_adj) < v_due + (v_in - v_out) * v_pct / 100,
    'reconciled', v_payments = v_in,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'amount_minor', amount_minor, 'note', note, 'at', created_at) order by id)
                        from public.club_ledger where batch_id = p_batch), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_club_batch_money(uuid) from public, anon;
grant execute on function public.admin_club_batch_money(uuid) to authenticated, service_role;

-- Money paid out for a batch is recorded here; nothing is sent by this.
create or replace function public.admin_add_club_cost(p_batch uuid, p_kind text, p_amount_minor integer, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_state text;
begin
  perform public.club_staff(array['admin_super', 'admin_finance']);
  select state into v_state from public.club_batches where id = p_batch for update;
  if v_state is null or p_kind not in ('supplier_payment', 'cost', 'adjustment') or coalesce(p_amount_minor, 0) = 0
     or (p_kind <> 'adjustment' and p_amount_minor < 0) or length(btrim(coalesce(p_note, ''))) < 5 then
    raise exception 'entry_invalid' using errcode = '22023';
  end if;
  if p_kind <> 'adjustment' and v_state not in ('LOCKED', 'ORDERED', 'IN_TRANSIT', 'ARRIVED_HUB', 'READY', 'COMPLETED') then
    raise exception 'batch_not_locked' using errcode = '22023';
  end if;
  insert into public.club_ledger (batch_id, kind, amount_minor, note, actor)
  values (p_batch, p_kind, case when p_kind = 'adjustment' then p_amount_minor else -p_amount_minor end, left(btrim(p_note), 500), auth.uid());
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_cost_recorded', 'club_ledger', p_batch, jsonb_build_object('kind', p_kind, 'amount_minor', p_amount_minor));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_add_club_cost(uuid, text, integer, text) from public, anon;
grant execute on function public.admin_add_club_cost(uuid, text, integer, text) to authenticated, service_role;

-- What is needed to answer a chargeback: terms, invoice, payment, refunds and shipment events. Reading it is recorded.
create or replace function public.admin_club_order_evidence(p_order uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.club_orders; pay public.payments;
begin
  perform public.club_staff(array['admin_super', 'admin_finance']);
  select * into o from public.club_orders where id = p_order;
  if o.id is null then
    raise exception 'order_not_found' using errcode = '22023';
  end if;
  select * into pay from public.payments where id = o.payment_id;
  perform public.staff_read_record('club_order', o.id);
  return jsonb_build_object(
    'order', jsonb_build_object('id', o.id, 'units', o.units, 'total_minor', o.total_minor, 'status', o.status, 'terms_version', o.terms_version, 'ordered_at', o.created_at, 'paid_at', o.paid_at),
    'invoice', pay.breakdown_snapshot,
    'payment', jsonb_build_object('id', pay.id, 'status', pay.status, 'invoice_number', pay.invoice_number, 'receipt_number', pay.receipt_number, 'amount_minor', pay.amount_minor, 'paid_at', pay.paid_at),
    'refunds', coalesce((select jsonb_agg(jsonb_build_object('amount_minor', amount_minor, 'status', status, 'reason', reason, 'at', created_at)) from public.refunds where payment_id = pay.id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('from', from_state, 'to', to_state, 'note', note, 'at', created_at) order by id) from public.club_batch_events where batch_id = o.batch_id), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_club_order_evidence(uuid) from public, anon;
grant execute on function public.admin_club_order_evidence(uuid) to authenticated, service_role;

create or replace function public.admin_list_club_orders(p_batch uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.club_staff(array['admin_super', 'admin_finance', 'admin_operations']);
  perform public.staff_read_record('club_batch_orders', p_batch);
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'units', o.units, 'status', o.status, 'payment_id', o.payment_id,
      'total_minor', case when public.has_admin_role(array['admin_super', 'admin_finance']) then o.total_minor end, 'paid_at', o.paid_at) order by o.created_at)
    from public.club_orders o where o.batch_id = p_batch), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_club_orders(uuid) from public, anon;
grant execute on function public.admin_list_club_orders(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
