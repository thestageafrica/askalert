-- Plan refunds, started by a super admin or finance only. The money goes through the refund queue and send flow that exist.
-- A plan is refundable for 48 hours, while nothing was used from it, and when it is not an upgrade. Anything else is a
-- goodwill refund with a reason. When payout second approval is on, a refund of the threshold or more needs a second person.
-- Down: supabase/rollbacks/20261211000396_plan_refunds.down.sql

insert into public.plan_settings (key, value, min, max) values
  ('refund_window_hours', 48, 0, 720), ('refund_only_unused', 1, 0, 1), ('refund_not_upgrades', 1, 0, 1), ('refund_return_fee', 0, 0, 1)
on conflict (key) do nothing;

alter table public.subscriptions drop constraint if exists subscriptions_status_check;
alter table public.subscriptions add constraint subscriptions_status_check
  check (status in ('active', 'expired', 'cancelled', 'upgraded', 'ended_by_staff', 'scheduled', 'refunded'));
alter table public.refund_requests add column requested_by uuid references auth.users (id) on delete set null;
alter table public.refund_requests add column goodwill boolean not null default false;

create function public.payment_is_plan(p_payment_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.payments where id = p_payment_id and purpose in ('plan', 'buyer_starter', 'vendor_pro'));
$$;
revoke all on function public.payment_is_plan(uuid) from public, anon, authenticated;

