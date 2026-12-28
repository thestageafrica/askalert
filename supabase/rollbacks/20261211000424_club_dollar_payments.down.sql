-- Down for 20261211000424_club_dollar_payments.sql
drop function if exists public.service_apply_flutterwave_charge(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid, text, text, boolean, integer);
alter function public.service_apply_flutterwave_charge_pre424(text, text, text, integer, text, text, bigint, integer, integer, integer, uuid, text, text, boolean, integer) rename to service_apply_flutterwave_charge;
do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.prepare_payment_charge(uuid,text)', $x$then '[]'::jsonb else v_line->'methods' end) || public.club_dollar_attempt(a.id);$x$, $x$then '[]'::jsonb else v_line->'methods' end);$x$),
    ('public.get_payment_invoice(uuid)', $x$|| public.plan_refund_note(p.id) || public.club_dollar_note(p.id);$x$, $x$|| public.plan_refund_note(p.id);$x$),
    ('public.admin_claim_refund_send(uuid)', $x$  if exists (select 1 from public.payment_attempts where payment_id = p_payment_id and charge_usd_cents is not null and status = 'completed') then
    raise exception 'dollar_refund_by_hand' using errcode = '22023';
  end if;
  select * into a from public.refund_attempts where payment_id = p_payment_id and state = 'sending';$x$, $x$  select * into a from public.refund_attempts where payment_id = p_payment_id and state = 'sending';$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(replace(c.was, chr(13), '') in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, replace(c.was, chr(13), ''), replace(c.becomes, chr(13), ''));
  end loop;
end $do$;
drop function if exists public.club_dollar_attempt(uuid);
drop function if exists public.club_dollar_note(uuid);
drop function if exists public.club_choose_dollars(uuid, boolean);
drop function if exists public.club_dollar_quote(uuid);
drop function if exists public.club_usd_cents(integer, integer);
alter table public.payment_attempts drop column if exists charge_usd_cents;
drop table if exists public.club_dollar_quotes;
drop function if exists public.club_dollar_ready();
drop trigger if exists club_dollar_switch_guard on public.feature_switches;
drop function if exists public.club_dollar_switch_guard();
delete from public.price_settings where key = 'club_dollar_rate_days';
delete from public.feature_switches where key = 'club_dollar_payments';

notify pgrst, 'reload schema';
