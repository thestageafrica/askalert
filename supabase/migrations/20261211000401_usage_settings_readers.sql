-- Server code reads each number from price_settings when it charges or checks. Same figures as before. The changes are made
-- to the functions as they are now. One that no longer reads as expected keeps its fixed number, and a row in migration_notes
-- says which (never seen in a test database). Run docs/PREFLIGHT_PENDING_MIGRATIONS.sql before the push to know beforehand.
-- Down: supabase/rollbacks/20261211000401_usage_settings_readers.down.sql

-- How every migration from here on changes part of an existing function. The search text and the function are compared without
-- line-ending or spacing differences, because a checkout on Windows gives a migration other line endings than the database has.
-- All the changes to one function are made together or not at all. New text that is already there is left as it is.
-- When the search text is not there: 'stop' fails the migration, and 'skip' leaves the function alone and writes a row in
-- migration_notes. After a push: select * from public.migration_notes;
create table public.migration_notes (
  id bigint generated always as identity primary key,
  migration text not null,
  function_name text not null,
  note text not null,
  created_at timestamptz not null default now()
);
alter table public.migration_notes enable row level security;
revoke all on public.migration_notes from public, anon, authenticated;
grant select on public.migration_notes to service_role;
create policy migration_notes_service on public.migration_notes for select to service_role using (true);

-- The text as a pattern in which any run of spaces and line breaks matches any other.
create function public.migration_pattern(p_text text)
returns text language sql immutable set search_path = public as $$
  select regexp_replace(regexp_replace(btrim(p_text, E' \t\r\n'), '([^\w\s])', '\\\1', 'g'), '\s+', '\\s+', 'g');
$$;
revoke all on function public.migration_pattern(text) from public, anon, authenticated, service_role;

create function public.migration_patch(p_migration text, p_fn text, p_pairs text[], p_on_miss text default 'stop')
returns boolean language plpgsql set search_path = public as $$
declare
  v_fn regprocedure := to_regprocedure(p_fn);
  v_pairs text[] := array(select replace(t.x, chr(13), '') from unnest(p_pairs) with ordinality as t(x, n) order by t.n);
  v_def text; v_was text; v_new text; v_changed boolean := false; v_note text;