-- What a refund of this payment would be, and what stands in its way.
--   blocked: no refund at all. reasons: outside the policy, so only a goodwill refund.
create function public.plan_refund_facts(p_payment_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  p public.payments; s public.subscriptions; a public.payout_approval_settings; v_plan text;
  v_blocked text; v_reasons text[] := '{}'; v_until timestamptz; v_used boolean := false;
  v_return boolean := coalesce(public.plan_setting('refund_return_fee'), 0) = 1;
  v_cost integer; v_kept integer := 0; v_fee integer := 0; v_price integer;
begin
  select * into p from public.payments where id = p_payment_id;
  if p.id is null or not public.payment_is_plan(p.id) then
    raise exception 'not_a_plan_payment' using errcode = 'P0002';
  end if;
  select * into s from public.subscriptions where payment_id = p.id;
  select name into v_plan from public.plans where id = s.plan_id;
  v_cost := coalesce(p.provider_cost_minor, (select x.fee_minor from public.processor_fee_actuals x where x.payment_id = p.id));

  if exists (select 1 from public.refunds r where r.payment_id = p.id and r.covers = 'price' and r.status <> 'failed') then
    v_blocked := 'already_refunded';
  elsif p.status <> 'paid' then v_blocked := 'not_paid';
  elsif s.id is null then v_blocked := 'no_plan_found';
  elsif s.status not in ('active', 'scheduled') or s.ends_at <= now() then v_blocked := 'plan_over';
  elsif exists (select 1 from public.subscriptions n where n.user_id = s.user_id and n.mode = s.mode and n.status = 'scheduled'
                  and n.id <> s.id and n.starts_at >= s.ends_at) then v_blocked := 'later_plan_first';
  end if;

  v_until := coalesce(p.paid_at, p.created_at) + make_interval(hours => public.plan_setting('refund_window_hours'));
  if now() > v_until then v_reasons := v_reasons || 'window_over'::text; end if;
  if s.id is not null then
    v_used := exists (select 1 from public.usage_events u where u.user_id = s.user_id and coalesce(u.mode, s.mode) = s.mode
                         and u.type in ('request', 'lead_alert', 'relay_message', 'chat_message') and u.created_at >= greatest(s.starts_at, s.created_at));
    if v_used and public.plan_setting('refund_only_unused') = 1 then v_reasons := v_reasons || 'used'::text; end if;
    if (s.allowance_from is not null or s.upgrade_credit_minor > 0) and public.plan_setting('refund_not_upgrades') = 1 then
      v_reasons := v_reasons || 'upgrade'::text;
    end if;
  end if;

  -- The provider keeps its charge. What the buyer did not pay for as a processing fee is not given back out of our pocket.
  if v_return then v_fee := p.processing_fee_minor;
  else v_kept := greatest(coalesce(v_cost, 0) - p.processing_fee_minor, 0); end if;
  v_price := greatest(p.amount_minor - v_kept, 0);
  if v_blocked is null and v_price = 0 then v_blocked := 'nothing_to_return'; end if;
  select * into a from public.payout_approval_settings where id = 'default';
  return jsonb_build_object('payment_id', p.id, 'subscription_id', s.id, 'plan', v_plan, 'mode', s.mode, 'user_id', p.buyer_user_id,
    'paid_minor', p.amount_minor, 'vat_minor', coalesce(p.vat_minor, 0), 'processing_fee_minor', p.processing_fee_minor,
    'provider_cost_minor', v_cost, 'cost_kept_minor', v_kept, 'price_refund_minor', v_price, 'fee_refund_minor', v_fee,
    'refund_minor', v_price + v_fee, 'askalert_cost_minor', greatest(coalesce(v_cost, 0) - v_kept - (p.processing_fee_minor - v_fee), 0),
    'paid_at', coalesce(p.paid_at, p.created_at), 'window_ends_at', v_until, 'used', v_used, 'waiting', coalesce(s.status = 'scheduled', false),
    'blocked', v_blocked, 'reasons', to_jsonb(v_reasons), 'eligible', v_blocked is null and cardinality(v_reasons) = 0,
    'second_approval', coalesce(a.enabled and v_price + v_fee >= a.threshold_minor, false));
end;
$$;
revoke all on function public.plan_refund_facts(uuid) from public, anon, authenticated;

create function public.admin_plan_refund_check(p_payment_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  v := public.plan_refund_facts(p_payment_id);
  perform public.staff_read_record('plan_refund', p_payment_id);
  return v || jsonb_build_object(
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'status', q.status, 'amount_minor', q.amount_minor, 'goodwill', q.goodwill,
        'reason', q.note, 'requested_at', q.requested_at, 'requested_by', public.admin_person_name(q.requested_by), 'mine', q.requested_by is not distinct from auth.uid(),
        'decided_at', q.decided_at, 'decided_by', public.admin_person_name(q.decided_by), 'decision_note', q.decision_note,
        'refund_status', (select r.status from public.refunds r where r.id = q.refund_id)) order by q.requested_at desc)
      from public.refund_requests q where q.payment_id = p_payment_id and q.reason_code = 'plan_refund'), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_plan_refund_check(uuid) from public, anon;
grant execute on function public.admin_plan_refund_check(uuid) to authenticated, service_role;

