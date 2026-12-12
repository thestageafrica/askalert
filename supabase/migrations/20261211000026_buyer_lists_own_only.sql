-- =============================================================================
-- Buyer mode lists only what the buyer owns, and every invoice says which request it is for.
--  * The buyer "Invoices & receipts" and "Claims" lists used to read the tables directly. Their read
--    policy also lets the vendor on a payment (or claim) read it, so a vendor opening buyer mode saw
--    other buyers' payments. Both lists now come from functions that filter on the signed-in buyer.
--  * Each payment carries its request (id, unique number, service), its booking, and a lock: a
--    refunded or partly refunded payment, or an unpaid invoice on a cancelled booking, cannot be paid.
--  * Starting a payment on a closed booking is refused on the server.
-- Down: supabase/rollbacks/20261211000026_buyer_lists_own_only.down.sql
-- =============================================================================

create or replace function public.payment_request_context(p_payment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  p     public.payments;
  r     public.requests;
  v_req uuid;
  v_bk  uuid;
  v_svc text;
begin
  select * into p from public.payments where id = p_payment_id;
  if p.id is null then
    return '{}'::jsonb;
  end if;
  if p.booking_id is not null then
    select b.id, m.request_id into v_bk, v_req
      from public.bookings b join public.missions m on m.id = b.mission_id
     where b.id = p.booking_id;
  elsif p.inspection_booking_id is not null then
    select b.id, m.request_id into v_bk, v_req
      from public.bookings b join public.missions m on m.id = b.mission_id
     where b.inspection_booking_id = p.inspection_booking_id
     order by b.created_at desc limit 1;
    if v_req is null then
      select ib.request_id into v_req from public.inspection_bookings ib where ib.id = p.inspection_booking_id;
    end if;
  end if;
  if v_req is null then
    return '{}'::jsonb;
  end if;
  select * into r from public.requests where id = v_req;
  select initcap(replace(ri.service_slug, '-', ' ')) into v_svc
    from public.request_items ri where ri.request_id = v_req order by ri.sort_order limit 1;
  return jsonb_build_object(
    'request_id',    v_req,
    'booking_id',    v_bk,
    'request_ref',   public.request_reference(r.id, r.request_ref),
    'service_label', coalesce(v_svc, initcap(replace(r.category_slug, '-', ' '))));
end;
$$;
revoke all on function public.payment_request_context(uuid) from public, anon, authenticated;
grant execute on function public.payment_request_context(uuid) to service_role;

-- Why a payment cannot be paid any more, or null when it can.
create or replace function public.payment_lock_reason(p_payment_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  p     public.payments;
  v_bk  uuid := null;
  v_stg text;
begin
  select * into p from public.payments where id = p_payment_id;
  if p.id is null then
    return null;
  end if;
  if p.status = 'refunded' then return 'refunded'; end if;
  if p.status = 'partially_refunded' then return 'partly_refunded'; end if;
  if p.status in ('paid', 'cancelled', 'expired') then return null; end if;
  select (public.payment_request_context(p_payment_id)->>'booking_id')::uuid into v_bk;
  if v_bk is not null then
    select b.current_stage into v_stg from public.bookings b where b.id = v_bk;
    if v_stg in ('cancelled', 'expired') then
      return 'booking_closed';
    end if;
  end if;
  return null;
end;
$$;
revoke all on function public.payment_lock_reason(uuid) from public, anon, authenticated;
grant execute on function public.payment_lock_reason(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Lists for the signed-in buyer only.
-- ---------------------------------------------------------------------------
create or replace function public.buyer_list_payments()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'purpose', p.purpose,
        'amount_minor', p.amount_minor,
        'currency', p.currency,
        'status', p.status,
        'pay_number', p.pay_number,
        'invoice_number', p.invoice_number,
        'receipt_number', p.receipt_number,
        'description', p.description,
        'paid_at', p.paid_at,
        'created_at', p.created_at,
        'lock_reason', public.payment_lock_reason(p.id))
      || public.payment_request_context(p.id)
      order by p.created_at desc)
    from public.payments p
   where p.buyer_user_id = v_uid), '[]'::jsonb);
end;
$$;
revoke all on function public.buyer_list_payments() from public, anon;
grant execute on function public.buyer_list_payments() to authenticated;

create or replace function public.buyer_list_claims()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', c.id, 'request_id', c.request_id, 'booking_id', c.booking_id, 'kind', c.kind,
        'status', c.status, 'summary', c.summary, 'resolution_note', c.resolution_note,
        'created_at', c.created_at) order by c.created_at desc)
    from public.claims c
   where c.buyer_user_id = v_uid), '[]'::jsonb);
end;
$$;
revoke all on function public.buyer_list_claims() from public, anon;
grant execute on function public.buyer_list_claims() to authenticated;

-- ---------------------------------------------------------------------------
-- The invoice names its request and says when it is locked.
-- ---------------------------------------------------------------------------
alter function public.get_payment_invoice(uuid) rename to get_payment_invoice_ctx;
revoke all on function public.get_payment_invoice_ctx(uuid) from public, anon, authenticated;
grant execute on function public.get_payment_invoice_ctx(uuid) to service_role;

create or replace function public.get_payment_invoice(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv jsonb := public.get_payment_invoice_ctx(p_payment_id);
begin
  return v_inv
    || public.payment_request_context(p_payment_id)
    || jsonb_build_object('lock_reason', public.payment_lock_reason(p_payment_id));
end;
$$;
revoke all on function public.get_payment_invoice(uuid) from public, anon;
grant execute on function public.get_payment_invoice(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Nobody starts a payment on a closed booking.
-- ---------------------------------------------------------------------------
alter function public.prepare_payment_attempt(uuid) rename to prepare_payment_attempt_ctx;
revoke all on function public.prepare_payment_attempt_ctx(uuid) from public, anon, authenticated;
grant execute on function public.prepare_payment_attempt_ctx(uuid) to service_role;

create or replace function public.prepare_payment_attempt(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_why text := public.payment_lock_reason(p_payment_id);
begin
  if v_why is not null then
    raise exception 'invoice_not_payable: %', v_why using errcode = '22023';
  end if;
  return public.prepare_payment_attempt_ctx(p_payment_id);
end;
$$;
revoke all on function public.prepare_payment_attempt(uuid) from public, anon;
grant execute on function public.prepare_payment_attempt(uuid) to authenticated;
