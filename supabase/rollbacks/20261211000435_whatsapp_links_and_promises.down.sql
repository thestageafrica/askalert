-- Rollback for 20261211000435_whatsapp_links_and_promises.sql

insert into public.whatsapp_templates (name, language_code, category, body, variable_names, variable_rules, buttons, example_values, audience, notification_event, status) values
  ('askalert_account_verified', 'en', 'UTILITY', 'Hi {{name}}, your WhatsApp number is now verified on AskAlert. Open the app to track your requests or start a new one.', array['name']::text[], '{}'::jsonb, '[{"url":"https://www.askalert.com/app","text":"Open AskAlert","type":"url"}]'::jsonb, '{"name":"Ada"}'::jsonb, 'buyer', 'account_verified', 'draft'),
  ('askalert_payout_sent', 'en', 'UTILITY', 'A payout of {{amount}} for booking {{booking_ref}} has been sent to your bank account ending in {{bank_last4}}.', array['amount', 'booking_ref', 'bank_last4']::text[], '{}'::jsonb, '[{"url":"https://www.askalert.com/vendor","text":"View payouts","type":"url"}]'::jsonb, '{"amount":"NGN 40,500","bank_last4":"4321","booking_ref":"BK-100"}'::jsonb, 'vendor', 'payout_sent', 'draft'),
  ('askalert_plug_reward_earned', 'en', 'UTILITY', 'Hi {{name}}, your referral reward of {{reward_text}} has been credited to your AskAlert account. Open the app to view your balance.', array['name', 'reward_text']::text[], '{}'::jsonb, '[{"url":"https://www.askalert.com/app","text":"View balance","type":"url"}]'::jsonb, '{"name":"Ada","reward_text":"NGN 2,000 credit"}'::jsonb, 'both', 'plug_reward_earned', 'draft'),
  ('askalert_plug_reward_earned_vendor', 'en', 'UTILITY', 'Hi {{name}}, a referral reward has been credited to your AskAlert account. Open AskAlert to view your balance.', array['name']::text[], '{}'::jsonb, '[{"url":"https://www.askalert.com/vendor/account/","text":"View balance","type":"url"}]'::jsonb, '{"name":"Fakecool Services"}'::jsonb, 'vendor', 'plug_reward_earned_vendor', 'draft'),
  ('askalert_quote_accepted', 'en', 'UTILITY', 'Good news {{business_name}}, your quote for {{service}} was accepted. Booking reference: {{booking_ref}} for {{date}} in {{location}}.', array['business_name', 'service', 'booking_ref', 'date', 'location']::text[], '{}'::jsonb, '[{"url":"https://www.askalert.com/vendor","text":"View booking","type":"url"}]'::jsonb, '{"date":"20 Dec","service":"plumbing","location":"Lekki Phase 1","booking_ref":"BK-100","business_name":"Lekki Rapid Plumbers"}'::jsonb, 'vendor', 'quote_accepted', 'draft'),
  ('askalert_vendor_approved', 'en', 'UTILITY', 'Congratulations {{business_name}}, your AskAlert vendor profile is approved. You can now receive buyer leads in {{area}}.', array['business_name', 'area']::text[], '{}'::jsonb, '[{"url":"https://www.askalert.com/vendor","text":"Open vendor hub","type":"url"}]'::jsonb, '{"area":"Lekki","business_name":"Lekki Rapid Plumbers"}'::jsonb, 'vendor', 'vendor_approved', 'draft'),
  ('askalert_vendor_document_expiring', 'en', 'UTILITY', 'Hi {{business_name}}, your {{document_label}} on AskAlert expires on {{expiry_date}}. Upload a renewed copy to keep receiving leads.', array['business_name', 'document_label', 'expiry_date']::text[], '{}'::jsonb, '[{"url":"https://www.askalert.com/vendor/onboarding","text":"Update document","type":"url"}]'::jsonb, '{"expiry_date":"31 Dec 2026","business_name":"Lekki Rapid Plumbers","document_label":"Trade licence"}'::jsonb, 'vendor', 'vendor_document_expiring', 'draft'),
  ('askalert_vendor_lead_digest', 'en', 'UTILITY', 'AskAlert vendor status update for {{business_name}}: you have {{count}} assigned open tickets in {{area}} pending a response. Check your active queue in the vendor portal.', array['business_name', 'count', 'area']::text[], '{}'::jsonb, '[{"url":"https://www.askalert.com/vendor","text":"Open vendor portal","type":"url"}]'::jsonb, '{"area":"Lekki","count":"4","business_name":"Lekki Rapid Plumbers"}'::jsonb, 'vendor', 'vendor_lead_digest', 'draft'),
  ('askalert_vendor_lead_reminder', 'en', 'UTILITY', 'Reminder: lead {{lead_ref}} ({{service}}, {{location}}) is still open. Quote by {{deadline}} to stay in the running.', array['lead_ref', 'service', 'location', 'deadline']::text[], '{}'::jsonb, '[{"text":"Quote","type":"quick_reply"},{"text":"Decline","type":"quick_reply"}]'::jsonb, '{"service":"catering","deadline":"6pm","lead_ref":"LEAD-100","location":"Lekki Phase 1"}'::jsonb, 'vendor', 'lead_alert', 'draft'),
  ('askalert_vendor_needs_info', 'en', 'UTILITY', 'Hi {{business_name}}, we need one more detail to finish reviewing your AskAlert vendor profile: {{item_label}}. Open your onboarding checklist to update it.', array['business_name', 'item_label']::text[], '{}'::jsonb, '[{"url":"https://www.askalert.com/vendor/onboarding","text":"Fix item","type":"url"}]'::jsonb, '{"item_label":"ID document","business_name":"Lekki Rapid Plumbers"}'::jsonb, 'vendor', 'vendor_needs_info', 'draft')
