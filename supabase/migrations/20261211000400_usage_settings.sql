-- Usage costs and limits: every price, cost, cap and retention period that lived in code or in a raw setting joins
-- price_settings, so a super admin can change it with a reason, inside bounds, with a history and an undo. Each starts at
-- the value in use, so nothing changes today. A change is for later charges and checks only: a ledger row, a receipt and a
-- running plan hold their own figures. Down: supabase/rollbacks/20261211000400_usage_settings.down.sql

alter table public.price_settings
  add column if not exists grp text,
  add column if not exists unit text not null default 'naira' check (unit in ('naira', 'count', 'percent', 'mb', 'kb', 'seconds', 'minutes', 'hours', 'days')),
  add column if not exists label text,
  -- The app may read it, to show the same number the server checks.
  add column if not exists app_reads boolean not null default false,
  -- Storage buckets whose file size limit follows this setting.
  add column if not exists buckets text[],
  -- Shown on Pricing and plans too.
  add column if not exists on_pricing boolean not null default false;

update public.price_settings p set grp = v.grp, label = v.label, on_pricing = true, app_reads = v.app
  from (values ('buyer_extra_request', 'leads', 'Extra buyer request after the allowance', true), ('lead_everyday', 'leads', 'Vendor lead: everyday services', false),
    ('lead_home_trades', 'leads', 'Vendor lead: home trades', false), ('lead_larger_jobs', 'leads', 'Vendor lead: larger jobs', false),
    ('welcome_credit', 'credit', 'Welcome credit for a new vendor', false)) as v(key, grp, label, app)
 where p.key = v.key;

-- The number in use today, when it is a whole number inside the bounds.
create or replace function public.setting_seed(p_text text, p_default integer, p_min integer, p_max integer)
returns integer language sql immutable set search_path = public as $$
  select case when btrim(coalesce(p_text, '')) ~ '^\d{1,9}$' then least(greatest(btrim(p_text)::integer, p_min), p_max) else p_default end;
