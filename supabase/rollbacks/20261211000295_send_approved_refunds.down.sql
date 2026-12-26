-- Down for migration 295. Refund attempt history is dropped; refunds rows are untouched.
do $do$ begin
  perform cron.unschedule('askalert-check-refunds');
exception when others then null;
end $do$;

drop function if exists public.refund_status_check_kick();
drop function if exists public.admin_set_refund_settings(boolean, integer, text);
drop function if exists public.admin_refund_queue();
drop function if exists public.admin_mark_refunded_manually(uuid, text, text);
drop function if exists public.admin_release_unsent_refund(uuid, text);
drop function if exists public.service_refunds_to_check();
drop function if exists public.service_refund_attempt_by_provider(text);
drop function if exists public.service_refund_checked(uuid, boolean);
drop function if exists public.service_refund_provider_status(uuid, text, text);
drop function if exists public.service_refund_send_failed(uuid, text);
drop function if exists public.admin_refund_attempt(uuid);
drop function if exists public.admin_claim_refund_send(uuid);
drop function if exists public.refund_attempt_confirm(uuid, text);
drop function if exists public.refund_attempt_json(public.refund_attempts);
drop function if exists public.refund_status_is_paid(text);

do $do$
declare
  t record;
begin
  for t in select * from (values ('public.service_complete_refund(uuid, text)'), ('public.service_complete_refund_pre272(uuid, text)')) as x(fn)
  loop
    execute replace(pg_get_functiondef(t.fn::regprocedure), ' and coalesce(current_setting(''askalert.refund_one_notice''::text, true), '''') <> ''1''', '');
    execute replace(pg_get_functiondef(t.fn::regprocedure), ' and coalesce(current_setting(''askalert.refund_one_notice'', true), '''') <> ''1''', '');
  end loop;
end $do$;

update public.notification_templates set title_tmpl = 'Refund issued',
  body_tmpl = 'A refund of {{amount}} is on its way. Reference: {{reference}}.' where event_key = 'payment.refund';
update public.notification_templates set title_tmpl = 'Your inspection fee was refunded',
  body_tmpl = 'We checked with both sides about the visit. AskAlert refunded {{amount}} to you.' where event_key = 'visit_resolved_refund_buyer';
update public.notification_templates set title_tmpl = 'Part of your inspection fee was refunded',
  body_tmpl = 'We checked with both sides about the visit. AskAlert refunded {{amount}} to you.' where event_key = 'visit_resolved_part_buyer';

create or replace function public.refunds_apply_processing_policy()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_policy text;
begin
  if new.covers = 'price' and new.status <> 'failed' then
    select p.processing_snapshot->'refund_policy'->>public.processing_refund_reason(new.reason_code)
      into v_policy from public.payments p where p.id = new.payment_id;
    if v_policy = 'always' then
      perform public.add_processing_fee_refund(new.payment_id, new.amount_minor, new.reason_code, new.created_by);
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.get_refund_rules(p_payment_id uuid default null, p_quote_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  -- The older function checks who is asking.
  v jsonb := public.get_refund_rules_pre272(p_payment_id, p_quote_id);
  v_snapshot jsonb;
  v_rates public.rate_settings;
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
    v := jsonb_set(v, '{rules}', (v->'rules') || to_jsonb(public.processing_refund_sentence(v_snapshot->'refund_policy')));
  end if;
  return v;
end;
$$;

drop table if exists public.refund_attempts;
drop table if exists public.refund_send_settings;
