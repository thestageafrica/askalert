-- WhatsApp templates: the final wording. The link leaves the text and becomes a button, a vendor gets a copy whose button opens the vendor's
-- own page, and four better templates wait beside the live ones they replace. Everything here is a draft: nothing is submitted, and nothing is
-- sent with a template until Meta has approved it. The words to submit are in docs/META_TEMPLATE_SUBMISSION.md.
-- Down: supabase/rollbacks/20261211000531_whatsapp_template_final_wording.down.sql

-- The live template a new one takes over from. The sender uses the new one as soon as Meta has approved it, and the old one until then.
alter table public.whatsapp_templates add column replaces text;

insert into public.whatsapp_templates (name, language_code, category, body, variable_names, example_values, buttons, audience, notification_event, status, replaces) values
  ('askalert_request_saved', 'en', 'UTILITY',
   'Update on your AskAlert request {{request_ref}}: it is saved, but it cannot go to vendors until you link your account. Tap below to link it.',
   array['request_ref'], '{"request_ref":"WA-99YVPZ"}', '[{"type":"url","text":"Link account","url":"https://www.askalert.com/auth/claim/?token={{1}}"}]',
   'buyer', 'account_link_reminder', 'draft', null),
  ('askalert_plan_ending', 'en', 'UTILITY',
   'Hi {{name}}, your AskAlert {{plan_name}} plan ends on {{end_date}}. It does not renew automatically. Tap below to renew.',
   array['name', 'plan_name', 'end_date'], '{"name":"Ada","plan_name":"Starter","end_date":"12 Jan 2027"}', '[{"type":"url","text":"Renew plan","url":"https://www.askalert.com/app/plan/"}]',
   'buyer', 'plan_ending', 'draft', null),
  ('askalert_plan_ending_vendor', 'en', 'UTILITY',
   'Hi {{name}}, your AskAlert {{plan_name}} plan ends on {{end_date}}. It does not renew automatically. Tap below to renew.',
   array['name', 'plan_name', 'end_date'], '{"name":"Chidi","plan_name":"Vendor Pro","end_date":"12 Jan 2027"}', '[{"type":"url","text":"Renew plan","url":"https://www.askalert.com/vendor/plan/"}]',
   'vendor', 'plan_ending_vendor', 'draft', null),
  ('askalert_plan_ended', 'en', 'UTILITY',
   'Hi {{name}}, your AskAlert {{plan_name}} plan ended on {{end_date}}. Tap below to renew.',
   array['name', 'plan_name', 'end_date'], '{"name":"Ada","plan_name":"Starter","end_date":"12 Jan 2027"}', '[{"type":"url","text":"Renew plan","url":"https://www.askalert.com/app/plan/"}]',
   'buyer', 'plan_ended', 'draft', null),
  ('askalert_plan_ended_vendor', 'en', 'UTILITY',
   'Hi {{name}}, your AskAlert {{plan_name}} plan ended on {{end_date}}. Tap below to renew.',
   array['name', 'plan_name', 'end_date'], '{"name":"Chidi","plan_name":"Vendor Pro","end_date":"12 Jan 2027"}', '[{"type":"url","text":"Renew plan","url":"https://www.askalert.com/vendor/plan/"}]',
   'vendor', 'plan_ended_vendor', 'draft', null),
  ('askalert_vendor_lead_v2', 'en', 'UTILITY',
   'New AskAlert lead {{lead_ref}}: a buyer needs {{service}} for {{quantity_text}} in {{location}}. Reply below to send a quote or decline this lead.',
   array['lead_ref', 'service', 'quantity_text', 'location'], '{"lead_ref":"LEAD-100","service":"catering","quantity_text":"250 guests","location":"Lekki Phase 1"}', '[{"type":"quick_reply","text":"Quote"},{"type":"quick_reply","text":"Decline"}]',
   'vendor', 'lead_alert', 'draft', 'askalert_vendor_lead'),
  ('askalert_booking_paid_buyer', 'en', 'UTILITY',
   'Hi {{name}}, we received your payment for {{service}}, booking {{booking_ref}}. Open your booking to see the next steps with your vendor.',
   array['name', 'service', 'booking_ref'], '{"name":"Ada","service":"AC servicing","booking_ref":"BK-936324"}', '[{"type":"url","text":"View booking","url":"https://www.askalert.com/app/request/open/?id={{1}}"}]',
   'buyer', 'booking_confirmed', 'draft', 'askalert_booking_confirmed'),
  ('askalert_quotes_ready_v2', 'en', 'UTILITY',
   'Hi {{name}}, vendors have replied to your request {{request_ref}}. Open it to review and compare their quotes.',
   array['name', 'request_ref'], '{"name":"Ada","request_ref":"WA-99YVPZ"}', '[{"type":"url","text":"Review quotes","url":"https://www.askalert.com/app/request/open/?id={{1}}"}]',
   'buyer', 'quotes_ready', 'draft', 'askalert_quotes_ready'),
  ('askalert_inspection_fee_receipt_v2', 'en', 'UTILITY',
   'Hi {{name}}, we received your inspection fee of {{amount}} for booking {{booking_ref}} ({{service}}). Vendor: {{vendor_first_name}}. Visit: {{visit}}. Open your booking for details.',
   array['name', 'amount', 'booking_ref', 'service', 'vendor_first_name', 'visit'], '{"name":"Ada","amount":"NGN 5,000","booking_ref":"BK-936324","service":"AC servicing","vendor_first_name":"Chidi","visit":"13 Dec at 10:00 AM"}', '[{"type":"url","text":"View booking","url":"https://www.askalert.com/app/request/open/?id={{1}}"}]',
   'buyer', 'inspection_booked', 'draft', 'askalert_inspection_fee_receipt'),
  ('askalert_chat_message', 'en', 'UTILITY',
   'Hi {{name}}, you have a new message from {{sender}} on AskAlert about {{topic}}. Open the chat to read it and reply.',
   array['name', 'sender', 'topic'], '{"name":"Ada","sender":"Chidi","topic":"AC servicing"}', '[{"type":"url","text":"Open chat","url":"https://www.askalert.com/app/chat/open/?id={{1}}"}]',
   'buyer', 'chat_message', 'draft', null),
  ('askalert_chat_message_vendor', 'en', 'UTILITY',
   'Hi {{name}}, you have a new message from {{sender}} on AskAlert about {{topic}}. Open the chat to read it and reply.',
   array['name', 'sender', 'topic'], '{"name":"Chidi","sender":"Ada","topic":"AC servicing"}', '[{"type":"url","text":"Open chat","url":"https://www.askalert.com/vendor/chat/open/?id={{1}}"}]',
   'vendor', 'chat_message_vendor', 'draft', null),
  ('askalert_chat_media', 'en', 'UTILITY',
   'You have a new {{kind}} from {{name}} in your AskAlert chat. Open the chat to view it.',
   array['kind', 'name'], '{"kind":"photo","name":"Ada"}', '[{"type":"url","text":"Open chat","url":"https://www.askalert.com/app/chat/open/?id={{1}}"}]',
   'buyer', 'chat_media', 'draft', null),
  ('askalert_chat_media_vendor', 'en', 'UTILITY',
   'You have a new {{kind}} from {{name}} in your AskAlert chat. Open the chat to view it.',
   array['kind', 'name'], '{"kind":"photo","name":"Ada"}', '[{"type":"url","text":"Open chat","url":"https://www.askalert.com/vendor/chat/open/?id={{1}}"}]',
   'vendor', 'chat_media_vendor', 'draft', null),
  ('askalert_booking_update', 'en', 'UTILITY',
   'Hi {{name}}, an update on booking {{booking_ref}} for {{service}}: {{update_text}}. Open the booking for details.',
   array['name', 'booking_ref', 'service', 'update_text'], '{"name":"Ada","booking_ref":"BK-936324","service":"AC servicing","update_text":"the vendor asked to change the visit time"}', '[{"type":"url","text":"View booking","url":"https://www.askalert.com/app/request/open/?id={{1}}"}]',
   'buyer', 'booking_update', 'draft', null),
  ('askalert_booking_update_vendor', 'en', 'UTILITY',
   'Hi {{name}}, an update on booking {{booking_ref}} for {{service}}: {{update_text}}. Open the booking for details.',
   array['name', 'booking_ref', 'service', 'update_text'], '{"name":"Chidi","booking_ref":"BK-936324","service":"AC servicing","update_text":"the vendor asked to change the visit time"}', '[{"type":"url","text":"View booking","url":"https://www.askalert.com/vendor/bookings/detail/?id={{1}}"}]',
   'vendor', 'booking_update_vendor', 'draft', null),
  ('askalert_booking_cancelled', 'en', 'UTILITY',
   'Hi {{name}}, booking {{booking_ref}} for {{service}} was cancelled. Open the booking to see what happens next, including any payment.',
   array['name', 'booking_ref', 'service'], '{"name":"Ada","booking_ref":"BK-936324","service":"AC servicing"}', '[{"type":"url","text":"View booking","url":"https://www.askalert.com/app/request/open/?id={{1}}"}]',
   'buyer', 'booking_cancelled', 'draft', null),
  ('askalert_booking_cancelled_vendor', 'en', 'UTILITY',
   'Hi {{name}}, booking {{booking_ref}} for {{service}} was cancelled. Open the booking to see what happens next, including any payment.',
   array['name', 'booking_ref', 'service'], '{"name":"Chidi","booking_ref":"BK-936324","service":"AC servicing"}', '[{"type":"url","text":"View booking","url":"https://www.askalert.com/vendor/bookings/detail/?id={{1}}"}]',
   'vendor', 'booking_cancelled_vendor', 'draft', null),
  ('askalert_refund_update', 'en', 'UTILITY',
   'Hi {{name}}, a refund of {{amount}} for booking {{booking_ref}} was started. Banks can take a few working days. Open the booking for the details.',
   array['name', 'amount', 'booking_ref'], '{"name":"Ada","amount":"NGN 5,000","booking_ref":"BK-936324"}', '[{"type":"url","text":"View booking","url":"https://www.askalert.com/app/request/open/?id={{1}}"}]',
   'buyer', 'refund_update', 'draft', null),
  ('askalert_request_update', 'en', 'UTILITY',
   'Hi {{name}}, an update on your AskAlert request {{request_ref}}: {{update_text}}. Open it to see more.',
   array['name', 'request_ref', 'update_text'], '{"name":"Ada","request_ref":"WA-99YVPZ","update_text":"we asked vendors for quotes"}', '[{"type":"url","text":"View request","url":"https://www.askalert.com/app/request/open/?id={{1}}"}]',
   'buyer', 'request_update', 'draft', null),
  ('askalert_security_notice', 'en', 'UTILITY',
   'Hi {{name}}, {{change}} on your AskAlert account. If this was not you, reset your password now.',
   array['name', 'change'], '{"name":"Ada","change":"two-factor authentication was turned off"}', '[{"type":"url","text":"Reset password","url":"https://www.askalert.com/auth/forgot-password/"}]',
   'both', 'account_security', 'draft', null)
