-- =============================================================================
-- Migration 295: send an approved refund from the admin app.
--
-- A refunds row with status 'processing' is "Approved". Sending one opens a refund_attempts row (state 'sending') that
-- covers every approved, unsent refund of that payment. Only one attempt per payment can be 'sending'.
--   * sent   : only when the provider reports a completed-* status, or a super admin marks it done by hand
--   * failed : the provider refused it; the refunds rows stay 'processing', so they are Approved again
--   * unknown (timeout, 5xx): stays 'sending' until a status check. Nothing is ever resent by itself.
-- The provider has no field for our own reference and no idempotency key, so the attempt reference goes in the
-- refund's comment and is looked for there.
-- The askalert-process-refunds schedule is NOT switched on by this file.
-- Down: supabase/rollbacks/20261211000295_send_approved_refunds.down.sql
-- =============================================================================

create table if not exists public.refund_send_settings (
  id                     text primary key default 'default' check (id = 'default'),
  include_processing_fee boolean not null default true,
  check_after_minutes    integer not null default 30 check (check_after_minutes between 5 and 1440),
  updated_by             uuid references auth.users (id) on delete set null,
  updated_at             timestamptz not null default timezone('utc', now())
);
insert into public.refund_send_settings (id) values ('default') on conflict (id) do nothing;
alter table public.refund_send_settings enable row level security;
drop policy if exists refund_send_settings_service on public.refund_send_settings;
create policy refund_send_settings_service on public.refund_send_settings for all to service_role using (true) with check (true);
revoke all on public.refund_send_settings from anon, authenticated;
grant select, insert, update on public.refund_send_settings to service_role;

create table if not exists public.refund_attempts (
  id                      uuid primary key default gen_random_uuid(),
  payment_id              uuid not null references public.payments (id) on delete cascade,
  refund_ids              uuid[] not null,
  amount_minor            integer not null check (amount_minor > 0),
  reference               text not null unique,
  method                  text not null check (method in ('provider', 'manual')),
  state                   text not null default 'sending' check (state in ('sending', 'sent', 'failed')),
  reason                  text,
  provider_refund_id      text,
  provider_status         text,
  manual_reference        text,
  price_minor             integer,
  processing_fee_minor    integer,
  -- The provider's own fee on the refunded part, assumed not returned until the owner confirms otherwise.
  provider_fee_kept_minor integer,
  requested_by            uuid references auth.users (id) on delete set null,
  created_at              timestamptz not null default timezone('utc', now()),
  checked_at              timestamptz,
  not_found_at            timestamptz,
  finished_at             timestamptz
);
create unique index if not exists refund_attempts_one_sending on public.refund_attempts (payment_id) where state = 'sending';
create index if not exists refund_attempts_payment_idx on public.refund_attempts (payment_id, created_at);
alter table public.refund_attempts enable row level security;
drop policy if exists refund_attempts_service on public.refund_attempts;
create policy refund_attempts_service on public.refund_attempts for all to service_role using (true) with check (true);
revoke all on public.refund_attempts from anon, authenticated;
grant select, insert, update on public.refund_attempts to service_role;

-- One buyer notice per send, not one per row: the completion functions keep quiet inside a send.
do $do$
declare
  t record;
  v_def text;
  v_new text;
