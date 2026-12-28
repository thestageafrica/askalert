-- Undo 20261211000396_plan_refunds.sql. Refunds already made stay; a refunded plan reads as ended by staff.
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
    if position(c.becomes in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.becomes, c.was);
  end loop;
end $do$;
drop function if exists public.plan_refund_totals(timestamptz, timestamptz);
drop function if exists public.plan_refund_note(uuid);
drop function if exists public.service_complete_plan_refund(uuid, text);
drop function if exists public.admin_decide_plan_refund(uuid, text, text);
drop function if exists public.admin_refund_plan(uuid, boolean, text);
drop function if exists public.plan_refund_approve(uuid, text);
drop function if exists public.admin_plan_refund_check(uuid);
drop function if exists public.plan_refund_facts(uuid);
drop function if exists public.payment_is_plan(uuid);
alter table public.refund_requests drop column if exists goodwill;
alter table public.refund_requests drop column if exists requested_by;
update public.subscriptions set status = 'ended_by_staff' where status = 'refunded';
alter table public.subscriptions drop constraint if exists subscriptions_status_check;
alter table public.subscriptions add constraint subscriptions_status_check
  check (status in ('active', 'expired', 'cancelled', 'upgraded', 'ended_by_staff', 'scheduled'));
delete from public.plan_settings where key in ('refund_window_hours', 'refund_only_unused', 'refund_not_upgrades', 'refund_return_fee');
notify pgrst, 'reload schema';