on conflict (name, language_code) do update set body = excluded.body, variable_names = excluded.variable_names, example_values = excluded.example_values,
  buttons = excluded.buttons, audience = excluded.audience, notification_event = excluded.notification_event, replaces = excluded.replaces, updated_at = now()
  where whatsapp_templates.status = 'draft';

-- What the database queues: the id or token goes with the button, and a vendor gets the vendor copy. The words inside the 24-hour window are the same.
select public.migration_patch('531', 'public.plan_tell_whatsapp(uuid, text, text, text, text, text, boolean)', array[
  $o$where name = case when p_ended then 'askalert_plan_ended' else 'askalert_plan_ending' end and status$o$, $n$where name = case when p_ended then 'askalert_plan_ended' else 'askalert_plan_ending' end || v_side and status$n$,
  $o$'templateName', case when p_ended then 'askalert_plan_ended' else 'askalert_plan_ending' end,$o$, $n$'templateName', case when p_ended then 'askalert_plan_ended' else 'askalert_plan_ending' end || v_side,$n$,
  $o$'notificationEvent', case when p_ended then 'plan_ended' else 'plan_ending' end,$o$, $n$'notificationEvent', case when p_ended then 'plan_ended' else 'plan_ending' end || v_side,$n$,
  $o$'end_date', p_date, 'plan_url', v_url)$o$, $n$'end_date', p_date)$n$,
  $o$else '/app/plan/' end;$o$, $n$else '/app/plan/' end;
  v_side text := case p_mode when 'vendor' then '_vendor' else '' end;$n$]);
