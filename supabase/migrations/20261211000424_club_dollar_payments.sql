-- Paying an Ivy Club order in dollars. Off, and in the provider's test mode only. The accounts stay in naira kobo: the dollar
-- figure is what the card is charged, in whole cents, worked out from the naira total at the shipment's recorded rate and shown,
-- with the rate and its date, before the member pays. A refund of a dollar payment is sent by a person.
-- Down: supabase/rollbacks/20261211000424_club_dollar_payments.down.sql

insert into public.feature_switches (key, enabled) values ('club_dollar_payments', false) on conflict (key) do nothing;
insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  ('club_dollar_rate_days', 7, 1, 60, 'club', 'days', 'A dollar price needs an exchange rate no older than')
on conflict (key) do nothing;

-- The same written confirmation that automatic payouts need: outside test mode the switch cannot be turned on without it.
create function public.club_dollar_switch_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.key = 'club_dollar_payments' and new.enabled and not coalesce(old.enabled, false)
     and not exists (select 1 from public.payment_provider_settings where id = 'default' and (sandbox or flutterwave_hold_confirmed)) then
    raise exception 'flutterwave_confirmation_required' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.club_dollar_switch_guard() from public, anon, authenticated;
create trigger club_dollar_switch_guard before update on public.feature_switches for each row execute function public.club_dollar_switch_guard();

-- On, and in test mode. In live mode this is always false: that part waits for the lawyer and for a code change.
create function public.club_dollar_ready()
returns boolean language sql stable security definer set search_path = public as $$
  select public.feature_on('club_dollar_payments') and public.feature_on('club_payments')
     and coalesce((select sandbox from public.payment_provider_settings where id = 'default'), false);
$$;
revoke all on function public.club_dollar_ready() from public, anon, authenticated;

create table public.club_dollar_quotes (
  payment_id uuid primary key references public.payments (id) on delete cascade,
  rate_kobo_per_usd integer not null check (rate_kobo_per_usd > 0),
  rate_at timestamptz not null,
  created_at timestamptz not null default timezone('utc', now())
);
alter table public.club_dollar_quotes enable row level security;
revoke all on public.club_dollar_quotes from anon, authenticated;
grant select, insert, update, delete on public.club_dollar_quotes to service_role;
create policy club_dollar_quotes_service on public.club_dollar_quotes to service_role using (true) with check (true);
alter table public.payment_attempts add column charge_usd_cents integer check (charge_usd_cents > 0);

-- Up to the next cent, so the dollars are never short of the naira total.
create function public.club_usd_cents(p_minor integer, p_rate integer)
returns integer language sql immutable set search_path = public as $$
  select ceil(p_minor::numeric * 100 / p_rate)::integer;
$$;
revoke all on function public.club_usd_cents(integer, integer) from public, anon, authenticated;