begin
  for t in select * from (values
    ('public.service_complete_refund(uuid, text)', 'if p.buyer_user_id is not null then'),
    ('public.service_complete_refund_pre272(uuid, text)', 'if v_pay.buyer_user_id is not null then')) as x(fn, line)
  loop
    v_def := pg_get_functiondef(t.fn::regprocedure);
    v_new := replace(v_def, t.line, replace(t.line, ' then', ' and coalesce(current_setting(''askalert.refund_one_notice'', true), '''') <> ''1'' then'));
    if v_new = v_def then raise exception '% did not match', t.fn; end if;
    execute v_new;
  end loop;
end $do$;

update public.notification_templates set title_tmpl = 'Your refund has been sent',
  body_tmpl = 'Your refund of {{amount}} has been sent. Reference: {{reference}}.' where event_key = 'payment.refund';
update public.notification_templates set title_tmpl = 'Your inspection fee refund is approved',
  body_tmpl = 'We checked with both sides about the visit. Your refund of {{amount}} is approved and being processed.'
  where event_key = 'visit_resolved_refund_buyer';
update public.notification_templates set title_tmpl = 'Part of your inspection fee will be refunded',
  body_tmpl = 'We checked with both sides about the visit. Your refund of {{amount}} is approved and being processed.'
  where event_key = 'visit_resolved_part_buyer';

-- The processing fee goes back with the price when the setting is on; otherwise the rule saved on the payment applies.
create or replace function public.refunds_apply_processing_policy()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_policy text;
begin
  if new.covers = 'price' and new.status <> 'failed' then
    select case when (select s.include_processing_fee from public.refund_send_settings s where s.id = 'default') then 'always'
                else p.processing_snapshot->'refund_policy'->>public.processing_refund_reason(new.reason_code) end
      into v_policy from public.payments p where p.id = new.payment_id;
    if v_policy = 'always' then
      perform public.add_processing_fee_refund(new.payment_id, new.amount_minor, new.reason_code, new.created_by);
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.refunds_apply_processing_policy() from public, anon, authenticated;

create or replace function public.get_refund_rules(p_payment_id uuid default null, p_quote_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  -- The older function checks who is asking.
  v jsonb := public.get_refund_rules_pre272(p_payment_id, p_quote_id);
  v_snapshot jsonb;
  v_rates public.rate_settings;
  v_policy jsonb;
begin
  if jsonb_array_length(v->'rules') = 0 then
    return v;
  end if;
  if p_payment_id is not null then
    select processing_snapshot into v_snapshot from public.payments where id = p_payment_id;
  else
    select * into v_rates from public.get_active_rate_settings();
    v_snapshot := public.processing_snapshot_for(v_rates, case when v->>'kind' = 'job' then 'service_payment' else 'inspection_fee' end);
  end if;
  if coalesce((v_snapshot->>'enabled')::boolean, false) then
    v_policy := v_snapshot->'refund_policy';
    if (select s.include_processing_fee from public.refund_send_settings s where s.id = 'default') then
      v_policy := '{"buyer_cancels":"always","vendor_fails":"always","askalert_error":"always","dispute":"always"}'::jsonb;
    end if;
    v := jsonb_set(v, '{rules}', (v->'rules') || to_jsonb(public.processing_refund_sentence(v_policy)));
  end if;
  return v;
end;
$$;
revoke all on function public.get_refund_rules(uuid, uuid) from public, anon;
grant execute on function public.get_refund_rules(uuid, uuid) to authenticated, service_role;

create or replace function public.refund_status_is_paid(p_status text)
returns boolean
language sql immutable set search_path = public
as $$
  -- A bare 'completed' only means the provider accepted it and has not paid it out yet.
  select lower(coalesce(p_status, '')) in
    ('completed-bank-transfer', 'completed-momo', 'completed-mpgs', 'completedmpgs', 'completed-offline', 'completed-preauth');
$$;
revoke all on function public.refund_status_is_paid(text) from public, anon, authenticated;
grant execute on function public.refund_status_is_paid(text) to service_role;

-- What the sender needs to know about one attempt. Internal.
create or replace function public.refund_attempt_json(p_attempt public.refund_attempts)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'attempt_id', p_attempt.id, 'payment_id', p_attempt.payment_id, 'state', p_attempt.state,
    'reference', p_attempt.reference, 'amount_minor', p_attempt.amount_minor,
    'provider_refund_id', p_attempt.provider_refund_id, 'created_at', p_attempt.created_at,
    'provider', p.provider,
    'flw_tx_id', coalesce(p.flw_tx_id::text, case when p.provider_ref ~ '^[0-9]{1,15}$' then p.provider_ref end),
    'earlier', coalesce((select jsonb_agg(jsonb_build_object('reference', a.reference, 'created_at', a.created_at))
                           from public.refund_attempts a
                          where a.payment_id = p_attempt.payment_id and a.method = 'provider' and a.id <> p_attempt.id
                            and a.state = 'failed'), '[]'::jsonb))
  from public.payments p where p.id = p_attempt.payment_id;
$$;
revoke all on function public.refund_attempt_json(public.refund_attempts) from public, anon, authenticated;
grant execute on function public.refund_attempt_json(public.refund_attempts) to service_role;

-- Money is confirmed gone (by the provider, or by hand). Completes each row once and tells the buyer once.
create or replace function public.refund_attempt_confirm(p_attempt_id uuid, p_provider_refund_id text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  a public.refund_attempts;
  p public.payments;
  r public.refunds;
  v_price integer := 0;
  v_fee integer := 0;
  v_cost integer;
begin
  select * into a from public.refund_attempts where id = p_attempt_id for update;
  if a.id is null then
    raise exception 'attempt_not_found' using errcode = 'P0002';
  end if;
  if a.state = 'sent' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'state', 'sent');
  end if;
  select * into p from public.payments where id = a.payment_id for update;
  perform set_config('askalert.refund_one_notice', '1', true);
  for r in select * from public.refunds where id = any (a.refund_ids) and status = 'processing' order by covers desc for update loop
    perform public.service_complete_refund(r.id, coalesce(p_provider_refund_id, a.provider_refund_id, 'manual_' || a.id::text));
    if r.covers = 'price' then v_price := v_price + r.amount_minor; else v_fee := v_fee + r.amount_minor; end if;
  end loop;
  perform set_config('askalert.refund_one_notice', '0', true);

  v_cost := coalesce(p.provider_cost_minor, (select x.fee_minor from public.processor_fee_actuals x where x.payment_id = p.id), 0);
  update public.refund_attempts
     set state = 'sent', reason = null, finished_at = timezone('utc', now()),
         provider_refund_id = coalesce(p_provider_refund_id, provider_refund_id),
         price_minor = v_price, processing_fee_minor = v_fee,
         provider_fee_kept_minor = floor(v_cost::numeric * (v_price + v_fee) / greatest(p.amount_minor + p.processing_fee_minor, 1) + 0.5)::integer
   where id = a.id;

  if v_price + v_fee = 0 then
    -- Every row had already been completed: money may have gone twice.
    perform public.notify_admins('system', 'Check a refund: it may have been paid twice',
      'A second confirmation arrived for a refund already marked sent. Check the provider dashboard.',
      'refund', a.id::text, '/admin/payments/', 'refund_double:' || a.id::text, 'all', null, 'admin_operations');
  elsif p.buyer_user_id is not null then
    perform public.notify(p_user_id := p.buyer_user_id::text, p_mode := 'buyer', p_event_key := 'payment.refund',
      p_params := jsonb_build_object('amount', public.format_naira_minor(v_price + v_fee),
                                     'reference', coalesce(p.receipt_number, p.pay_number, '')),
      p_deep_link := '/app/invoices/', p_dedupe_key := 'payment.refund:attempt:' || a.id::text);
  end if;
  return jsonb_build_object('ok', true, 'idempotent', false, 'state', 'sent', 'amount_minor', v_price + v_fee);
end;
$$;
revoke all on function public.refund_attempt_confirm(uuid, text) from public, anon, authenticated;
grant execute on function public.refund_attempt_confirm(uuid, text) to service_role;

-- Press "Send refund". The payment row lock plus the unique index make a second press find the first.
create or replace function public.admin_claim_refund_send(p_payment_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  a public.refund_attempts;
  v_ids uuid[];
  v_total integer;
  v_id uuid := gen_random_uuid();
begin
  if not public.has_admin_role(array['admin_super']) then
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
$$;
revoke all on function public.admin_claim_refund_send(uuid) from public, anon;
grant execute on function public.admin_claim_refund_send(uuid) to authenticated, service_role;

create or replace function public.admin_refund_attempt(p_attempt_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  a public.refund_attempts;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into a from public.refund_attempts where id = p_attempt_id;
  if a.id is null then
    raise exception 'attempt_not_found' using errcode = 'P0002';
  end if;
  return public.refund_attempt_json(a);
end;
$$;
revoke all on function public.admin_refund_attempt(uuid) from public, anon;
grant execute on function public.admin_refund_attempt(uuid) to authenticated, service_role;

-- The provider refused: back to Approved, with the reason.
create or replace function public.service_refund_send_failed(p_attempt_id uuid, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_n integer;
begin
  update public.refund_attempts
     set state = 'failed', reason = left(coalesce(p_reason, 'provider_rejected'), 200), finished_at = timezone('utc', now())
   where id = p_attempt_id and state = 'sending';
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform public.notify_admins('system', 'A refund could not be sent',
      'The payment provider refused a refund. It is Approved again. Read the reason on the Payments page.',
      'refund', p_attempt_id::text, '/admin/payments/', 'refund_failed:' || p_attempt_id::text, 'all', null, 'admin_operations');
  end if;
  return jsonb_build_object('ok', v_n > 0);
end;
$$;
revoke all on function public.service_refund_send_failed(uuid, text) from public, anon, authenticated;
grant execute on function public.service_refund_send_failed(uuid, text) to service_role;

-- Every provider answer (send, check, webhook) comes through here.
create or replace function public.service_refund_provider_status(p_attempt_id uuid, p_provider_refund_id text, p_status text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  a public.refund_attempts;
begin
  select * into a from public.refund_attempts where id = p_attempt_id for update;
  if a.id is null then
    raise exception 'attempt_not_found' using errcode = 'P0002';
  end if;
  if public.refund_status_is_paid(p_status) then
    update public.refund_attempts set provider_status = left(lower(p_status), 60), checked_at = timezone('utc', now()) where id = a.id;
    return public.refund_attempt_confirm(a.id, p_provider_refund_id);
  end if;
  if a.state = 'sent' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'state', 'sent');
  end if;
  if lower(coalesce(p_status, '')) = 'failed' then
    perform public.service_refund_send_failed(a.id, 'provider_failed');
    return jsonb_build_object('ok', true, 'state', 'failed');
  end if;
  -- Accepted and not paid yet. A refused attempt the provider turns out to have is Sending again.
  if a.state = 'failed' and exists (select 1 from public.refund_attempts o where o.payment_id = a.payment_id and o.state = 'sending') then
    return jsonb_build_object('ok', false, 'code', 'already_sending');
  end if;
  update public.refund_attempts
     set state = 'sending', reason = null, finished_at = null, not_found_at = null,
         provider_refund_id = coalesce(p_provider_refund_id, provider_refund_id),
         provider_status = left(lower(coalesce(p_status, '')), 60), checked_at = timezone('utc', now())
   where id = a.id;
  return jsonb_build_object('ok', true, 'state', 'sending');
end;
$$;
revoke all on function public.service_refund_provider_status(uuid, text, text) from public, anon, authenticated;
grant execute on function public.service_refund_provider_status(uuid, text, text) to service_role;

create or replace function public.service_refund_checked(p_attempt_id uuid, p_not_found boolean)
returns void
language sql security definer set search_path = public
as $$
  update public.refund_attempts
     set checked_at = timezone('utc', now()),
         not_found_at = case when p_not_found then timezone('utc', now()) else not_found_at end
   where id = p_attempt_id and state = 'sending';
$$;
revoke all on function public.service_refund_checked(uuid, boolean) from public, anon, authenticated;
grant execute on function public.service_refund_checked(uuid, boolean) to service_role;

create or replace function public.service_refund_attempt_by_provider(p_provider_refund_id text)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select public.refund_attempt_json(a) from public.refund_attempts a
   where a.provider_refund_id = p_provider_refund_id order by a.created_at desc limit 1;
$$;
revoke all on function public.service_refund_attempt_by_provider(text) from public, anon, authenticated;
grant execute on function public.service_refund_attempt_by_provider(text) to service_role;

create or replace function public.service_refunds_to_check()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(public.refund_attempt_json(a) order by a.checked_at nulls first, a.created_at), '[]'::jsonb)
    from (select x.* from public.refund_attempts x, public.refund_send_settings s
           where s.id = 'default' and x.state = 'sending' and x.method = 'provider'
             and x.created_at < timezone('utc', now()) - make_interval(mins => s.check_after_minutes)
           order by x.checked_at nulls first, x.created_at limit 20) a;
$$;
revoke all on function public.service_refunds_to_check() from public, anon, authenticated;
grant execute on function public.service_refunds_to_check() to service_role;

-- A complete look at the provider found nothing: a super admin, after checking the dashboard, may return it to Approved.
create or replace function public.admin_release_unsent_refund(p_attempt_id uuid, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  a public.refund_attempts;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into a from public.refund_attempts where id = p_attempt_id for update;
  if a.id is null or a.state <> 'sending' then
    raise exception 'not_sending' using errcode = '22023';
  end if;
  if a.not_found_at is null or a.provider_refund_id is not null
     or a.created_at > timezone('utc', now()) - make_interval(mins => (select check_after_minutes from public.refund_send_settings where id = 'default')) then
    raise exception 'check_status_first' using errcode = '22023';
  end if;
  update public.refund_attempts set state = 'failed', reason = 'Not found at the provider', finished_at = timezone('utc', now()) where id = a.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'refund_send_released', 'refund_attempts', a.id, jsonb_build_object('reason', left(v_reason, 500)));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_release_unsent_refund(uuid, text) from public, anon;
grant execute on function public.admin_release_unsent_refund(uuid, text) to authenticated, service_role;

create or replace function public.admin_mark_refunded_manually(p_payment_id uuid, p_reason text, p_reference text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  a public.refund_attempts;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_ref text := btrim(coalesce(p_reference, ''));
  v_ids uuid[];
  v_total integer;
  v_res jsonb;
begin
  if not public.has_admin_role(array['admin_super']) then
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
$$;
revoke all on function public.admin_mark_refunded_manually(uuid, text, text) from public, anon;
grant execute on function public.admin_mark_refunded_manually(uuid, text, text) to authenticated, service_role;

create or replace function public.admin_refund_queue()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  s public.refund_send_settings;
  v_open jsonb;
  v_sent jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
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
$$;
revoke all on function public.admin_refund_queue() from public, anon;
grant execute on function public.admin_refund_queue() to authenticated, service_role;

create or replace function public.admin_set_refund_settings(p_include_processing_fee boolean, p_check_after_minutes integer, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_include_processing_fee is null or p_check_after_minutes is null or p_check_after_minutes not between 5 and 1440 then
    raise exception 'out_of_bounds' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  update public.refund_send_settings
     set include_processing_fee = p_include_processing_fee, check_after_minutes = p_check_after_minutes,
         updated_by = auth.uid(), updated_at = timezone('utc', now())
   where id = 'default';
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'refund_send_settings_changed', 'refund_send_settings', null,
          jsonb_build_object('include_processing_fee', p_include_processing_fee, 'check_after_minutes', p_check_after_minutes,
                             'reason', left(btrim(p_reason), 500)));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_set_refund_settings(boolean, integer, text) from public, anon;
grant execute on function public.admin_set_refund_settings(boolean, integer, text) to authenticated, service_role;

-- Status checks only; this never sends money. The function is called only when something is due.
create or replace function public.refund_status_check_kick()
returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  if jsonb_array_length(public.service_refunds_to_check()) = 0 then
    return false;
  end if;
  perform public.call_edge_function('refund-payment', '{"action":"check_stale"}'::jsonb);
  return true;
end;
$$;
revoke all on function public.refund_status_check_kick() from public, anon, authenticated;
grant execute on function public.refund_status_check_kick() to service_role;
do $do$ begin
  perform cron.schedule('askalert-check-refunds', '*/10 * * * *', $job$select public.refund_status_check_kick();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end $do$;