select public.migration_patch('531', 'public.whatsapp_run_account_reminders(timestamptz, integer)', array[
  $o$v_url := 'https://www.askalert.com/auth/claim/?token=' || (public.create_whatsapp_claim_token(r.id, 'buyer_claim')->>'token');$o$, $n$v_token := public.create_whatsapp_claim_token(r.id, 'buyer_claim')->>'token';
    v_url := 'https://www.askalert.com/auth/claim/?token=' || v_token;$n$,
  $o$  v_url text;$o$, $n$  v_url text;
  v_token text;$n$,
  $o$jsonb_build_object('request_ref', r.request_ref, 'claim_url', v_url)$o$, $n$jsonb_build_object('request_ref', r.request_ref), 'templateButtonValue', v_token$n$]);
select public.migration_patch('531', 'public.request_enqueue_vendor_lead_whatsapp_pre110(uuid, uuid, text, text, text, text, integer)', array[
  $o$where t.name = 'askalert_vendor_lead'$o$, $n$where t.name in ('askalert_vendor_lead', 'askalert_vendor_lead_v2')$n$]);
select public.migration_patch('531', 'public.chat_media_template(uuid, text, text, text, text, uuid)', array[
  $o$AS $function$
begin$o$, $n$AS $function$
declare
  -- The link says which side reads it.
  v_side text := case when p_url like '/vendor/%' then '_vendor' else '' end;
begin$n$,
  $o$where t.name = 'askalert_chat_media' and$o$, $n$where t.name = 'askalert_chat_media' || v_side and$n$,
  $o$public.wa_live_template('askalert_chat_media', 'en')$o$, $n$public.wa_live_template('askalert_chat_media' || v_side, 'en')$n$,
  $o$'notificationEvent', 'chat_media', 'templateName', 'askalert_chat_media', 'templateValues',$o$, $n$'notificationEvent', 'chat_media' || v_side, 'templateName', 'askalert_chat_media' || v_side, 'templateButtonValue', p_conversation_id::text, 'templateValues',$n$,
  $o$'kind', p_kind, 'chat_url', 'https://www.askalert.com' || p_url)$o$, $n$'kind', p_kind)$n$]);