-- The figures a member sees before choosing dollars: both totals, with the processing fee for a dollar card, the rate and its date.
create function public.club_dollar_quote(p_order uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import'); o public.club_orders; b public.club_batches; p public.payments; v_total integer;
begin
  if not public.club_dollar_ready() then raise exception 'dollar_off' using errcode = '42501'; end if;
  select * into o from public.club_orders where id = p_order and user_id = v_uid;
  if o.id is null then raise exception 'order_not_found' using errcode = '22023'; end if;
  select * into b from public.club_batches where id = o.batch_id;
  select * into p from public.payments where id = o.payment_id;
  if o.status <> 'reserved' or o.reserved_until <= timezone('utc', now()) then raise exception 'window_closed' using errcode = '22023'; end if;
  if b.rate_at < timezone('utc', now()) - make_interval(days => public.usage_setting('club_dollar_rate_days', 7)) then raise exception 'rate_too_old' using errcode = '22023'; end if;
  v_total := (public.processing_line(coalesce(p.processing_snapshot, '{}'::jsonb), p.amount_minor, 'international') ->> 'total_minor')::integer;
  return jsonb_build_object('naira_minor', v_total, 'usd_cents', public.club_usd_cents(v_total, b.rate_kobo_per_usd), 'rate_minor', b.rate_kobo_per_usd, 'rate_date', b.rate_at,
    'chosen', exists (select 1 from public.club_dollar_quotes where payment_id = p.id));
end;
$$;
revoke all on function public.club_dollar_quote(uuid) from public, anon;
grant execute on function public.club_dollar_quote(uuid) to authenticated;

create function public.club_choose_dollars(p_order uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import'); o public.club_orders; b public.club_batches; q jsonb;
begin
  select * into o from public.club_orders where id = p_order and user_id = v_uid for update;
  if o.id is null then raise exception 'order_not_found' using errcode = '22023'; end if;
  if o.status <> 'reserved' then raise exception 'window_closed' using errcode = '22023'; end if;
  -- A checkout page already opened in the other currency is not offered again.
  update public.payment_attempts set status = 'timed_out' where payment_id = o.payment_id and status = 'open';
  if coalesce(p_on, false) then
    q := public.club_dollar_quote(p_order);
    select * into b from public.club_batches where id = o.batch_id;
    insert into public.club_dollar_quotes (payment_id, rate_kobo_per_usd, rate_at) values (o.payment_id, b.rate_kobo_per_usd, b.rate_at)
    on conflict (payment_id) do update set rate_kobo_per_usd = excluded.rate_kobo_per_usd, rate_at = excluded.rate_at;
    update public.payments set processing_snapshot = coalesce(processing_snapshot, '{}'::jsonb) || '{"forced_group": "international"}' where id = o.payment_id and processing_snapshot is not null;
  else
    delete from public.club_dollar_quotes where payment_id = o.payment_id;
    update public.payments set processing_snapshot = processing_snapshot - 'forced_group' where id = o.payment_id;
  end if;
  return jsonb_build_object('ok', true, 'payment_id', o.payment_id);
end;
$$;
revoke all on function public.club_choose_dollars(uuid, boolean) from public, anon;
grant execute on function public.club_choose_dollars(uuid, boolean) to authenticated;

-- What the payment screen shows for a payment that will be, or was, charged in dollars. Empty for every other payment.
create function public.club_dollar_note(p_payment uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('dollar', jsonb_build_object('usd_cents', coalesce(
        (select a.charge_usd_cents from public.payment_attempts a where a.payment_id = p.id and a.charge_usd_cents is not null order by a.status = 'completed' desc, a.created_at desc limit 1),
        public.club_usd_cents((public.processing_line(coalesce(p.processing_snapshot, '{}'::jsonb), p.amount_minor, 'international') ->> 'total_minor')::integer, q.rate_kobo_per_usd)),
      'naira_minor', (public.processing_line(coalesce(p.processing_snapshot, '{}'::jsonb), p.amount_minor, 'international') ->> 'total_minor')::integer,
      'rate_minor', q.rate_kobo_per_usd, 'rate_date', q.rate_at))
    from public.club_dollar_quotes q join public.payments p on p.id = q.payment_id where q.payment_id = p_payment), '{}'::jsonb);
$$;
revoke all on function public.club_dollar_note(uuid) from public, anon, authenticated;

-- Fixes the dollar figure on the attempt, once, and hands it to the payment function. Empty for a naira payment.
create function public.club_dollar_attempt(p_attempt uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.payment_attempts; q public.club_dollar_quotes;
begin
  select * into a from public.payment_attempts where id = p_attempt;
  select * into q from public.club_dollar_quotes where payment_id = a.payment_id;
  if q.payment_id is null then return '{}'::jsonb; end if;
  if not public.club_dollar_ready() then raise exception 'invoice_not_payable: dollar_off' using errcode = '22023'; end if;
  update public.payment_attempts set charge_usd_cents = coalesce(charge_usd_cents, public.club_usd_cents(a.charge_minor, q.rate_kobo_per_usd)) where id = a.id returning * into a;
  return jsonb_build_object('currency', 'USD', 'charge_usd_cents', a.charge_usd_cents, 'payment_options', jsonb_build_array('card'));
end;
$$;
revoke all on function public.club_dollar_attempt(uuid) from public, anon, authenticated;

do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.prepare_payment_charge(uuid,text)', $x$then '[]'::jsonb else v_line->'methods' end);$x$, $x$then '[]'::jsonb else v_line->'methods' end) || public.club_dollar_attempt(a.id);$x$),
    ('public.get_payment_invoice(uuid)', $x$|| public.plan_refund_note(p.id);$x$, $x$|| public.plan_refund_note(p.id) || public.club_dollar_note(p.id);$x$),
    -- The provider refunds a dollar charge in dollars, which the refund sender cannot do.
    ('public.admin_claim_refund_send(uuid)', $x$  select * into a from public.refund_attempts where payment_id = p_payment_id and state = 'sending';$x$,
      $x$  if exists (select 1 from public.payment_attempts where payment_id = p_payment_id and charge_usd_cents is not null and status = 'completed') then
    raise exception 'dollar_refund_by_hand' using errcode = '22023';
  end if;
  select * into a from public.refund_attempts where payment_id = p_payment_id and state = 'sending';$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(c.was in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.was, replace(c.becomes, chr(13), ''));
  end loop;
end $do$;

-- The answer for a dollar charge must be the exact cents, in dollars. It is then handed on as the naira it stands for, with the
-- provider's figures in proportion. Anything else reaches the old check as a wrong currency, which refuses it.
alter function public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid, text, text, boolean, integer)
  rename to service_apply_flutterwave_charge_pre424;
create function public.service_apply_flutterwave_charge(
  p_tx_ref text, p_provider_ref text, p_provider_event_id text, p_amount_minor integer, p_currency text, p_flw_status text, p_flw_tx_id bigint,
  p_app_fee_minor integer default null, p_merchant_fee_minor integer default null, p_amount_settled_minor integer default null, p_requested_payment_id uuid default null,
  p_card_country text default null, p_payment_type text default null, p_is_local boolean default null, p_stampduty_minor integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.payment_attempts;
begin
  select * into a from public.payment_attempts where tx_ref = p_tx_ref and charge_usd_cents is not null;
  if a.id is not null and upper(coalesce(p_currency, '')) = 'USD' and p_amount_minor = a.charge_usd_cents then
    return public.service_apply_flutterwave_charge_pre424(p_tx_ref, p_provider_ref, p_provider_event_id, a.charge_minor, 'NGN', p_flw_status, p_flw_tx_id,
      round(p_app_fee_minor::numeric * a.charge_minor / a.charge_usd_cents)::integer, round(p_merchant_fee_minor::numeric * a.charge_minor / a.charge_usd_cents)::integer,
      round(p_amount_settled_minor::numeric * a.charge_minor / a.charge_usd_cents)::integer, p_requested_payment_id, p_card_country, p_payment_type, p_is_local, p_stampduty_minor);
  end if;
  return public.service_apply_flutterwave_charge_pre424(p_tx_ref, p_provider_ref, p_provider_event_id, p_amount_minor, case when a.id is not null then 'USD' else p_currency end, p_flw_status, p_flw_tx_id,
    p_app_fee_minor, p_merchant_fee_minor, p_amount_settled_minor, p_requested_payment_id, p_card_country, p_payment_type, p_is_local, p_stampduty_minor);
end;
$$;
revoke all on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid, text, text, boolean, integer) from public, anon, authenticated;
grant execute on function public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid, text, text, boolean, integer) to service_role;

notify pgrst, 'reload schema';
