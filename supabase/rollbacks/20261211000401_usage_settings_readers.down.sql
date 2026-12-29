-- Undo 20261211000401_usage_settings_readers.sql: the fixed numbers come back.
do $do$
declare c record;
begin
  for c in select * from (values
    ('public.consume_entitlement_pre350(uuid,text,text,jsonb,text)', $x$case v_action when 'instant_quote' then public.usage_setting('instant_quotes_per_hour', 120) else public.usage_setting('quotes_per_hour', 200) end$x$,
      $x$greatest(coalesce(nullif(v_rate -> v_action ->> 'perHour', '')::integer, 200), 1)$x$),
    ('public.consume_entitlement_pre350(uuid,text,text,jsonb,text)', $x$case v_action when 'instant_quote' then public.usage_setting('instant_quotes_per_minute', 20) else public.usage_setting('quotes_per_minute', 30) end$x$,
      $x$greatest(coalesce(nullif(v_rate -> v_action ->> 'perMinute', '')::integer, 30), 1)$x$),
    ('public.support_case_reply(text,uuid,text)', $x$interval '1 hour') >= public.usage_setting('support_replies_per_hour', 20) then$x$,
      $x$interval '1 hour') >= 20 then$x$),
    ('public.submit_support_case(text,text,uuid,text,text,text)', $x$c.opened_by_role = 'vendor'))) >= public.usage_setting('support_cases_per_day', 10) then$x$,
      $x$c.opened_by_role = 'vendor'))) >= 10 then$x$),
    ('public.wa_recovery_done(uuid)', $x$v_hours := public.usage_setting('reset_payout_lock_hours', 72);$x$,
      $x$select coalesce((select (value #>> '{}')::numeric from public.app_settings where key = 'whatsapp_reset_payout_lock_hours'), 72) into v_hours;$x$),
    ('public.request_phone_verification(text)', $x$v_hour_count >= public.usage_setting('phone_codes_per_hour', 5) or v_day_count >= public.usage_setting('phone_codes_per_day', 10)$x$,
      $x$v_hour_count >= 5 or v_day_count >= 10$x$),
    ('public.mfa_throttle_begin(text)', $x$v_failures >= public.usage_setting('second_step_failures', 5) then v_now + make_interval(mins => public.usage_setting('second_step_lock_minutes', 15))$x$,
      $x$v_failures >= 5 then v_now + interval '15 minutes'$x$),
    ('public.mfa_throttle_begin(text)', $x$v_now - make_interval(mins => public.usage_setting('second_step_lock_minutes', 15))$x$,
      $x$v_now - interval '15 minutes'$x$),
    ('public.auth_throttle_begin(text[],boolean,text[])', $x$failures + 1 >= public.usage_setting('sign_in_failures', 8)$x$,
      $x$failures + 1 >= 8$x$),
    ('public.auth_throttle_begin(text[],boolean,text[])', $x$failures + 1 >= public.usage_setting('sign_in_address_failures', 60)$x$,
      $x$failures + 1 >= 60$x$),
    ('public.auth_throttle_begin(text[],boolean,text[])', $x$if v_worst >= public.usage_setting('sign_in_captcha_after', 3) and$x$,
      $x$if v_worst >= 3 and$x$),
    ('public.auth_throttle_begin(text[],boolean,text[])', $x$v_now + make_interval(mins => public.usage_setting('sign_in_lock_minutes', 15))$x$,
      $x$v_now + interval '15 minutes'$x$),
    ('public.auth_throttle_begin(text[],boolean,text[])', $x$v_now - make_interval(mins => public.usage_setting('sign_in_lock_minutes', 15))$x$,
      $x$v_now - interval '15 minutes'$x$),
    ('public.purge_stale_push_subscriptions()', $x$make_interval(days => public.usage_setting('push_device_days', 60))$x$,
      $x$interval '60 days'$x$),
    ('public.purge_webhook_event_payloads(integer)', $x$case when p_retention_days = 30 then public.usage_setting('webhook_payload_days', 30) else greatest(p_retention_days, 1) end$x$,
      $x$greatest(p_retention_days, 1)$x$),
    ('public.whatsapp_purge_unregistered(timestamp with time zone,integer)', $x$created_at < p_now - make_interval(days => public.usage_setting('failed_job_days', 30))$x$,
      $x$created_at < p_now - interval '30 days'$x$),
    ('public.whatsapp_purge_unregistered(timestamp with time zone,integer)', $x$make_interval(days => public.usage_setting('unlinked_number_days', 90))$x$,
      $x$make_interval(days => greatest(coalesce(
    (select (value->>'days')::integer from public.app_settings where key = 'whatsapp.unregistered_retention_days'), 90), 30))$x$),
    ('public.run_message_retention()', $x$make_interval(days => public.usage_setting('message_text_days', 90))$x$,
      $x$interval '90 days'$x$),
    ('public.run_message_retention()', $x$make_interval(days => public.usage_setting('message_media_days', 30))$x$,
      $x$interval '30 days'$x$),
    ('public.service_chat_photos_to_purge(integer)', $x$a.created_at < timezone('utc', now()) - make_interval(days => public.usage_setting('chat_photo_days', 30))$x$,
      $x$a.created_at < timezone('utc', now()) - interval '30 days'$x$),
    ('public.admin_whatsapp_send_media(uuid,text,text,integer,text,text,text)', $x$timezone('utc', now()) + make_interval(days => public.usage_setting('whatsapp_media_days', 30))$x$,
      $x$timezone('utc', now()) + interval '30 days'$x$),
    ('public.admin_whatsapp_send_media(uuid,text,text,integer,text,text,text)', $x$p_byte_size > public.usage_setting('staff_file_mb', 16) * 1048576$x$,
      $x$p_byte_size > 16777216$x$),
    ('public.admin_whatsapp_send_media(uuid,text,text,integer,text,text,text)', $x$p_byte_size > public.usage_setting('staff_image_mb', 5) * 1048576$x$,
      $x$p_byte_size > 5242880$x$),
    ('public.avatar_upload_quota(text)', $x$when coalesce(v_used, 0) >= public.usage_setting('profile_photos_per_day', 3) then$x$,
      $x$when coalesce(v_used, 0) >= 3 then$x$),
    ('public.avatar_upload_quota(text)', $x$greatest(0, public.usage_setting('profile_photos_per_day', 3) - coalesce(v_used, 0))$x$,
      $x$greatest(0, 3 - coalesce(v_used, 0))$x$),
    ('public.avatar_upload_quota(text)', $x$'limit', public.usage_setting('profile_photos_per_day', 3),$x$,
      $x$'limit', 3,$x$),
    ('public.request_avatar_upload(text)', $x$'limit', public.usage_setting('profile_photos_per_day', 3)
$x$,
      $x$'limit', 3
$x$),
    ('public.request_avatar_upload(text)', $x$if coalesce(v_count, 0) >= public.usage_setting('profile_photos_per_day', 3) then$x$,
      $x$if coalesce(v_count, 0) >= 3 then$x$),
    ('public.complete_avatar_upload(uuid)', $x$v_size > public.usage_setting('profile_photo_kb', 512) * 1024$x$,
      $x$v_size > 524288$x$),
    ('public.complete_vendor_document_upload(uuid)', $x$v_size > public.usage_setting('vendor_document_mb', 2) * 1048576$x$,
      $x$v_size > 2097152$x$),
    ('public.chat_start_photo_pre353(uuid,text)', $x$a.status <> 'rejected') >= public.usage_setting('chat_photos_per_chat', 20) then$x$,
      $x$a.status <> 'rejected') >= 20 then$x$),
    ('public.chat_start_photo_pre353(uuid,text)', $x$interval '1 hour') >= public.usage_setting('chat_photos_per_hour', 10) then$x$,
      $x$interval '1 hour') >= 10 then$x$),
    ('public.create_booking_payment(uuid,text,text)', $x$v_hours := public.usage_setting('service_invoice_hours', 168);$x$,
      $x$select (value #>> '{}')::integer into v_hours
      from public.app_settings where key = 'payment.service_payment_expiry_hours';$x$),
    ('public.create_payment_invoice_pre371(text,jsonb,text)', $x$v_expiry_hours := public.usage_setting('service_invoice_hours', 168);$x$,
      $x$select (value #>> '{}')::integer into v_expiry_hours
        from public.app_settings where key = 'payment.service_payment_expiry_hours';$x$),
    ('public.create_payment_invoice_pre371(text,jsonb,text)', $x$v_expiry_hours := public.usage_setting('invoice_hours', 24);$x$,
      $x$select (value #>> '{}')::integer into v_expiry_hours
        from public.app_settings where key = 'payment.invoice_expiry_hours';$x$),
    ('public.create_payment_invoice(text,jsonb,text)', $x$v_hours := public.usage_setting('invoice_hours', 24);$x$,
      $x$select (value #>> '{}')::integer into v_hours from public.app_settings where key = 'payment.invoice_expiry_hours';$x$),
    ('public.plan_run_reminders(timestamp with time zone,integer)', $x$continue when v_pct < public.usage_setting('allowance_notice_percent', 80);$x$,
      $x$continue when v_pct < 80;$x$),
    ('public.plan_run_reminders(timestamp with time zone,integer)', $x$v_stage := case when v_days <= 0 then 0 when v_days <= public.usage_setting('plan_reminder_3_days', 1) then 1 when v_days <= public.usage_setting('plan_reminder_2_days', 3) then 3 else 7 end;$x$,
      $x$v_stage := case when v_days <= 0 then 0 when v_days = 1 then 1 when v_days <= 3 then 3 else 7 end;$x$),
    ('public.plan_run_reminders(timestamp with time zone,integer)', $x$continue when v_days > public.usage_setting('plan_reminder_1_days', 7);$x$,
      $x$continue when v_days > 7;$x$),
    ('public.plan_run_reminders(timestamp with time zone,integer)', $x$s.ends_at < p_now + make_interval(days => public.usage_setting('plan_reminder_1_days', 7) + 1)$x$,
      $x$s.ends_at < p_now + interval '8 days'$x$),
    ('public.booking_buyer_request_quote_changes(uuid,integer,text)', $x$if v_used >= public.usage_setting('price_changes_max', 3) then$x$,
      $x$if v_used >= 3 then$x$),
    ('public.buyer_reopen_after_close(uuid,boolean)', $x$timezone('utc', now()) + make_interval(hours => public.usage_setting('request_search_hours', 48))$x$,
      $x$timezone('utc', now()) + interval '48 hours'$x$),
    ('public.request_activate_waiting(uuid)', $x$'SEARCHING', timezone('utc', now()) + make_interval(hours => public.usage_setting('request_search_hours', 48))$x$,
      $x$'SEARCHING', timezone('utc', now()) + interval '48 hours'$x$),
    ('public.request_create(text,uuid,uuid,uuid,jsonb,text)', $x$'SEARCHING', timezone('utc', now()) + make_interval(hours => public.usage_setting('request_search_hours', 48))$x$,
      $x$'SEARCHING', timezone('utc', now()) + interval '48 hours'$x$),
    ('public.create_whatsapp_claim_token(uuid,text,uuid)', $x$public.usage_setting('claim_link_days', 7)$x$,
      $x$greatest(coalesce(
    (select (value->>'days')::integer from public.app_settings where key = 'whatsapp.claim_link_days'), 7), 1)$x$),
    ('public.whatsapp_run_account_reminders(timestamp with time zone,integer)', $x$r.anchor <= p_now - make_interval(hours => public.usage_setting('account_reminder_2_hours', 72))$x$,
      $x$r.anchor <= p_now - interval '72 hours'$x$),
    ('public.whatsapp_run_account_reminders(timestamp with time zone,integer)', $x$i.account_reminder_anchor <= p_now - make_interval(hours => public.usage_setting('account_reminder_2_hours', 72))$x$,
      $x$i.account_reminder_anchor <= p_now - interval '72 hours'$x$),
    ('public.whatsapp_run_account_reminders(timestamp with time zone,integer)', $x$i.account_reminder_anchor <= p_now - make_interval(hours => public.usage_setting('account_reminder_1_hours', 24))$x$,
      $x$i.account_reminder_anchor <= p_now - interval '24 hours'$x$),
    ('public.request_waiting_deadline()', $x$public.usage_setting('waiting_request_days', 7)$x$,
      $x$greatest(coalesce(
    (select (value->>'days')::integer from public.app_settings where key = 'requests.waiting_expiry_days'), 7), 1)$x$),
    ('public.booking_vendor_send_job_quote(uuid,integer,jsonb,text)', $x$  if v_total < public.usage_setting('min_vendor_price', 10000) or v_total > 2000000000 then$x$,
      $x$  if v_total > 2000000000 then$x$),
    ('public.report_chat_mistake(uuid,text,uuid,text)', $x$interval '1 hour') >= public.usage_setting('mistake_reports_per_hour', 10) then$x$,
      $x$interval '1 hour') >= 10 then$x$),
    ('public.conversation_report_abuse(uuid,text,uuid,text)', $x$interval '1 hour') >= public.usage_setting('chat_reports_per_hour', 5) then$x$,
      $x$interval '1 hour') >= 5 then$x$),
    ('public.conversation_relay_rate_ok(uuid)', $x$v_count < public.usage_setting('chat_messages_per_hour', 60)$x$,
      $x$v_count < 60$x$),
    ('public.public_prices()', $x$'extra_chat_message_minor', public.entitlement_credit_cost('relay_message'),
    'landing_example_minor', public.usage_setting('landing_example_budget', 15000000))$x$,
      $x$'extra_chat_message_minor', public.entitlement_credit_cost('relay_message'))$x$)
  ) as x(fn, was, becomes) loop
    perform public.migration_patch('401 down', c.fn, array[c.was, c.becomes], 'skip');
  end loop;
