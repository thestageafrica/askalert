-- Paying in two parts: one choice by the buyer, just before the invoice, replaces the payout plans of 444.
-- The switch is still staged_payout (off). The old plan tables, columns and any old rows stay and stay readable; nothing makes new ones.
-- The buyer picks the share released when the job starts (0 to 100). Zero is an ordinary payment.

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('498', p_sig, p_pairs);
$$;

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  ('two_part_fee_pct', 1, 0, 20, 'staged', 'percent', 'Two-part payment fee, as a percent of the part released after the job'),
  ('two_part_max_start', 100, 0, 100, 'staged', 'percent', 'Largest share a buyer can release when the job starts')
on conflict (key) do nothing;

-- The fee itself goes in staged_payment_fee_minor, which exists. Its VAT is kept apart from the VAT on the commission.
alter table public.payments add column staged_fee_vat_minor integer not null default 0 check (staged_fee_vat_minor >= 0);

-- ---------------------------------------------------------------- the old plans stop

drop trigger quotes_payout_plan on public.quotes;
revoke execute on function public.vendor_choose_payout_plan(uuid), public.admin_save_staged_plan(uuid, text, jsonb, boolean, boolean, text),
  public.admin_set_staged_categories(text[], text) from authenticated;

-- A booking starts without a split, and a new job price clears one that was chosen: the buyer chooses again for the new amounts.
create or replace function public.bookings_payout_plan() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.job_price_minor is distinct from old.job_price_minor then
    new.payout_plan := null;
    new.payout_plan_confirmed := null;
  end if;
  return new;
end;
$$;

create or replace function public.vendor_payout_plan_preview(p_category text, p_price_minor integer, p_booking_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.vendor_profiles where user_id = auth.uid()) then raise exception 'not_authorised' using errcode = '42501'; end if;
  return jsonb_build_object('plan', null);
end;
$$;

-- ---------------------------------------------------------------- the choice

-- Every figure of a split. Part 1 rounds down to a whole kobo and part 2 is the rest. The fee is on part 2 only.
create function public.two_part_plan(p_job_minor integer, p_start_pct integer, p_rates public.rate_settings) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_start integer; v_later integer; v_fee integer; v_vat integer;
begin
  if p_start_pct is null or p_start_pct not between 0 and least(100, public.usage_setting('two_part_max_start', 100)) then
    raise exception 'split_invalid' using errcode = '22023';
  end if;
  if p_start_pct = 0 then return null; end if;
  v_start := (p_job_minor::bigint * p_start_pct / 100)::integer;
  v_later := p_job_minor - v_start;
  v_fee := floor(v_later::numeric * public.usage_setting('two_part_fee_pct', 1) / 100 + 0.5)::integer;
  v_vat := case when p_rates.vat_enabled then floor(v_fee * p_rates.vat_pct / 100 + 0.5)::integer else 0 end;
  return jsonb_build_object('split', true, 'start_pct', p_start_pct, 'job_minor', p_job_minor, 'start_minor', v_start, 'later_minor', v_later,
    'fee_minor', v_fee, 'fee_vat_minor', v_vat,
    'stages', jsonb_build_array(jsonb_build_object('name', 'When the job starts', 'pct', p_start_pct, 'trigger', 'start'))
      || case when p_start_pct < 100 then jsonb_build_array(jsonb_build_object('name', 'When the job is done', 'pct', 100 - p_start_pct, 'trigger', 'done')) else '[]'::jsonb end);
end;
$$;
revoke all on function public.two_part_plan(integer, integer, public.rate_settings) from public, anon, authenticated;