-- Approves a request: puts the money in the refund queue and ends the plan at once.
create function public.plan_refund_approve(p_request_id uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  q public.refund_requests; f jsonb; s public.subscriptions; v_id uuid; v_amount text; v_body text;
begin
  select * into q from public.refund_requests where id = p_request_id for update;
  perform 1 from public.payments where id = q.payment_id for update;
  select * into s from public.subscriptions where payment_id = q.payment_id;
  perform pg_advisory_xact_lock(hashtext('plan:' || s.user_id::text || ':' || s.mode));
  -- Looked at again: the plan may have been used, or the amount changed, since it was asked for.
  f := public.plan_refund_facts(q.payment_id);
  if f ->> 'blocked' is not null then raise exception 'refund_blocked: %', f ->> 'blocked' using errcode = '22023'; end if;
  if not q.goodwill and not (f ->> 'eligible')::boolean then raise exception 'goodwill_needed' using errcode = '22023'; end if;
  if (f ->> 'refund_minor')::integer <> q.amount_minor then raise exception 'refund_changed' using errcode = '22023'; end if;

  insert into public.refunds (payment_id, amount_minor, kind, status, reason, reason_code, created_by, covers)
  values (q.payment_id, (f ->> 'price_refund_minor')::integer,
    case when (f ->> 'cost_kept_minor')::integer = 0 then 'full' else 'partial' end, 'processing', q.note, 'plan_refund', auth.uid(), 'price')
  returning id into v_id;
  update public.refund_requests set status = 'approved', refund_id = v_id, decided_by = auth.uid(), decided_at = timezone('utc', now()),
    decision_note = nullif(left(btrim(coalesce(p_note, '')), 500), '') where id = q.id;
  update public.subscriptions set status = 'refunded', ended_reason = 'refunded', ended_by = auth.uid(),
    ends_at = case when status = 'active' then least(ends_at, now()) else ends_at end where id = s.id;
  perform public.ensure_plan_assignment(s.user_id, s.mode);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'plan_refund_approved', 'refund_requests', q.id, jsonb_build_object('payment_id', q.payment_id, 'subscription_id', s.id,
    'amount_minor', q.amount_minor, 'goodwill', q.goodwill, 'reason', q.note));

  v_amount := public.format_naira_minor(q.amount_minor);
  v_body := 'We are sending ' || v_amount || ' back to the way you paid. ' || case when s.status = 'scheduled'
    then 'This plan will not start. Your current plan carries on.' else 'The plan has ended. ' || public.plan_fallback_words(s.mode) end
    || ' Credit you bought is not changed.';
  perform public.plan_tell(s.user_id, s.mode, 'reminder', 'plan-refund:' || q.id::text, 'Your ' || (f ->> 'plan') || ' plan is being refunded', v_body, true);
  return jsonb_build_object('ok', true, 'status', 'approved', 'refund_id', v_id, 'amount_minor', q.amount_minor);
end;
$$;
revoke all on function public.plan_refund_approve(uuid, text) from public, anon, authenticated;

create function public.admin_refund_plan(p_payment_id uuid, p_goodwill boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare f jsonb; v_reason text := left(btrim(coalesce(p_reason, '')), 500); v_id uuid; v_who uuid;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if length(v_reason) < 10 then raise exception 'reason_required' using errcode = '22023'; end if;
  perform 1 from public.payments where id = p_payment_id for update;
  f := public.plan_refund_facts(p_payment_id);
  if f ->> 'blocked' is not null then raise exception 'refund_blocked: %', f ->> 'blocked' using errcode = '22023'; end if;
  if not (f ->> 'eligible')::boolean and not coalesce(p_goodwill, false) then raise exception 'goodwill_needed' using errcode = '22023'; end if;
  insert into public.refund_requests (payment_id, amount_minor, reason_code, note, due_at, requested_by, goodwill)
  values (p_payment_id, (f ->> 'refund_minor')::integer, 'plan_refund', v_reason, timezone('utc', now()) + interval '48 hours', auth.uid(),
    not (f ->> 'eligible')::boolean)
  on conflict (payment_id) where status = 'pending' do nothing returning id into v_id;
  if v_id is null then raise exception 'refund_already_asked' using errcode = '22023'; end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'plan_refund_asked', 'refund_requests', v_id, jsonb_build_object('payment_id', p_payment_id, 'amount_minor', f -> 'refund_minor',
    'goodwill', not (f ->> 'eligible')::boolean, 'outside_policy', f -> 'reasons', 'reason', v_reason));
  if not (f ->> 'second_approval')::boolean then return public.plan_refund_approve(v_id, null); end if;
  for v_who in select distinct user_id from public.user_roles where role in ('admin_super', 'admin_finance') and status = 'active' and user_id <> auth.uid() loop
    perform public.notify_admins('system', 'A plan refund needs a second approval', 'Open the payment to approve or reject it.',
      'payment', p_payment_id::text, '/payments/detail/?id=' || p_payment_id::text, 'plan_refund:' || v_id::text || ':' || v_who::text, 'admin', 'info', null, v_who);
  end loop;
  return jsonb_build_object('ok', true, 'status', 'waiting_approval', 'request_id', v_id, 'amount_minor', f -> 'refund_minor');