end $do$;

alter table public.vendor_documents drop constraint if exists vendor_documents_bytes_check;
alter table public.vendor_documents add constraint vendor_documents_bytes_check check (bytes > 0 and bytes <= 2097152) not valid;

CREATE OR REPLACE FUNCTION public.entitlement_credit_cost(p_action text)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_costs jsonb;
  v_val integer;
begin
  -- An extra buyer request costs what the Pricing page says.
  if p_action = 'create_request' then
    return coalesce(public.price_of('buyer_extra_request'), 0);
  end if;
  select value into v_costs from public.app_settings where key = 'entitlement_credit_costs';
  v_val := nullif(v_costs ->> p_action, '')::integer;
  return greatest(coalesce(v_val, 0), 0);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.request_outreach_settings()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(
    (select value from public.app_settings where key = 'request.outreach'),
    jsonb_build_object(
      'wave1Size', 3,
      'wave2Size', 3,
      'wave2DelayMinutes', 30,
      'dailyLeadCap', 20,
      'secondWaveMinReplies', 1,
      'widenNeighbourAreas', true
    )
  );
$function$
;

-- Run last of all: every later migration and rollback uses these.
drop function if exists public.migration_patch(text, text, text[], text);
drop function if exists public.migration_pattern(text);
drop table if exists public.migration_notes;

notify pgrst, 'reload schema';