on conflict do nothing;
insert into public.app_settings (key, value) values ('wa_vendor_template_askalert_plug_reward_earned_vendor', 'false') on conflict (key) do nothing;

update public.whatsapp_templates t set buttons = v.buttons, audience = v.audience
  from (values
    ('askalert_balance_due', '[{"url":"https://www.askalert.com/app","text":"Pay balance","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_bank_changed', '[{"url":"https://www.askalert.com/vendor/account/payout","text":"Review account","type":"url"}]'::jsonb, 'vendor'),
    ('askalert_bank_review_result', '[{"url":"https://www.askalert.com/vendor/account/payout/","text":"Finish setup","type":"url"}]'::jsonb, 'vendor'),
    ('askalert_booking_confirmed', '[{"url":"https://www.askalert.com/app","text":"View booking","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_change_request', '[{"url":"https://www.askalert.com/app","text":"Review request","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_claim_update', '[{"url":"https://www.askalert.com/app","text":"View claim","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_inspection_choice', '[{"url":"https://www.askalert.com/app","text":"Open request","type":"url"}]'::jsonb, 'both'),
    ('askalert_inspection_fee_receipt', '[{"url":"https://www.askalert.com/app/requests","text":"View booking","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_inspection_quote_ready', '[{"url":"https://www.askalert.com/app","text":"Review quote","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_inspection_reminder', '[{"url":"https://www.askalert.com/app","text":"Open request","type":"url"}]'::jsonb, 'both'),
    ('askalert_inspection_scheduled', '[{"url":"https://www.askalert.com/app","text":"View inspection","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_job_done_confirm', '[{"url":"https://www.askalert.com/app","text":"Confirm or report","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_job_price_ready', '[{"url":"https://www.askalert.com/app","text":"See job price","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_payment_due', '[{"url":"https://www.askalert.com/app","text":"Pay now","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_payment_received_vendor', '[{"url":"https://www.askalert.com/vendor","text":"View booking","type":"url"}]'::jsonb, 'vendor'),
    ('askalert_payment_update', '[{"url":"https://www.askalert.com/app","text":"View booking","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_quotes_ready', '[{"url":"https://www.askalert.com/app","text":"Review quotes","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_request_expired', '[{"url":"https://www.askalert.com/app","text":"Update request","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_request_received', '[{"url":"https://www.askalert.com/app","text":"View request","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_review_request', '[{"url":"https://www.askalert.com/app","text":"Rate job","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_signin_link', '[{"url":"https://www.askalert.com/app","text":"View account","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_visit_late_buyer', '[{"url":"https://www.askalert.com/app/requests","text":"Open request","type":"url"}]'::jsonb, 'buyer'),
    ('askalert_visit_late_vendor', '[{"url":"https://www.askalert.com/vendor/bookings","text":"Open booking","type":"url"}]'::jsonb, 'vendor'),
    ('askalert_visit_photo_ready', '[{"url":"https://www.askalert.com/app/requests","text":"See who is coming","type":"url"}]'::jsonb, 'buyer')
  ) as v(name, buttons, audience)
 where t.name = v.name;