drop function public.buyer_payment_check(uuid, uuid);
create function public.buyer_payment_check(p_quote_id uuid default null, p_booking_id uuid default null, p_start_pct integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); q public.quotes; b public.bookings; v_price integer; v_purpose text; v_quote jsonb;
  r public.rate_settings; v_split jsonb; v_total integer; v_snap jsonb; v_two boolean; v_plan jsonb; v_fee integer := 0;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_booking_id is not null then
    select * into b from public.bookings where id = p_booking_id and buyer_user_id = v_uid;
    if b.id is null then raise exception 'not_authorised' using errcode = '42501'; end if;
    v_purpose := case when b.current_stage = 'inspection_fee' then 'inspection_fee' when coalesce(b.credited_fee_minor, 0) > 0 then 'inspection_balance' else 'service_payment' end;
    v_quote := public.booking_payment_quote(b, v_purpose);
    if not coalesce((v_quote->>'ok')::boolean, false) then raise exception 'payment_not_allowed_now' using errcode = '22023'; end if;
    v_price := (v_quote->>'amount_minor')::integer;
  else
    select x.* into q from public.quotes x join public.requests rq on rq.id = x.request_id where x.id = p_quote_id and rq.buyer_user_id = v_uid;
    if q.id is null then raise exception 'not_authorised' using errcode = '42501'; end if;
    v_price := q.amount_minor;
    v_purpose := case when q.kind = 'inspection_offer' then 'inspection_fee' else 'service_payment' end;
  end if;
  select * into r from public.get_active_rate_settings();
  v_two := public.feature_on('staged_payout') and v_purpose <> 'inspection_fee' and public.usage_setting('two_part_max_start', 100) > 0;
  if v_two and coalesce(p_start_pct, 0) > 0 then
    v_plan := public.two_part_plan(v_price, p_start_pct, r);
    v_fee := (v_plan->>'fee_minor')::integer + (v_plan->>'fee_vat_minor')::integer;
  end if;
  v_split := public.split_payment(v_price, v_purpose, public.booking_split_settings(row_to_json(r)::jsonb, b.id), 0, case when v_purpose = 'inspection_balance' then b.job_price_minor end);
  v_total := v_price + case when coalesce((v_split->>'vat_on_top')::boolean, false) then (v_split->>'vat_minor')::integer else 0 end;
  v_snap := public.processing_line(public.processing_snapshot_for(r, v_purpose), v_total + v_fee, 'local');
  return jsonb_build_object('price_minor', v_price, 'vat_minor', v_total - v_price, 'processing_fee_minor', v_snap->'fee_minor', 'total_minor', v_snap->'total_minor',
    'plan', null,
    'split', case when v_two then jsonb_build_object('max_pct', public.usage_setting('two_part_max_start', 100), 'start_pct', coalesce((v_plan->>'start_pct')::integer, 0),
      'fee_minor', coalesce((v_plan->>'fee_minor')::integer, 0), 'fee_vat_minor', coalesce((v_plan->>'fee_vat_minor')::integer, 0)) end);
end;
$$;
revoke all on function public.buyer_payment_check(uuid, uuid, integer) from public, anon;
grant execute on function public.buyer_payment_check(uuid, uuid, integer) to authenticated;