end;
$$;
revoke all on function public.admin_refund_plan(uuid, boolean, text) from public, anon;
grant execute on function public.admin_refund_plan(uuid, boolean, text) to authenticated, service_role;

create function public.admin_decide_plan_refund(p_request_id uuid, p_outcome text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare q public.refund_requests; v_note text := left(btrim(coalesce(p_note, '')), 500);
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_outcome is null or p_outcome not in ('approve', 'reject') then raise exception 'invalid_outcome' using errcode = '22023'; end if;
  select * into q from public.refund_requests where id = p_request_id and reason_code = 'plan_refund' for update;
  if q.id is null or q.status <> 'pending' then raise exception 'request_not_pending' using errcode = '22023'; end if;
  if p_outcome = 'approve' then
    if q.requested_by is not distinct from auth.uid() then raise exception 'own_request' using errcode = '42501'; end if;
    if not public.totp_entered_recently() then raise exception 'fresh_code_required' using errcode = '42501'; end if;
    return public.plan_refund_approve(q.id, v_note);
  end if;
  if length(v_note) < 10 then raise exception 'reason_required' using errcode = '22023'; end if;
  update public.refund_requests set status = 'rejected', decided_by = auth.uid(), decided_at = timezone('utc', now()), decision_note = v_note where id = q.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'plan_refund_rejected', 'refund_requests', q.id, jsonb_build_object('payment_id', q.payment_id, 'amount_minor', q.amount_minor, 'reason', v_note));
  return jsonb_build_object('ok', true, 'status', 'rejected');
end;
$$;
revoke all on function public.admin_decide_plan_refund(uuid, text, text) from public, anon;
grant execute on function public.admin_decide_plan_refund(uuid, text, text) to authenticated, service_role;

-- The money has gone back: the ledger, the credit note and the payment's status. Plans post to their own accounts, which the
-- booking refund cannot reverse.
create function public.service_complete_plan_refund(p_refund_id uuid, p_provider_ref text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.refunds; v_ledger jsonb;
begin
  select * into r from public.refunds where id = p_refund_id for update;
  if r.status = 'succeeded' then return jsonb_build_object('ok', true, 'idempotent', true, 'refund_id', r.id); end if;
  if r.status not in ('pending', 'processing') then raise exception 'refund_not_open' using errcode = '22023'; end if;
  perform 1 from public.payments where id = r.payment_id for update;
  update public.refunds set status = 'succeeded', provider_ref = coalesce(p_provider_ref, provider_ref) where id = r.id;
  v_ledger := public.write_refund_ledger_group(r.payment_id, r.id, r.amount_minor, 'plan refund');
  update public.payments set status = case when r.amount_minor >= amount_minor then 'refunded' else 'partially_refunded' end,
    refunded_at = timezone('utc', now()), updated_at = timezone('utc', now()) where id = r.payment_id;
  return jsonb_build_object('ok', true, 'idempotent', false, 'refund_id', r.id, 'amount_minor', r.amount_minor, 'ledger', v_ledger);
end;
$$;
revoke all on function public.service_complete_plan_refund(uuid, text) from public, anon, authenticated;

-- For the receipt.
create function public.plan_refund_note(p_payment_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('plan_refund', jsonb_build_object('amount_minor', sum(r.amount_minor), 'sent', bool_and(r.status = 'succeeded'),
             'at', max(case when r.status = 'succeeded' then r.updated_at else r.created_at end)))
      from public.refunds r where r.payment_id = p_payment_id and r.status <> 'failed' and r.reason_code = 'plan_refund' having count(*) > 0), '{}'::jsonb);
$$;
revoke all on function public.plan_refund_note(uuid) from public, anon, authenticated;