begin
  -- Only a migration runs this. The app's own connection never may, whatever is granted.
  if session_user = 'authenticator' then raise exception 'permission_denied' using errcode = '42501'; end if;
  if v_fn is null then
    v_note := 'not in this database';
  else
    v_def := replace(pg_get_functiondef(v_fn), chr(13), '');
    for i in 1 .. cardinality(v_pairs) / 2 loop
      v_was := v_pairs[2 * i - 1];
      v_new := v_pairs[2 * i];
      raise debug 'migration_patch %', jsonb_build_array(p_migration, p_fn, v_was, v_new);
      if v_new <> '' and v_def ~ public.migration_pattern(v_new)
         and (v_was ~ '\S' and v_new ~ public.migration_pattern(v_was) or v_def !~ public.migration_pattern(v_was)) then
        continue;
      elsif position(v_was in v_def) > 0 then
        v_def := replace(v_def, v_was, v_new);
      elsif v_def ~ public.migration_pattern(v_was) then
        -- Same words, other spacing: the space around the old text stays, so a comment line above it stays a line of its own.
        if v_was ~ '^\s' then v_new := ltrim(v_new, E' \t\n'); end if;
        if v_was ~ '\s$' then v_new := rtrim(v_new, E' \t\n'); end if;
        v_def := regexp_replace(v_def, public.migration_pattern(v_was), replace(v_new, '\', '\\'), 'g');
      else
        v_note := 'search text ' || i || ' of ' || cardinality(v_pairs) / 2 || ' not found';
        exit;
      end if;
      v_changed := true;
    end loop;
    if v_note is null and v_changed then
      begin
        execute v_def;
      exception when others then
        if p_on_miss <> 'skip' then raise; end if;
        v_note := 'the changed function was refused, code ' || sqlstate;
      end;
    end if;
  end if;
  if v_note is null then return true; end if;
  if p_on_miss <> 'skip' then
    raise exception 'migration %: % did not match (%)', p_migration, p_fn, v_note using hint = 'Run docs/PREFLIGHT_PENDING_MIGRATIONS.sql.';
  end if;
  insert into public.migration_notes (migration, function_name, note) values (p_migration, p_fn, v_note);
  raise notice 'migration %: % left as it was (%)', p_migration, p_fn, v_note;
  return false;
end;
$$;
revoke all on function public.migration_patch(text, text, text[], text) from public, anon, authenticated, service_role;

create or replace function public.entitlement_credit_cost(p_action text)
returns integer language sql stable security definer set search_path = public as $$
  select greatest(case p_action
    when 'create_request' then public.usage_setting('buyer_extra_request', 0)
    when 'relay_message' then public.usage_setting('extra_chat_message', 5)
    when 'ai_call' then public.usage_setting('cost_ai_call', 10)
    when 'assist_suggestion' then public.usage_setting('cost_assist_suggestion', 10)
    when 'autopilot_session' then public.usage_setting('cost_autopilot_session', 50)
    when 'stt_minute' then public.usage_setting('cost_stt_minute', 8)
    when 'contact_vendors' then public.usage_setting('cost_contact_vendors', 0)
    when 'whatsapp_lead_alert' then public.usage_setting('cost_whatsapp_lead_alert', 10)
    when 'send_whatsapp_service' then public.usage_setting('cost_whatsapp_service', 15)
    when 'send_whatsapp_template' then public.usage_setting('cost_whatsapp_template', 20)
    else 0 end, 0);
$$;

create or replace function public.request_outreach_settings()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.app_settings where key = 'request.outreach'), jsonb_build_object('secondWaveMinReplies', 1, 'widenNeighbourAreas', true))
    || jsonb_build_object('wave1Size', public.usage_setting('outreach_wave_1', 3), 'wave2Size', public.usage_setting('outreach_wave_2', 3),
         'wave2DelayMinutes', public.usage_setting('outreach_wait_minutes', 30), 'dailyLeadCap', public.usage_setting('leads_per_vendor_day', 20));
$$;

alter table public.vendor_documents drop constraint if exists vendor_documents_bytes_check;
alter table public.vendor_documents add constraint vendor_documents_bytes_check check (bytes > 0 and bytes <= 5242880) not valid;