-- What the buyer chose goes on the booking. Zero, or the switch being off, clears an earlier choice. After the payment it cannot change.
create function public.buyer_choose_split(p_booking_id uuid, p_start_pct integer default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.bookings; v_purpose text; v_quote jsonb; v_plan jsonb; r public.rate_settings;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if b.id is null or b.buyer_user_id is distinct from auth.uid() then raise exception 'not_authorised' using errcode = '42501'; end if;
  if coalesce(p_start_pct, 0) <> 0 and not public.feature_on('staged_payout') then raise exception 'split_off' using errcode = '22023'; end if;
  if coalesce(p_start_pct, 0) = 0 and b.payout_plan is null then return jsonb_build_object('ok', true, 'split', false); end if;
  v_purpose := case when coalesce(b.credited_fee_minor, 0) > 0 then 'inspection_balance' else 'service_payment' end;
  v_quote := public.booking_payment_quote(b, v_purpose);
  if not coalesce((v_quote->>'ok')::boolean, false) then raise exception 'payment_not_allowed_now' using errcode = '22023'; end if;
  select * into r from public.get_active_rate_settings();
  v_plan := public.two_part_plan((v_quote->>'amount_minor')::integer, coalesce(p_start_pct, 0), r);
  update public.bookings set payout_plan = v_plan, payout_plan_confirmed = case when v_plan is not null then public.payout_plan_key(v_plan) end where id = b.id;
  return jsonb_build_object('ok', true, 'split', v_plan is not null);
end;
$$;
revoke all on function public.buyer_choose_split(uuid, integer) from public, anon;
grant execute on function public.buyer_choose_split(uuid, integer) to authenticated;

drop function public.buyer_checkout_quote(uuid, text, text);
create function public.buyer_checkout_quote(p_quote_id uuid, p_idempotency_key text default null, p_plan_key text default null, p_start_pct integer default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_accept jsonb;
  v_booking_id uuid;
  v_inspection_id uuid;
  v_pay jsonb;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  v_accept := public.buyer_accept_quote(p_quote_id);
  v_booking_id := (v_accept->>'booking_id')::uuid;
  v_inspection_id := (v_accept->>'inspection_booking_id')::uuid;

  if v_inspection_id is not null then
    v_pay := public.buyer_initiate_inspection_payment(v_inspection_id, p_idempotency_key);
    return v_accept || jsonb_build_object('payment', v_pay);
  end if;

  if v_booking_id is not null then
    -- The choice is made fresh at every checkout; an earlier one is not remembered. (p_plan_key is what older copies of the app send.)
    perform public.buyer_choose_split(v_booking_id, p_start_pct);
    v_pay := public.buyer_initiate_booking_payment(v_booking_id, p_idempotency_key);
    return v_accept || jsonb_build_object('payment', v_pay);
  end if;

  return v_accept || jsonb_build_object('payment', null);
end;
$$;
revoke all on function public.buyer_checkout_quote(uuid, text, text, integer) from public, anon;
grant execute on function public.buyer_checkout_quote(uuid, text, text, integer) to authenticated;

-- ---------------------------------------------------------------- the invoice and the books

select pg_temp.patch('public.create_booking_payment(uuid,text,text)', array[
  $a$  v_plan     jsonb;
begin$a$, $a$  v_plan     jsonb;
  v_two_fee  integer := 0;
  v_two_vat  integer := 0;
begin$a$,
  $a$    v_plan := v_b.payout_plan;
  end if;$a$, $a$    v_plan := v_b.payout_plan;
    if (v_plan->>'split')::boolean then
      if (v_plan->>'job_minor')::integer is distinct from v_amount then raise exception 'plan_changed' using errcode = '22023'; end if;
      v_two_fee := (v_plan->>'fee_minor')::integer;
      v_two_vat := (v_plan->>'fee_vat_minor')::integer;
    end if;
  end if;$a$,
  $a$       and (v_plan is null or v_plan = nullif(v_existing.breakdown_snapshot->'payout_plan', 'null'::jsonb)) then$a$,
  $a$       and (p_purpose not in ('service_payment', 'inspection_balance') or v_plan is not distinct from nullif(v_existing.breakdown_snapshot->'payout_plan', 'null'::jsonb)) then$a$,
  $a$  v_gross := v_amount + case when v_on_top then v_vat else 0 end;$a$,
  $a$  v_gross := v_amount + case when v_on_top then v_vat else 0 end + v_two_fee + v_two_vat;$a$,
  $a$    'staged_fee_minor', 0,$a$, $a$    'staged_fee_minor', v_two_fee,
    'staged_fee_vat_minor', v_two_vat,$a$,
  $a$  update public.payments set base_minor = v_amount where id = v_id;$a$,
  $a$  update public.payments set base_minor = v_amount, staged_payment_fee_minor = v_two_fee, staged_fee_vat_minor = v_two_vat where id = v_id;$a$]);

select pg_temp.patch('public.write_payment_ledger_group(uuid,integer,integer)', array[
  $a$  perform public.assert_ledger_group_balanced(v_group_id);$a$,
  $a$  -- The two-part payment fee is AskAlert's, and its VAT is owed on it. Neither touches the vendor's share.
  if v_pay.purpose <> 'staged_fee' then
    insert into public.ledger_entries (entry_group_id, payment_id, booking_id, account, direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo)
    select v_group_id, p_payment_id, v_booking_id, x.account, 'credit', x.amount, 0, x.amount, 'NGN', x.code, x.memo
      from (values ('staged_fee_revenue', coalesce(v_pay.staged_payment_fee_minor, 0), 'staged_fee_rev', 'Two-part payment fee'),
                   ('vat_payable', v_pay.staged_fee_vat_minor, 'vat_staged_fee', 'VAT on two-part payment fee')) x(account, amount, code, memo)
     where x.amount > 0;
  end if;

  perform public.assert_ledger_group_balanced(v_group_id);$a$]);

-- A refund reaches the fee only when it is bigger than what is left of the price: the same order as for the processor fee.
select pg_temp.patch('public.write_booking_refund_ledger_group(uuid)', array[
  $a$  v_cn       text;$a$, $a$  v_cn       text;
  v_two      integer;
  v_two_vat  integer;
  v_two_r    integer := 0;
  v_two_vat_r integer := 0;
  v_before   integer := 0;$a$,
  $a$    coalesce(sum(credit_minor) filter (where account = 'vat_payable'), 0),$a$,
  $a$    coalesce(sum(credit_minor) filter (where account = 'vat_payable' and memo_code is distinct from 'vat_staged_fee'), 0),$a$,
  $a$    coalesce(sum(credit_minor) filter (where account = 'processor_fees'), 0)
  into v_vendor, v_vat, v_comm, v_proc$a$, $a$    coalesce(sum(credit_minor) filter (where account = 'processor_fees'), 0),
    coalesce(sum(credit_minor) filter (where account = 'staged_fee_revenue'), 0),
    coalesce(sum(credit_minor) filter (where memo_code = 'vat_staged_fee'), 0)
  into v_vendor, v_vat, v_comm, v_proc, v_two, v_two_vat$a$,
  $a$  v_base_r    := least(v_ref.amount_minor, v_base);
  v_from_proc := v_ref.amount_minor - v_base_r;$a$, $a$  if v_two > 0 then
    select coalesce(sum(debit_minor), 0)::integer into v_before from public.ledger_entries
     where payment_id = v_pay.id and refund_id is not null and memo_code in ('refund_vendor', 'refund_vat', 'refund_commission');
  end if;
  v_base_r    := least(v_ref.amount_minor, greatest(v_base - v_before, 0));
  v_from_proc := v_ref.amount_minor - v_base_r;
  if v_two > 0 and v_from_proc > 0 then
    v_two_vat_r := least(v_two_vat, floor(v_from_proc::numeric * v_two_vat / (v_two + v_two_vat) + 0.5)::integer);
    v_two_r := least(v_two, v_from_proc - v_two_vat_r);
    v_from_proc := v_from_proc - v_two_r - v_two_vat_r;
    insert into public.ledger_entries (entry_group_id, payment_id, refund_id, booking_id, account, direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo)
    select v_group, v_pay.id, p_refund_id, v_booking, x.account, 'debit', x.amount, x.amount, 0, 'NGN', x.code, x.memo
      from (values ('staged_fee_revenue', v_two_r, 'refund_staged_fee', 'Refund: two-part payment fee returned'),
                   ('vat_payable', v_two_vat_r, 'refund_vat_staged', 'Refund: VAT on two-part payment fee reversed')) x(account, amount, code, memo)
     where x.amount > 0;
  end if;$a$,
  $a$         vat_refund_minor   = v_vat_r,
         net_refund_minor   = amount_minor - v_vat_r,$a$, $a$         vat_refund_minor   = v_vat_r + v_two_vat_r,
         net_refund_minor   = amount_minor - v_vat_r - v_two_vat_r,$a$]);

select pg_temp.patch('public.staged_refund_cap(uuid)', array[
  $a$where payment_id = p_payment_id and stage_count > 1;$a$, $a$where payment_id = p_payment_id and stage_trigger is not null;$a$,
  $a$coalesce(sum(credit_minor) filter (where account = 'vat_payable'), 0)$a$,
  $a$coalesce(sum(credit_minor) filter (where account = 'vat_payable' and memo_code is distinct from 'vat_staged_fee'), 0)$a$]);

select pg_temp.patch('public.admin_vat_report(text,timestamptz,timestamptz)', array[
  $a$sum(coalesce(vat_minor, 0)) filter (where status = 'paid')$a$, $a$sum(coalesce(vat_minor, 0) + staged_fee_vat_minor) filter (where status = 'paid')$a$,
  $a$        'staged_fee', (
          select coalesce(sum(coalesce(py.vat_minor, 0)), 0)
          from public.payments py
          where py.paid_at between v_from and v_to
            and py.status = 'paid'
            and py.purpose = 'staged_fee'$a$, $a$        'staged_fee', (
          select coalesce(sum(case when py.purpose = 'staged_fee' then coalesce(py.vat_minor, 0) else 0 end + py.staged_fee_vat_minor), 0)
          from public.payments py
          where py.paid_at between v_from and v_to
            and py.status = 'paid'$a$,
  $a$            coalesce(py.vat_minor, 0) as vat_minor,$a$, $a$            coalesce(py.vat_minor, 0) + py.staged_fee_vat_minor as vat_minor,$a$,
  $a$            and coalesce(py.vat_minor, 0) > 0$a$, $a$            and coalesce(py.vat_minor, 0) + py.staged_fee_vat_minor > 0$a$]);

-- The booking and the vendor's notice speak of the price, not of the buyer's fee for paying in two parts.
select pg_temp.patch('public.booking_apply_payment(uuid)', array[
  $a$        v_b.id, v_b.state_version, v_purpose, v_pay.amount_minor,$a$,
  $a$        v_b.id, v_b.state_version, v_purpose, v_pay.amount_minor - coalesce(v_pay.staged_payment_fee_minor, 0) - v_pay.staged_fee_vat_minor,$a$,
  $a$jsonb_build_object('amount', public.format_naira_minor(v_pay.amount_minor)),
        p_deep_link  := '/vendor/bookings/',$a$,
  $a$jsonb_build_object('amount', public.format_naira_minor(v_pay.amount_minor - coalesce(v_pay.staged_payment_fee_minor, 0) - v_pay.staged_fee_vat_minor)),
        p_deep_link  := '/vendor/bookings/',$a$]);

-- ---------------------------------------------------------------- the parts, the notice and the chat line

insert into public.notification_templates (event_key, mode, title_tmpl, body_tmpl, deep_link, channels)
values ('booking.two_parts', 'vendor', 'This job is paid in two parts', '{{split}}', '/vendor/bookings/', '["in_app","push"]'::jsonb)
on conflict do nothing;
insert into public.push_event_allowlist (event_type, mode, key, throttle_minutes) values ('booking.two_parts', 'vendor', 'vendor_two_parts', 0) on conflict do nothing;

-- Tells the vendor, and writes one line in the booking chat. The line is in the app only: it is not sent through the relay.
create function public.announce_split(p_booking_id uuid, p_start_pct integer) returns void
language plpgsql security definer set search_path = public as $$
declare v_request uuid; v_vendor uuid; v_user uuid; v_conv uuid; v_text text;
begin
  -- Same words as TWO_PART_COPY.chat in packages/core/src/staged-copy.ts.
  v_text := case when p_start_pct = 100 then 'Buyer chose to release 100% when the job starts'
                 else format('Buyer chose to release %s%% when the job starts and %s%% when the job is done', p_start_pct, 100 - p_start_pct) end;
  select m.request_id, b.vendor_profile_id, vp.user_id into v_request, v_vendor, v_user
    from public.bookings b join public.missions m on m.id = b.mission_id left join public.vendor_profiles vp on vp.id = b.vendor_profile_id where b.id = p_booking_id;
  if v_user is not null then
    perform public.notify(v_user::text, 'vendor', 'booking.two_parts', jsonb_build_object('split', v_text), null, 'two_parts:' || p_booking_id::text, p_booking_id::text, null);
  end if;
  select c.id into v_conv from public.conversations c
    join public.conversation_participants p on p.conversation_id = c.id and p.role = 'vendor' and p.vendor_profile_id = v_vendor
   where c.kind = 'buyer_vendor' and c.request_id = v_request limit 1;
  if v_conv is not null and not exists (select 1 from public.messages m where m.conversation_id = v_conv and m.flags->>'split_note' = p_booking_id::text) then
    insert into public.messages (conversation_id, sender_role, channel, direction, kind, body, status, flags)
    values (v_conv, 'system', 'app', 'out', 'system', v_text, 'sent',
            jsonb_build_object('hub_channel', 'in_app', 'system', 'split_note', 'split_note', p_booking_id::text));
    update public.conversations set updated_at = timezone('utc', now()) where id = v_conv;
  end if;
exception when others then
  -- The payment is recorded whatever happens to the notice.
  perform public.ops_alert('announce_split', sqlstate);
end;
$$;
revoke all on function public.announce_split(uuid, integer) from public, anon, authenticated;

select pg_temp.patch('public.payouts_cut_into_parts()', array[
  $a$declare v_stages jsonb;$a$, $a$declare v_plan jsonb; v_stages jsonb;$a$,
  $a$  select p.breakdown_snapshot->'payout_plan'->'stages' into v_stages from$a$, $a$  select p.breakdown_snapshot->'payout_plan', p.breakdown_snapshot->'payout_plan'->'stages' into v_plan, v_stages from$a$,
  $a$  if v_n < 2 then return null; end if;$a$, $a$  if v_n < 2 and not coalesce((v_plan->>'split')::boolean, false) then return null; end if;
  -- A share that rounds to nothing cannot be sent: it stays one payment, after the job.
  if exists (select 1 from jsonb_array_elements(v_stages) x where new.amount_minor::bigint * (x->>'pct')::integer / 100 < 1) then return null; end if;$a$,
  $a$  end loop;
  return null;$a$, $a$  end loop;
  if (v_plan->>'split')::boolean and new.booking_id is not null then perform public.announce_split(new.booking_id, (v_plan->>'start_pct')::integer); end if;
  return null;$a$]);

select pg_temp.patch('public.payouts_part_guard()', array[$a$new.stage_count > 1$a$, $a$new.stage_trigger is not null$a$]);
select pg_temp.patch('public.admin_make_part_due(uuid,text)', array[$a$o.stage_count = 1$a$, $a$o.stage_trigger is null$a$]);
select pg_temp.patch('public.vendor_list_earnings()', array[
  $a$case when p.stage_count = 1 then '{}'::jsonb else jsonb_build_object('part_no', p.stage_no,$a$,
  $a$case when p.stage_trigger is null then '{}'::jsonb else jsonb_build_object('part_pct', p.stage_pct, 'part_trigger', p.stage_trigger, 'part_no', p.stage_no,$a$]);
-- Both sides see the share and the price it stands for. Only the vendor sees what reaches the bank, because that shows the commission.
select pg_temp.patch('public.booking_payout_parts(uuid)', array[
  $a$'state', public.payout_part_state(o), 'due_at', o.eligible_at,$a$,
  $a$'state', public.payout_part_state(o), 'due_at', o.eligible_at,
          'job_minor', (select case when o.stage_trigger = 'start' then (p.breakdown_snapshot->'payout_plan'->>'start_minor')::integer else (p.breakdown_snapshot->'payout_plan'->>'later_minor')::integer end
                          from public.payments p where p.id = o.payment_id and (p.breakdown_snapshot->'payout_plan'->>'split')::boolean),$a$,
  $a$where o.booking_id = b.id and o.stage_count > 1)$a$, $a$where o.booking_id = b.id and o.stage_trigger is not null)$a$]);

-- The admin page: the switch, the two settings and the bookings using it. References and amounts only: no names, phones or accounts.
create or replace function public.admin_get_staged_payout() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance', 'admin_readonly']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  return jsonb_build_object('on', public.feature_on('staged_payout'), 'wording_on', coalesce(public.public_staged_wording_enabled(), false),
    'fee_pct', public.usage_setting('two_part_fee_pct', 1), 'max_pct', public.usage_setting('two_part_max_start', 100),
    'bookings', (select coalesce(jsonb_agg(l.v order by l.at desc), '[]'::jsonb) from (
      select max(p.paid_at) as at, jsonb_build_object('payment_id', p.id, 'request_ref', max(rq.request_ref), 'paid_at', max(p.paid_at),
          'start_pct', coalesce(max(o.stage_pct) filter (where o.stage_trigger = 'start'), 0), 'job_minor', max(coalesce(p.base_minor, p.amount_minor)),
          'fee_minor', max(coalesce(p.staged_payment_fee_minor, 0)), 'fee_vat_minor', max(p.staged_fee_vat_minor),
          'parts', jsonb_agg(jsonb_build_object('no', o.stage_no, 'pct', o.stage_pct, 'trigger', o.stage_trigger, 'amount_minor', o.amount_minor, 'state', public.payout_part_state(o)) order by o.stage_no)) as v
        from public.payouts o join public.payments p on p.id = o.payment_id
        left join public.bookings b on b.id = o.booking_id left join public.missions m on m.id = b.mission_id left join public.requests rq on rq.id = m.request_id
       where o.stage_trigger is not null group by p.id order by max(p.paid_at) desc nulls last limit 100) l));
end;
$$;