-- For the Fees report.
create function public.plan_refund_totals(p_from timestamptz, p_to timestamptz)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('count', count(*) filter (where r.covers = 'price'),
           'price_minor', coalesce(sum(r.amount_minor) filter (where r.covers = 'price'), 0),
           'fee_minor', coalesce(sum(r.amount_minor) filter (where r.covers = 'processing_fee'), 0),
           'rows', coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'payment_id', r.payment_id, 'covers', r.covers, 'amount_minor', r.amount_minor,
                     'status', r.status, 'created_at', r.created_at) order by r.created_at desc), '[]'::jsonb))
    from public.refunds r where r.reason_code = 'plan_refund' and r.status <> 'failed' and r.created_at between p_from and p_to;
$$;
revoke all on function public.plan_refund_totals(timestamptz, timestamptz) from public, anon, authenticated;

-- Small changes to functions that exist. Each must match, or the migration stops.
do $do$
declare
  c record; v_def text;
begin
  for c in select * from (values
    ('public.service_complete_refund(uuid, text)', $a$  if r.id is null or r.covers = 'price' then$a$,
      $b$  if r.id is not null and r.covers = 'price' and public.payment_is_plan(r.payment_id) then
    return public.service_complete_plan_refund(r.id, p_provider_ref);
  end if;
  if r.id is null or r.covers = 'price' then$b$),
    ('public.service_complete_refund(uuid, text)', $a$p_mode := 'buyer'$a$, $b$p_mode := public.payment_side(p.id)$b$),
    ('public.service_complete_refund(uuid, text)', $a$p_deep_link := '/app/invoices/'$a$,
      $b$p_deep_link := case public.payment_side(p.id) when 'vendor' then '/vendor/invoices/' else '/app/invoices/' end$b$),
    ('public.refund_attempt_confirm(uuid, text)', $a$p_mode := 'buyer'$a$, $b$p_mode := public.payment_side(p.id)$b$),
    ('public.refund_attempt_confirm(uuid, text)', $a$p_deep_link := '/app/invoices/'$a$,
      $b$p_deep_link := case public.payment_side(p.id) when 'vendor' then '/vendor/invoices/' else '/app/invoices/' end$b$),
    ('public.refunds_apply_processing_policy()', $a$    select case when (select s.include_processing_fee$a$,
      $b$    select case when new.reason_code = 'plan_refund' then case public.plan_setting('refund_return_fee') when 1 then 'always' else 'never' end
                when (select s.include_processing_fee$b$),
    ('public.admin_decide_refund_request(uuid, text, text)', $a$  if q.id is null or q.reason_code not in$a$,
      $b$  if q.reason_code = 'plan_refund' then
    return public.admin_decide_plan_refund(p_request_id, p_outcome, p_note);
  end if;
  if q.id is null or q.reason_code not in$b$),
    ('public.admin_list_inspection_reviews_pre39()', $a$'id', q.id, 'booking_id', q.booking_id, $a$, $b$'id', q.id, 'payment_id', q.payment_id, 'booking_id', q.booking_id, $b$),
    ('public.payment_page_history(uuid)', $a$'Refund asked for', q.requested_at, 'AskAlert system'$a$,
      $b$'Refund asked for', q.requested_at, coalesce(public.admin_person_name(q.requested_by), 'AskAlert system')$b$),
    ('public.get_payment_invoice(uuid)', $a$jsonb_build_object('side', public.payment_side(p.id))$a$,
      $b$jsonb_build_object('side', public.payment_side(p.id)) || public.plan_refund_note(p.id)$b$),
    ('public.admin_fees_report(timestamptz, timestamptz)', $a$    'staged_fees', ($a$, $b$    'plan_refunds', public.plan_refund_totals(v_from, v_to),
    'staged_fees', ($b$)
  ) as x(fn, was, becomes) loop
    v_def := pg_get_functiondef(c.fn::regprocedure);
    if position(c.was in v_def) = 0 or position(c.becomes in v_def) > 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.was, c.becomes);
  end loop;
end $do$;

notify pgrst, 'reload schema';