$$;
revoke all on function public.setting_seed(text, integer, integer, integer) from public, anon, authenticated;

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label, app_reads, buckets) values
  ('extra_chat_message', public.setting_seed((select value ->> 'relay_message' from public.app_settings where key = 'entitlement_credit_costs'), 5, 0, 100000), 0, 100000, 'chat', 'naira', 'Extra chat message after the allowance', true, null),
  ('chat_messages_per_hour', 60, 5, 1000, 'chat', 'count', 'Chat messages one person can send in an hour', false, null),
  ('chat_reports_per_hour', 5, 1, 100, 'chat', 'count', 'Chat reports one person can send in an hour', false, null),
  ('mistake_reports_per_hour', 10, 1, 100, 'chat', 'count', '“This was a mistake” reports in an hour', false, null),
  ('min_vendor_price', 10000, 100, 1000000, 'leads', 'naira', 'Lowest price a vendor can quote', true, null),
  ('landing_example_budget', 15000000, 1000000, 1000000000, 'leads', 'naira', 'Example budget in the pictures on the landing page', false, null),
  ('waiting_request_days', public.setting_seed((select value ->> 'days' from public.app_settings where key = 'requests.waiting_expiry_days'), 7, 1, 60), 1, 60, 'leads', 'days', 'A request waits this long for an account', true, null),
  ('account_reminder_1_hours', 24, 1, 336, 'leads', 'hours', 'First account reminder on WhatsApp after', false, null),
  ('account_reminder_2_hours', 72, 2, 720, 'leads', 'hours', 'Second account reminder on WhatsApp after', false, null),
  ('claim_link_days', public.setting_seed((select value ->> 'days' from public.app_settings where key = 'whatsapp.claim_link_days'), 7, 1, 30), 1, 30, 'leads', 'days', 'An account link on WhatsApp works for', false, null),
  ('request_search_hours', 48, 1, 336, 'leads', 'hours', 'A request looks for vendors for', false, null),
  ('outreach_wave_1', public.setting_seed((select value ->> 'wave1Size' from public.app_settings where key = 'request.outreach'), 3, 1, 50), 1, 50, 'leads', 'count', 'Vendors asked first', false, null),
  ('outreach_wave_2', public.setting_seed((select value ->> 'wave2Size' from public.app_settings where key = 'request.outreach'), 3, 0, 50), 0, 50, 'leads', 'count', 'Vendors asked in the second round', false, null),
  ('outreach_wait_minutes', public.setting_seed((select value ->> 'wave2DelayMinutes' from public.app_settings where key = 'request.outreach'), 30, 1, 1440), 1, 1440, 'leads', 'minutes', 'Wait before the second round', false, null),
  ('leads_per_vendor_day', public.setting_seed((select value ->> 'dailyLeadCap' from public.app_settings where key = 'request.outreach'), 20, 1, 500), 1, 500, 'leads', 'count', 'Leads one vendor can get in a day', false, null),
  ('price_changes_max', 3, 1, 20, 'leads', 'count', 'Times a buyer can ask to change a job price', true, null),
  ('credit_pack_preferred', 100000, 10000, 10000000, 'credit', 'naira', 'Credit pack chosen to begin with', true, null),
  ('cost_ai_call', public.setting_seed((select value ->> 'ai_call' from public.app_settings where key = 'entitlement_credit_costs'), 10, 0, 100000), 0, 100000, 'credit', 'naira', 'AI reply after the allowance', false, null),
  ('cost_assist_suggestion', public.setting_seed((select value ->> 'assist_suggestion' from public.app_settings where key = 'entitlement_credit_costs'), 10, 0, 100000), 0, 100000, 'credit', 'naira', 'AI suggestion after the allowance', false, null),
  ('cost_autopilot_session', public.setting_seed((select value ->> 'autopilot_session' from public.app_settings where key = 'entitlement_credit_costs'), 50, 1, 1000000), 1, 1000000, 'credit', 'naira', 'Autopilot chat paid from credit', false, null),
  ('cost_stt_minute', public.setting_seed((select value ->> 'stt_minute' from public.app_settings where key = 'entitlement_credit_costs'), 8, 0, 100000), 0, 100000, 'credit', 'naira', 'Minute of voice turned into text', false, null),
  ('cost_contact_vendors', public.setting_seed((select value ->> 'contact_vendors' from public.app_settings where key = 'entitlement_credit_costs'), 0, 0, 1000000), 0, 1000000, 'credit', 'naira', 'Extra vendors on one request (0 means it cannot be bought)', false, null),
  ('cost_whatsapp_lead_alert', public.setting_seed((select value ->> 'whatsapp_lead_alert' from public.app_settings where key = 'entitlement_credit_costs'), 10, 0, 100000), 0, 100000, 'credit', 'naira', 'WhatsApp lead alert after the allowance', false, null),
  ('cost_whatsapp_service', public.setting_seed((select value ->> 'send_whatsapp_service' from public.app_settings where key = 'entitlement_credit_costs'), 15, 0, 100000), 0, 100000, 'credit', 'naira', 'WhatsApp message after the allowance', false, null),
  ('cost_whatsapp_template', public.setting_seed((select value ->> 'send_whatsapp_template' from public.app_settings where key = 'entitlement_credit_costs'), 20, 0, 100000), 0, 100000, 'credit', 'naira', 'WhatsApp template after the allowance', false, null),
  ('plan_reminder_1_days', 7, 3, 30, 'credit', 'days', 'First reminder before a plan ends', false, null),
  ('plan_reminder_2_days', 3, 2, 29, 'credit', 'days', 'Second reminder before a plan ends', false, null),
  ('plan_reminder_3_days', 1, 1, 28, 'credit', 'days', 'Last reminder before a plan ends', false, null),
  ('allowance_notice_percent', 80, 10, 99, 'credit', 'percent', 'Notice when this much of an allowance is used', false, null),
  ('invoice_hours', public.setting_seed((select value #>> '{}' from public.app_settings where key = 'payment.invoice_expiry_hours'), 24, 1, 720), 1, 720, 'credit', 'hours', 'An unpaid invoice stays open for', false, null),
  ('service_invoice_hours', public.setting_seed((select value #>> '{}' from public.app_settings where key = 'payment.service_payment_expiry_hours'), 168, 1, 2160), 1, 2160, 'credit', 'hours', 'An unpaid invoice for a job stays open for', false, null),
  ('chat_photo_mb', 5, 1, 5, 'media', 'mb', 'Largest chat photo after it is made smaller', true, '{chat-media}'),
  ('chat_photos_per_hour', 10, 1, 200, 'media', 'count', 'Chat photos one person can send in an hour', false, null),
  ('chat_photos_per_chat', 20, 1, 500, 'media', 'count', 'Photos one person can have in one chat', true, null),
  ('case_photo_mb', 5, 1, 5, 'media', 'mb', 'Largest photo on a support case', true, '{case-evidence}'),
  ('vendor_document_mb', 2, 1, 5, 'media', 'mb', 'Largest vendor document', true, '{vendor-documents}'),
  ('profile_photo_kb', 512, 100, 2048, 'media', 'kb', 'Largest profile photo after it is made smaller', true, '{avatars-pending,avatars}'),
  ('profile_photos_per_day', 3, 1, 50, 'media', 'count', 'Profile photos one person can upload in a day', false, null),
  ('staff_image_mb', 5, 1, 5, 'media', 'mb', 'Largest image staff can send on WhatsApp', false, null),
  ('staff_file_mb', 16, 1, 16, 'media', 'mb', 'Largest file staff can send on WhatsApp', false, null),
  ('whatsapp_image_mb', 5, 1, 5, 'media', 'mb', 'Largest WhatsApp image taken in', false, null),
  ('whatsapp_audio_mb', 16, 1, 16, 'media', 'mb', 'Largest WhatsApp voice note taken in', false, null),
  ('whatsapp_document_mb', 16, 1, 16, 'media', 'mb', 'Largest WhatsApp document taken in', false, null),
  ('whatsapp_video_mb', 16, 1, 16, 'media', 'mb', 'Largest WhatsApp video taken in', false, null),
  ('whatsapp_media_per_hour', 30, 1, 500, 'media', 'count', 'WhatsApp files one number can send in an hour', false, null),
  ('whatsapp_photos_per_request', 4, 1, 20, 'media', 'count', 'WhatsApp photos kept on one request', false, null),
  ('voice_notes_per_day', 20, 0, 500, 'media', 'count', 'Voice notes turned into text for one person in a day', false, null),
  ('chat_photo_days', 30, 7, 365, 'retention', 'days', 'Chat photos are kept for', true, null),
  ('message_media_days', 30, 7, 365, 'retention', 'days', 'Media links on messages are kept for', false, null),
  ('message_text_days', 90, 30, 730, 'retention', 'days', 'Full message text is kept for', false, null),
  ('whatsapp_media_days', 30, 7, 365, 'retention', 'days', 'WhatsApp photos and voice notes are kept for', false, null),
  ('unlinked_number_days', public.setting_seed((select value ->> 'days' from public.app_settings where key = 'whatsapp.unregistered_retention_days'), 90, 30, 365), 30, 365, 'retention', 'days', 'A WhatsApp number with no account is kept for', false, null),
  ('failed_job_days', 30, 1, 90, 'retention', 'days', 'Contents of a failed job are kept for', false, null),
  ('webhook_payload_days', 30, 1, 90, 'retention', 'days', 'Contents of provider messages are kept for', false, null),
  ('push_device_days', 60, 14, 365, 'retention', 'days', 'A silent push device is kept for', false, null),
  ('sign_in_captcha_after', 3, 1, 8, 'safety', 'count', 'Wrong sign-ins before the “not a robot” check', false, null),
  ('sign_in_failures', 8, 3, 20, 'safety', 'count', 'Wrong sign-ins before a lock', false, null),
  ('sign_in_lock_minutes', 15, 5, 1440, 'safety', 'minutes', 'A sign-in lock lasts', true, null),
  ('sign_in_address_failures', 60, 10, 1000, 'safety', 'count', 'Wrong sign-ins from one network in an hour', false, null),
  ('second_step_failures', 5, 3, 10, 'safety', 'count', 'Wrong second-step codes before a lock', false, null),
  ('second_step_lock_minutes', 15, 5, 1440, 'safety', 'minutes', 'A second-step lock lasts', true, null),
  ('phone_codes_per_hour', 5, 1, 20, 'safety', 'count', 'Phone check codes one person can ask for in an hour', false, null),
  ('phone_codes_per_day', 10, 1, 50, 'safety', 'count', 'Phone check codes one person can ask for in a day', false, null),
  ('reset_payout_lock_hours', public.setting_seed((select value #>> '{}' from public.app_settings where key = 'whatsapp_reset_payout_lock_hours'), 72, 24, 336), 24, 336, 'safety', 'hours', 'Payouts wait after a WhatsApp password reset', false, null),
  ('support_cases_per_day', 10, 1, 100, 'safety', 'count', 'Support cases one person can open in a day', false, null),
  ('support_replies_per_hour', 20, 1, 200, 'safety', 'count', 'Support replies one person can send in an hour', false, null),
  ('quotes_per_minute', public.setting_seed((select value #>> '{quote_submit,perMinute}' from public.app_settings where key = 'entitlement_rate_limits'), 30, 1, 300), 1, 300, 'safety', 'count', 'Quotes one vendor can send in a minute', false, null),
  ('quotes_per_hour', public.setting_seed((select value #>> '{quote_submit,perHour}' from public.app_settings where key = 'entitlement_rate_limits'), 200, 1, 2000), 1, 2000, 'safety', 'count', 'Quotes one vendor can send in an hour', false, null),
  ('instant_quotes_per_minute', public.setting_seed((select value #>> '{instant_quote,perMinute}' from public.app_settings where key = 'entitlement_rate_limits'), 20, 1, 300), 1, 300, 'safety', 'count', 'Instant prices one person can ask for in a minute', false, null),
  ('instant_quotes_per_hour', public.setting_seed((select value #>> '{instant_quote,perHour}' from public.app_settings where key = 'entitlement_rate_limits'), 120, 1, 2000), 1, 2000, 'safety', 'count', 'Instant prices one person can ask for in an hour', false, null)
on conflict (key) do nothing;
drop function public.setting_seed(text, integer, integer, integer);

-- How server code reads a setting, at the moment it charges or checks. The second value is only for a missing row.
create or replace function public.usage_setting(p_key text, p_default integer)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce((select value_minor from public.price_settings where key = p_key), p_default);
$$;
revoke all on function public.usage_setting(text, integer) from public, anon, authenticated;

-- The numbers the app may show. Never a safety limit.
create or replace function public.app_limits()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  return (select jsonb_object_agg(key, value_minor) from public.price_settings where app_reads);
end;
$$;
revoke all on function public.app_limits() from public, anon;
grant execute on function public.app_limits() to authenticated, service_role;

-- The job runner's numbers for WhatsApp files.
create or replace function public.service_media_settings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return (select jsonb_object_agg(key, value_minor) from public.price_settings where grp = 'media' or key = 'whatsapp_media_days');
end;
$$;
revoke all on function public.service_media_settings() from public, anon, authenticated;
grant execute on function public.service_media_settings() to service_role;

create or replace function public.admin_get_usage_settings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'settings', (select jsonb_agg(jsonb_build_object('key', s.key, 'group', s.grp, 'unit', s.unit, 'label', s.label, 'value', s.value_minor,
        'min', s.min_minor, 'max', s.max_minor, 'previous', (select h.old_value from public.price_changes h where h.key = s.key order by h.id desc limit 1),
        'changed_by', (select split_part(u.email, '@', 1) from auth.users u where u.id = s.updated_by),
        'changed_at', case when s.updated_by is not null then s.updated_at end) order by s.grp, s.label)
      from public.price_settings s where s.grp is not null),
    'history', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'key', h.key, 'old', h.old_value, 'new', h.new_value, 'reason', h.reason,
        'by', (select split_part(u.email, '@', 1) from auth.users u where u.id = h.changed_by), 'at', h.created_at) order by h.id desc)
      from (select c.* from public.price_changes c join public.price_settings s on s.key = c.key and s.grp is not null order by c.id desc limit 100) h), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_get_usage_settings() from public, anon;
grant execute on function public.admin_get_usage_settings() to authenticated, service_role;

create or replace function public.admin_save_usage_setting(p_key text, p_value integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_reason text := left(btrim(coalesce(p_reason, '')), 300); s public.price_settings;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if length(v_reason) < 10 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  -- One change at a time, so two settings that depend on each other are checked together.
  perform pg_advisory_xact_lock(hashtext('usage_settings'));
  select * into s from public.price_settings where key = p_key and grp is not null for update;
  if s.key is null then
    raise exception 'setting_unknown' using errcode = '22023';
  end if;
  if p_value is null or p_value not between s.min_minor and s.max_minor or (s.on_pricing and p_value % 100 <> 0) then
    raise exception 'out_of_bounds: % to %', s.min_minor, s.max_minor using errcode = '22023';
  end if;
  if p_value = s.value_minor then
    return jsonb_build_object('ok', true, 'changed', false);
  end if;
  update public.price_settings set value_minor = p_value, updated_by = auth.uid(), updated_at = timezone('utc', now()) where key = p_key;
  if public.price_of('account_reminder_1_hours') >= public.price_of('account_reminder_2_hours')
     or public.price_of('plan_reminder_1_days') <= public.price_of('plan_reminder_2_days')
     or public.price_of('plan_reminder_2_days') <= public.price_of('plan_reminder_3_days')
     or public.price_of('phone_codes_per_hour') > public.price_of('phone_codes_per_day')
     or public.price_of('sign_in_captcha_after') > public.price_of('sign_in_failures') then
    raise exception 'wrong_order' using errcode = '22023';
  end if;
  if s.buckets is not null then
    update storage.buckets set file_size_limit = p_value::bigint * case s.unit when 'mb' then 1048576 else 1024 end where id = any (s.buckets);
  end if;
  perform public.price_record_change(p_key, s.value_minor::text, p_value::text, v_reason);
  return jsonb_build_object('ok', true, 'changed', true);
end;
$$;
revoke all on function public.admin_save_usage_setting(text, integer, text) from public, anon;
grant execute on function public.admin_save_usage_setting(text, integer, text) to authenticated, service_role;

-- Puts back the value before the last change, as a new change with its own reason.
create or replace function public.admin_undo_usage_setting(p_key text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_old text;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select c.old_value into v_old from public.price_changes c join public.price_settings s on s.key = c.key and s.grp is not null
   where c.key = p_key order by c.id desc limit 1;
  if v_old is null then
    raise exception 'nothing_to_undo' using errcode = '22023';
  end if;
  return public.admin_save_usage_setting(p_key, v_old::integer, p_reason);
end;
$$;
revoke all on function public.admin_undo_usage_setting(text, text) from public, anon;
grant execute on function public.admin_undo_usage_setting(text, text) to authenticated, service_role;

-- Pricing and plans keeps its own five prices; the rest has its own screen.
do $do$
declare v_def text := pg_get_functiondef('public.admin_get_pricing()'::regprocedure); v_new text;
begin
  v_new := replace(replace(v_def, 'from public.price_settings s
    union all', 'from public.price_settings s where s.on_pricing
    union all'), '(select * from public.price_changes order by id desc limit 100) h',
    '(select c.* from public.price_changes c where not exists (select 1 from public.price_settings p where p.key = c.key and not p.on_pricing) order by c.id desc limit 100) h');
  if length(v_new) < length(v_def) + 100 then raise exception 'admin_get_pricing did not match'; end if;
  execute v_new;
  v_def := pg_get_functiondef('public.admin_save_price(text, integer, text)'::regprocedure);
  v_new := replace(v_def, 'from public.price_settings where key = p_key for update', 'from public.price_settings where key = p_key and on_pricing for update');
  if v_new = v_def then raise exception 'admin_save_price did not match'; end if;
  execute v_new;
end $do$;

notify pgrst, 'reload schema';
