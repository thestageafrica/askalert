-- Rollback of migration 292. The reason becomes selectable again, as before.
drop function if exists public.vendor_list_earnings();
alter function public.vendor_list_earnings_pre292() rename to vendor_list_earnings;
revoke all on function public.vendor_list_earnings() from public, anon;
grant execute on function public.vendor_list_earnings() to authenticated, service_role;

drop function if exists public.admin_mark_payout_paid_manually(uuid, text, text, integer, text, text);
alter function public.admin_mark_payout_paid_manually_pre292(uuid, text, text, integer, text) rename to admin_mark_payout_paid_manually;
revoke all on function public.admin_mark_payout_paid_manually(uuid, text, text, integer, text) from public, anon;
grant execute on function public.admin_mark_payout_paid_manually(uuid, text, text, integer, text) to authenticated, service_role;

do $do$
declare
  v_def text := pg_get_functiondef('public.vendor_event_email_facts(uuid)'::regprocedure);
  v_new text := regexp_replace(v_def, E'\\s*\\|\\| jsonb_strip_nulls\\(jsonb_build_object\\(''payoutFeeOriginalMinor''[^;]*;', ';');
begin
  if v_new = v_def then raise exception 'vendor_event_email_facts did not match'; end if;
  execute v_new;
end $do$;

drop trigger if exists payouts_keep_table_fee on public.payouts;
drop function if exists public.payouts_keep_table_fee();
grant select (fee_override_reason) on public.payouts to authenticated;

create or replace function public.payout_notice_fee_line()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  p public.payouts;
  v_gross integer;
  v_fee integer;
begin
  if new.dedupe_key ~ '^payout_(processing|paid):[0-9a-f-]{36}$' then
    select * into p from public.payouts where id = split_part(new.dedupe_key, ':', 2)::uuid;
    v_fee := p.payout_fee_minor + p.stamp_duty_minor;
    v_gross := p.amount_minor + p.carried_in_minor;
    if v_fee > 0 or p.carried_in_minor > 0 then
      new.body := replace(new.body, public.format_naira_minor(p.amount_minor), public.format_naira_minor(v_gross))
        || ' Payout fee: ' || public.format_naira_minor(v_fee) || ', the cost of sending money to your bank. You receive '
        || public.format_naira_minor(v_gross - v_fee) || '.';
      new.data := coalesce(new.data, '{}'::jsonb) || jsonb_build_object(
        'amount', public.format_naira_minor(v_gross - v_fee), 'amount_minor', v_gross - v_fee,
        'payout_gross_minor', v_gross, 'payout_fee_minor', v_fee);
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.admin_payout_handling(p_ids uuid[])
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_object_agg(o.id, jsonb_build_object(
             'method', o.handled_method,
             'handled_by', case when o.handled_by is null then null else coalesce(nullif(p.display_name, ''), 'Admin') end,
             'scheduled', o.handled_by_schedule,
             'handled_at', o.handled_at,
             'bank_reference', o.manual_reference))
      from public.payouts o
      left join public.profiles p on p.id = o.handled_by
     -- A payout waiting again after a refused transfer has not been handled yet.
     where o.id = any(p_ids) and o.status in ('processing', 'paid', 'failed')), '{}'::jsonb);
end;
$$;

alter table public.payouts drop column if exists fee_table_minor, drop column if exists fee_vendor_message;
