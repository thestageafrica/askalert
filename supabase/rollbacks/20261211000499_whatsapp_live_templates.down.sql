-- Rollback of 499: the registry and its texts as they were. A template stopped by the category rule stays off until Admin syncs again.
select public.migration_patch('499 rollback', 'public.health_rows()', array[
  $p$  select count(*) filter (where t.do_not_use is null), count(*) filter (where t.do_not_use is not null),
         coalesce(jsonb_agg(jsonb_build_object('name', t.name || ': ' || lower(l.category) || ' in Meta', 'count', 1) order by t.name), '[]'::jsonb)
    into n_a, n_b, v_dead
    from public.whatsapp_templates t cross join lateral public.wa_live_template(t.name, t.language_code) l
   where l.name is not null and l.category is distinct from t.category;
  v_rows := v_rows || public.health_row('whatsapp_templates', 'WhatsApp templates', n_a::integer, 0,
    (select max(synced_at) from public.whatsapp_live_templates),
    n_a || ' in use stopped because Meta changed the category, ' || n_b || ' already retired for that', v_dead);

  -- Payments.
  select max(received_at)$p$,
  $p$  -- Payments.
  select max(received_at)$p$]);
select public.migration_patch('499 rollback', 'public.whatsapp_run_account_reminders(timestamptz, integer)', array[
  $p$'templateName', 'askalert_request_saved'$p$,
  $p$'templateName', 'askalert_account_link_reminder'$p$,
  $p$jsonb_build_object('request_ref', r.request_ref, 'claim_url', v_url)$p$,
  $p$jsonb_build_object('name', coalesce(nullif(r.wa_profile_name, ''), 'there'), 'request_ref', r.request_ref, 'claim_url', v_url)$p$]);
select public.migration_patch('499 rollback', 'public.request_waiting_message(uuid, text, text, text, text, jsonb)', array[
  $p$'request_ref', v_r.request_ref,
        'saved_on', to_char(v_r.created_at at time zone 'Africa/Lagos', 'FMDD Mon'))$p$,
  $p$'request_ref', v_r.request_ref)$p$]);

drop trigger whatsapp_templates_guard on public.whatsapp_templates;
drop function public.whatsapp_template_guard();
drop function public.admin_live_templates();
drop function public.record_live_templates(jsonb, boolean);
drop function public.wa_live_template(text, text);
drop function public.wa_numbered_body(text, text[]);
delete from public.whatsapp_templates where name = 'askalert_request_saved';
update public.whatsapp_templates t set body = v.body, variable_names = v.names
  from (values
  ('askalert_account_link_reminder', 'Hi {{name}}, request {{request_ref}} is saved and will go to vendors once your account is linked. Create your account: {{claim_url}}. Reply STOP to stop messages.', array['name', 'request_ref', 'claim_url']::text[]),
  ('askalert_bank_review_result', 'Hi {{name}}, we checked the payout account ending {{last4}} that you sent on WhatsApp. The result is: {{result}}. Open AskAlert to finish setting it up or to try another account.', array['name', 'last4', 'result']::text[]),
  ('askalert_booking_confirmed', 'Your AskAlert booking {{booking_ref}} is confirmed: {{service}} on {{date}} in {{location}}. Open the request to see the details and what happens next.', array['booking_ref', 'service', 'date', 'location']::text[]),
  ('askalert_inspection_fee_receipt', 'Hi {{name}}, we received your inspection fee of {{amount}} for booking {{booking_ref}} ({{service}}). Your inspection with {{vendor_first_name}} is set for {{visit_when}}. Open the request to see the details.', array['name', 'amount', 'booking_ref', 'service', 'vendor_first_name', 'visit_when']::text[]),
  ('askalert_inspection_reminder', 'Hi {{name}}, a reminder: your inspection for {{service}} is on {{visit_date}} at {{visit_time}}. Open the request to see the details.', array['name', 'service', 'visit_date', 'visit_time']::text[]),
  ('askalert_inspection_reminder_vendor', 'Hi {{name}}, a reminder: you have an inspection for {{service}} on {{visit_date}} at {{visit_time}}. Open the booking to see the details.', array['name', 'service', 'visit_date', 'visit_time']::text[]),
  ('askalert_job_reminder', 'Reminder: your {{service}} is scheduled for {{date}} at {{time}}. The booking number is {{booking_ref}}. Open AskAlert to see the details.', array['service', 'date', 'time', 'booking_ref']::text[]),
  ('askalert_payment_update', 'Update on booking {{booking_ref}}: {{status_text}}. Open the request to see the payment.', array['booking_ref', 'status_text']::text[]),
  ('askalert_request_received', 'Hi {{name}}, we have received your request {{request_ref}} for {{service}} in {{location}}. We are contacting vendors now and will update you here. Reply STOP to stop messages.', array['name', 'request_ref', 'service', 'location']::text[]),
  ('askalert_review_request', 'Hi {{name}}, how did {{vendor_first_name}} do on booking {{booking_ref}}? Tap below to leave a quick rating.', array['name', 'vendor_first_name', 'booking_ref']::text[]),
  ('askalert_waiting_confirm', 'Hi {{name}}, your AskAlert account is linked. Request {{request_ref}} has been saved for a while. Should we still send it to vendors? Reply YES or NO.', array['name', 'request_ref']::text[]),
  ('askalert_waiting_expired', 'Hi {{name}}, request {{request_ref}} was not sent to vendors because no account was linked in time, so it has expired. Message us again if you still need it.', array['name', 'request_ref']::text[])
  ) v(name, body, names)
 where t.name = v.name and t.language_code = 'en';

update public.whatsapp_templates set example_values = '{"name": "Ada", "request_ref": "WA-99YVPZ"}'
 where name in ('askalert_waiting_confirm', 'askalert_waiting_expired') and language_code = 'en';
update public.whatsapp_templates set notification_event = 'account_link_reminder',
       example_values = '{"name": "Ada", "claim_url": "https://www.askalert.com/auth/claim/?token=Qm7xT2vK9dLpR4sW", "request_ref": "WA-99YVPZ"}'
 where name = 'askalert_account_link_reminder' and language_code = 'en';
update public.whatsapp_templates set variable_names = array['name', 'kind', 'chat_url'] where name = 'askalert_chat_media' and language_code = 'en';
alter table public.whatsapp_templates drop column do_not_use;
drop table public.whatsapp_live_templates;
notify pgrst, 'reload schema';