update public.notification_templates set channels = channels || '["whatsapp"]'::jsonb where event_key in ('payment.refund', 'payout.paid') and not channels ? 'whatsapp';
update public.notification_templates t set wa_template = v.wa from (values
  ('admin.grant_plan', 'askalert_plan_active'),
  ('booking.paid', 'askalert_booking_paid'),
  ('payment.receipt', 'askalert_payment_received'),
  ('payment.refund', 'askalert_refund'),
  ('payout.paid', 'askalert_payout_sent'),
  ('vendor.approved', 'askalert_vendor_status'),
  ('vendor.needs_info', 'askalert_vendor_status'),
  ('vendor.rejected', 'askalert_vendor_status')
) as v(event_key, wa) where t.event_key = v.event_key;

CREATE OR REPLACE FUNCTION public.booking_wa_claim(p_limit integer DEFAULT 20, p_lease_seconds integer DEFAULT 120)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_in   jsonb;
  v_out  jsonb := '[]'::jsonb;
  v_item jsonb;
  v_keep jsonb;
  v_r    jsonb;
  v_d    jsonb;
begin
  v_in := public.booking_wa_claim_base(p_limit, p_lease_seconds);
  for v_item in select * from jsonb_array_elements(v_in) loop
    if (v_item->>'event_key') like 'visit_reminder%' then
      v_keep := '[]'::jsonb;
      for v_r in select * from jsonb_array_elements(v_item->'recipients') loop
        begin
          v_d := public.reminder_wa_decide(
            (v_r->>'user_id')::uuid, v_r->>'role', (v_item->>'booking_id')::uuid, (v_item->'event'->>'id')::uuid);
        exception when others then
          v_d := jsonb_build_object('outcome', 'skip', 'reason', 'gate_error');
        end;
        if v_d->>'outcome' = 'send' then
          v_keep := v_keep || jsonb_build_array(v_r);
        end if;
      end loop;
      v_item := jsonb_set(v_item, '{recipients}', v_keep);
    end if;
    v_item := v_item || jsonb_build_object('service_name', public.booking_service_label((v_item->>'booking_id')::uuid));
    v_out := v_out || jsonb_build_array(v_item);
  end loop;
  return v_out;
end;
$function$;

drop function if exists public.booking_wa_apply(uuid, uuid, text, integer, text, jsonb);
alter function public.booking_wa_apply_pre435(uuid, uuid, text, integer, text, jsonb) rename to booking_wa_apply;

update public.whatsapp_templates set example_values = example_values || '{"claim_url": "https://www.askalert.com/auth/claim/?token=example"}'::jsonb
 where name = 'askalert_account_link_reminder';

update public.whatsapp_templates t set body = v.body
  from (values
    ('askalert_booking_confirmed', 'Booking {{booking_ref}} is confirmed: {{service}} on {{date}} in {{location}}. Open your booking for details.'),
    ('askalert_chat_media', '{{name}} sent you a {{kind}} in your AskAlert chat. Open it here: {{chat_url}}'),
    ('askalert_inspection_fee_receipt', 'Hi {{name}}, we received your inspection fee of {{amount}} for booking {{booking_ref}} ({{service}}). Your inspection with {{vendor_first_name}} is set for {{visit_when}}.'),
    ('askalert_inspection_reminder', 'Hi {{name}}, a reminder: your inspection for {{service}} is on {{visit_date}} at {{visit_time}}.'),
    ('askalert_inspection_reminder_vendor', 'Hi {{name}}, a reminder: you have an inspection for {{service}} on {{visit_date}} at {{visit_time}}.'),
    ('askalert_job_reminder', 'Reminder: your {{service}} is scheduled for {{date}} at {{time}}. Booking {{booking_ref}}.'),
    ('askalert_payment_update', 'Update on booking {{booking_ref}}: {{status_text}}.'),
    ('askalert_request_received', 'Hi {{name}}, we have received your request {{request_ref}} for {{service}} in {{location}}. We are contacting vendors now and will update you here.'),
    ('askalert_review_request', 'Hi {{name}}, how did {{vendor_first_name}} do on booking {{booking_ref}}? Tap below to leave a quick rating and help other buyers.')
  ) as v(name, body)
 where t.name = v.name;