do $do$
declare c record;
begin
  -- All the numbers of one function change together.
  for c in select v.fn, array_agg(array[v.was, v.becomes] order by v.n) as pairs from (select x.*, row_number() over () as n from (values
    ('public.public_prices()', $x$'extra_chat_message_minor', public.entitlement_credit_cost('relay_message'))$x$,
      $x$'extra_chat_message_minor', public.entitlement_credit_cost('relay_message'),
    'landing_example_minor', public.usage_setting('landing_example_budget', 15000000))$x$),
    ('public.conversation_relay_rate_ok(uuid)', $x$v_count < 60$x$,
      $x$v_count < public.usage_setting('chat_messages_per_hour', 60)$x$),
    ('public.conversation_report_abuse(uuid,text,uuid,text)', $x$interval '1 hour') >= 5 then$x$,
      $x$interval '1 hour') >= public.usage_setting('chat_reports_per_hour', 5) then$x$),
    ('public.report_chat_mistake(uuid,text,uuid,text)', $x$interval '1 hour') >= 10 then$x$,
      $x$interval '1 hour') >= public.usage_setting('mistake_reports_per_hour', 10) then$x$),
    ('public.booking_vendor_send_job_quote(uuid,integer,jsonb,text)', $x$  if v_total > 2000000000 then$x$,
      $x$  if v_total < public.usage_setting('min_vendor_price', 10000) or v_total > 2000000000 then$x$),
    ('public.request_waiting_deadline()', $x$greatest(coalesce(
    (select (value->>'days')::integer from public.app_settings where key = 'requests.waiting_expiry_days'), 7), 1)$x$,
      $x$public.usage_setting('waiting_request_days', 7)$x$),
    ('public.whatsapp_run_account_reminders(timestamp with time zone,integer)', $x$i.account_reminder_anchor <= p_now - interval '24 hours'$x$,
      $x$i.account_reminder_anchor <= p_now - make_interval(hours => public.usage_setting('account_reminder_1_hours', 24))$x$),
    ('public.whatsapp_run_account_reminders(timestamp with time zone,integer)', $x$i.account_reminder_anchor <= p_now - interval '72 hours'$x$,
      $x$i.account_reminder_anchor <= p_now - make_interval(hours => public.usage_setting('account_reminder_2_hours', 72))$x$),
    ('public.whatsapp_run_account_reminders(timestamp with time zone,integer)', $x$r.anchor <= p_now - interval '72 hours'$x$,
      $x$r.anchor <= p_now - make_interval(hours => public.usage_setting('account_reminder_2_hours', 72))$x$),
    ('public.create_whatsapp_claim_token(uuid,text,uuid)', $x$greatest(coalesce(
    (select (value->>'days')::integer from public.app_settings where key = 'whatsapp.claim_link_days'), 7), 1)$x$,
      $x$public.usage_setting('claim_link_days', 7)$x$),
    ('public.request_create(text,uuid,uuid,uuid,jsonb,text)', $x$'SEARCHING', timezone('utc', now()) + interval '48 hours'$x$,
      $x$'SEARCHING', timezone('utc', now()) + make_interval(hours => public.usage_setting('request_search_hours', 48))$x$),
    ('public.request_activate_waiting(uuid)', $x$'SEARCHING', timezone('utc', now()) + interval '48 hours'$x$,
      $x$'SEARCHING', timezone('utc', now()) + make_interval(hours => public.usage_setting('request_search_hours', 48))$x$),
    ('public.buyer_reopen_after_close(uuid,boolean)', $x$timezone('utc', now()) + interval '48 hours'$x$,
      $x$timezone('utc', now()) + make_interval(hours => public.usage_setting('request_search_hours', 48))$x$),
    ('public.booking_buyer_request_quote_changes(uuid,integer,text)', $x$if v_used >= 3 then$x$,
      $x$if v_used >= public.usage_setting('price_changes_max', 3) then$x$),
    ('public.plan_run_reminders(timestamp with time zone,integer)', $x$s.ends_at < p_now + interval '8 days'$x$,
      $x$s.ends_at < p_now + make_interval(days => public.usage_setting('plan_reminder_1_days', 7) + 1)$x$),
    ('public.plan_run_reminders(timestamp with time zone,integer)', $x$continue when v_days > 7;$x$,
      $x$continue when v_days > public.usage_setting('plan_reminder_1_days', 7);$x$),
    ('public.plan_run_reminders(timestamp with time zone,integer)', $x$v_stage := case when v_days <= 0 then 0 when v_days = 1 then 1 when v_days <= 3 then 3 else 7 end;$x$,
      $x$v_stage := case when v_days <= 0 then 0 when v_days <= public.usage_setting('plan_reminder_3_days', 1) then 1 when v_days <= public.usage_setting('plan_reminder_2_days', 3) then 3 else 7 end;$x$),
    ('public.plan_run_reminders(timestamp with time zone,integer)', $x$continue when v_pct < 80;$x$,
      $x$continue when v_pct < public.usage_setting('allowance_notice_percent', 80);$x$),
    ('public.create_payment_invoice(text,jsonb,text)', $x$select (value #>> '{}')::integer into v_hours from public.app_settings where key = 'payment.invoice_expiry_hours';$x$,
      $x$v_hours := public.usage_setting('invoice_hours', 24);$x$),
    ('public.create_payment_invoice_pre371(text,jsonb,text)', $x$select (value #>> '{}')::integer into v_expiry_hours
        from public.app_settings where key = 'payment.invoice_expiry_hours';$x$,
      $x$v_expiry_hours := public.usage_setting('invoice_hours', 24);$x$),
    ('public.create_payment_invoice_pre371(text,jsonb,text)', $x$select (value #>> '{}')::integer into v_expiry_hours
        from public.app_settings where key = 'payment.service_payment_expiry_hours';$x$,
      $x$v_expiry_hours := public.usage_setting('service_invoice_hours', 168);$x$),
    ('public.create_booking_payment(uuid,text,text)', $x$select (value #>> '{}')::integer into v_hours
      from public.app_settings where key = 'payment.service_payment_expiry_hours';$x$,
      $x$v_hours := public.usage_setting('service_invoice_hours', 168);$x$),
    ('public.chat_start_photo_pre353(uuid,text)', $x$interval '1 hour') >= 10 then$x$,
      $x$interval '1 hour') >= public.usage_setting('chat_photos_per_hour', 10) then$x$),
    ('public.chat_start_photo_pre353(uuid,text)', $x$a.status <> 'rejected') >= 20 then$x$,
      $x$a.status <> 'rejected') >= public.usage_setting('chat_photos_per_chat', 20) then$x$),
    ('public.complete_vendor_document_upload(uuid)', $x$v_size > 2097152$x$,
      $x$v_size > public.usage_setting('vendor_document_mb', 2) * 1048576$x$),
    ('public.complete_avatar_upload(uuid)', $x$v_size > 524288$x$,
      $x$v_size > public.usage_setting('profile_photo_kb', 512) * 1024$x$),
    ('public.request_avatar_upload(text)', $x$if coalesce(v_count, 0) >= 3 then$x$,
      $x$if coalesce(v_count, 0) >= public.usage_setting('profile_photos_per_day', 3) then$x$),
    ('public.request_avatar_upload(text)', $x$'limit', 3
$x$,
      $x$'limit', public.usage_setting('profile_photos_per_day', 3)
$x$),
    ('public.avatar_upload_quota(text)', $x$'limit', 3,$x$,
      $x$'limit', public.usage_setting('profile_photos_per_day', 3),$x$),
    ('public.avatar_upload_quota(text)', $x$greatest(0, 3 - coalesce(v_used, 0))$x$,
      $x$greatest(0, public.usage_setting('profile_photos_per_day', 3) - coalesce(v_used, 0))$x$),
    ('public.avatar_upload_quota(text)', $x$when coalesce(v_used, 0) >= 3 then$x$,
      $x$when coalesce(v_used, 0) >= public.usage_setting('profile_photos_per_day', 3) then$x$),
    ('public.admin_whatsapp_send_media(uuid,text,text,integer,text,text,text)', $x$p_byte_size > 5242880$x$,
      $x$p_byte_size > public.usage_setting('staff_image_mb', 5) * 1048576$x$),
    ('public.admin_whatsapp_send_media(uuid,text,text,integer,text,text,text)', $x$p_byte_size > 16777216$x$,
      $x$p_byte_size > public.usage_setting('staff_file_mb', 16) * 1048576$x$),
    ('public.admin_whatsapp_send_media(uuid,text,text,integer,text,text,text)', $x$timezone('utc', now()) + interval '30 days'$x$,
      $x$timezone('utc', now()) + make_interval(days => public.usage_setting('whatsapp_media_days', 30))$x$),
    ('public.service_chat_photos_to_purge(integer)', $x$a.created_at < timezone('utc', now()) - interval '30 days'$x$,
      $x$a.created_at < timezone('utc', now()) - make_interval(days => public.usage_setting('chat_photo_days', 30))$x$),
    ('public.run_message_retention()', $x$interval '30 days'$x$,
      $x$make_interval(days => public.usage_setting('message_media_days', 30))$x$),
    ('public.run_message_retention()', $x$interval '90 days'$x$,
      $x$make_interval(days => public.usage_setting('message_text_days', 90))$x$),
    ('public.whatsapp_purge_unregistered(timestamp with time zone,integer)', $x$make_interval(days => greatest(coalesce(
    (select (value->>'days')::integer from public.app_settings where key = 'whatsapp.unregistered_retention_days'), 90), 30))$x$,
      $x$make_interval(days => public.usage_setting('unlinked_number_days', 90))$x$),
    ('public.whatsapp_purge_unregistered(timestamp with time zone,integer)', $x$created_at < p_now - interval '30 days'$x$,
      $x$created_at < p_now - make_interval(days => public.usage_setting('failed_job_days', 30))$x$),
    ('public.purge_webhook_event_payloads(integer)', $x$greatest(p_retention_days, 1)$x$,
      $x$case when p_retention_days = 30 then public.usage_setting('webhook_payload_days', 30) else greatest(p_retention_days, 1) end$x$),
    ('public.purge_stale_push_subscriptions()', $x$interval '60 days'$x$,
      $x$make_interval(days => public.usage_setting('push_device_days', 60))$x$),
    ('public.auth_throttle_begin(text[],boolean,text[])', $x$v_now - interval '15 minutes'$x$,
      $x$v_now - make_interval(mins => public.usage_setting('sign_in_lock_minutes', 15))$x$),
    ('public.auth_throttle_begin(text[],boolean,text[])', $x$v_now + interval '15 minutes'$x$,
      $x$v_now + make_interval(mins => public.usage_setting('sign_in_lock_minutes', 15))$x$),
    ('public.auth_throttle_begin(text[],boolean,text[])', $x$if v_worst >= 3 and$x$,
      $x$if v_worst >= public.usage_setting('sign_in_captcha_after', 3) and$x$),
    ('public.auth_throttle_begin(text[],boolean,text[])', $x$failures + 1 >= 60$x$,
      $x$failures + 1 >= public.usage_setting('sign_in_address_failures', 60)$x$),
    ('public.auth_throttle_begin(text[],boolean,text[])', $x$failures + 1 >= 8$x$,
      $x$failures + 1 >= public.usage_setting('sign_in_failures', 8)$x$),
    ('public.mfa_throttle_begin(text)', $x$v_now - interval '15 minutes'$x$,
      $x$v_now - make_interval(mins => public.usage_setting('second_step_lock_minutes', 15))$x$),
    ('public.mfa_throttle_begin(text)', $x$v_failures >= 5 then v_now + interval '15 minutes'$x$,
      $x$v_failures >= public.usage_setting('second_step_failures', 5) then v_now + make_interval(mins => public.usage_setting('second_step_lock_minutes', 15))$x$),
    ('public.request_phone_verification(text)', $x$v_hour_count >= 5 or v_day_count >= 10$x$,
      $x$v_hour_count >= public.usage_setting('phone_codes_per_hour', 5) or v_day_count >= public.usage_setting('phone_codes_per_day', 10)$x$),
    ('public.wa_recovery_done(uuid)', $x$select coalesce((select (value #>> '{}')::numeric from public.app_settings where key = 'whatsapp_reset_payout_lock_hours'), 72) into v_hours;$x$,
      $x$v_hours := public.usage_setting('reset_payout_lock_hours', 72);$x$),
    ('public.submit_support_case(text,text,uuid,text,text,text)', $x$c.opened_by_role = 'vendor'))) >= 10 then$x$,
      $x$c.opened_by_role = 'vendor'))) >= public.usage_setting('support_cases_per_day', 10) then$x$),
    ('public.support_case_reply(text,uuid,text)', $x$interval '1 hour') >= 20 then$x$,
      $x$interval '1 hour') >= public.usage_setting('support_replies_per_hour', 20) then$x$),
    ('public.consume_entitlement_pre350(uuid,text,text,jsonb,text)', $x$greatest(coalesce(nullif(v_rate -> v_action ->> 'perMinute', '')::integer, 30), 1)$x$,
      $x$case v_action when 'instant_quote' then public.usage_setting('instant_quotes_per_minute', 20) else public.usage_setting('quotes_per_minute', 30) end$x$),
    ('public.consume_entitlement_pre350(uuid,text,text,jsonb,text)', $x$greatest(coalesce(nullif(v_rate -> v_action ->> 'perHour', '')::integer, 200), 1)$x$,
      $x$case v_action when 'instant_quote' then public.usage_setting('instant_quotes_per_hour', 120) else public.usage_setting('quotes_per_hour', 200) end$x$)
  ) as x(fn, was, becomes)) v group by v.fn order by min(v.n) loop
    perform public.migration_patch('401', c.fn, c.pairs, 'skip');
  end loop;
end $do$;

notify pgrst, 'reload schema';
