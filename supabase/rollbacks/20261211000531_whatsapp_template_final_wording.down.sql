-- Undo 531. Put the older process-jobs back first. A template that was approved in the meantime is only taken out of our list, not out of Meta.
select public.migration_patch('531', 'public.plan_tell_whatsapp(uuid, text, text, text, text, text, boolean)', array[
  $o$where name = case when p_ended then 'askalert_plan_ended' else 'askalert_plan_ending' end || v_side and status$o$, $n$where name = case when p_ended then 'askalert_plan_ended' else 'askalert_plan_ending' end and status$n$,
  $o$'templateName', case when p_ended then 'askalert_plan_ended' else 'askalert_plan_ending' end || v_side,$o$, $n$'templateName', case when p_ended then 'askalert_plan_ended' else 'askalert_plan_ending' end,$n$,
  $o$'notificationEvent', case when p_ended then 'plan_ended' else 'plan_ending' end || v_side,$o$, $n$'notificationEvent', case when p_ended then 'plan_ended' else 'plan_ending' end,$n$,
  $o$'end_date', p_date)$o$, $n$'end_date', p_date, 'plan_url', v_url)$n$,
  $o$else '/app/plan/' end;
  v_side text := case p_mode when 'vendor' then '_vendor' else '' end;$o$, $n$else '/app/plan/' end;$n$]);
select public.migration_patch('531', 'public.whatsapp_run_account_reminders(timestamptz, integer)', array[
  $o$v_token := public.create_whatsapp_claim_token(r.id, 'buyer_claim')->>'token';
    v_url := 'https://www.askalert.com/auth/claim/?token=' || v_token;$o$, $n$v_url := 'https://www.askalert.com/auth/claim/?token=' || (public.create_whatsapp_claim_token(r.id, 'buyer_claim')->>'token');$n$,
  $o$  v_url text;
  v_token text;$o$, $n$  v_url text;$n$,
  $o$jsonb_build_object('request_ref', r.request_ref), 'templateButtonValue', v_token$o$, $n$jsonb_build_object('request_ref', r.request_ref, 'claim_url', v_url)$n$]);
select public.migration_patch('531', 'public.request_enqueue_vendor_lead_whatsapp_pre110(uuid, uuid, text, text, text, text, integer)', array[
  $o$where t.name in ('askalert_vendor_lead', 'askalert_vendor_lead_v2')$o$, $n$where t.name = 'askalert_vendor_lead'$n$]);
select public.migration_patch('531', 'public.chat_media_template(uuid, text, text, text, text, uuid)', array[
  $o$AS $function$
declare
  -- The link says which side reads it.
  v_side text := case when p_url like '/vendor/%' then '_vendor' else '' end;
begin$o$, $n$AS $function$
begin$n$,
  $o$where t.name = 'askalert_chat_media' || v_side and$o$, $n$where t.name = 'askalert_chat_media' and$n$,
  $o$public.wa_live_template('askalert_chat_media' || v_side, 'en')$o$, $n$public.wa_live_template('askalert_chat_media', 'en')$n$,
  $o$'notificationEvent', 'chat_media' || v_side, 'templateName', 'askalert_chat_media' || v_side, 'templateButtonValue', p_conversation_id::text, 'templateValues',$o$, $n$'notificationEvent', 'chat_media', 'templateName', 'askalert_chat_media', 'templateValues',$n$,
  $o$'kind', p_kind)$o$, $n$'kind', p_kind, 'chat_url', 'https://www.askalert.com' || p_url)$n$]);

delete from public.whatsapp_templates where language_code = 'en' and name in ('askalert_plan_ending_vendor', 'askalert_plan_ended_vendor', 'askalert_vendor_lead_v2', 'askalert_booking_paid_buyer', 'askalert_quotes_ready_v2', 'askalert_inspection_fee_receipt_v2', 'askalert_chat_message', 'askalert_chat_message_vendor', 'askalert_chat_media_vendor', 'askalert_booking_update', 'askalert_booking_update_vendor', 'askalert_booking_cancelled', 'askalert_booking_cancelled_vendor', 'askalert_refund_update', 'askalert_request_update');
update public.whatsapp_templates t set body = v.body, variable_names = v.names, example_values = v.examples::jsonb, buttons = '[]'::jsonb, audience = v.audience, notification_event = v.event, status = 'draft'
  from (values
  ('askalert_request_saved', 'Update on your AskAlert request {{request_ref}}: it is saved, but it cannot go to vendors yet because no account is linked. Link your account here: {{claim_url}}. Reply STOP to stop messages.', array['request_ref', 'claim_url'], '{"request_ref":"WA-99YVPZ","claim_url":"https://www.askalert.com/auth/claim/?token=Qm7xT2vK9dLpR4sW"}', 'buyer', 'account_link_reminder'),
  ('askalert_plan_ending', 'Hi {{name}}, your AskAlert {{plan_name}} plan ends on {{end_date}}. It does not renew automatically. To renew, open {{plan_url}}. Reply STOP to stop messages.', array['name', 'plan_name', 'end_date', 'plan_url'], '{"name":"Ada","plan_name":"Starter","end_date":"12 Jan 2027","plan_url":"https://www.askalert.com/app/plan/"}', 'both', 'plan_ending'),
  ('askalert_plan_ended', 'Hi {{name}}, your AskAlert {{plan_name}} plan ended on {{end_date}}. To renew, open {{plan_url}}. Reply STOP to stop messages.', array['name', 'plan_name', 'end_date', 'plan_url'], '{"name":"Ada","plan_name":"Starter","end_date":"12 Jan 2027","plan_url":"https://www.askalert.com/app/plan/"}', 'both', 'plan_ended'),
  ('askalert_chat_media', 'You have a new {{kind}} from {{name}} in your AskAlert chat. Open it here: {{chat_url}}. Reply STOP to stop messages.', array['kind', 'name', 'chat_url'], '{"kind":"photo","name":"Ada","chat_url":"https://www.askalert.com/app/chat/open/?id=3f1c2a4e-0000-4000-8000-000000000000"}', 'both', 'chat_media'),
  ('askalert_security_notice', 'Hi {{name}}, {{change}} on your AskAlert account. If this was not you, reset your password now: {{reset_url}}. Reply STOP to stop messages.', array['name', 'change', 'reset_url'], '{"name":"Ada","change":"two-factor authentication was turned off","reset_url":"https://www.askalert.com/auth/forgot-password/"}', 'buyer', 'account_security')
  ) v(name, body, names, examples, audience, event)
 where t.name = v.name and t.language_code = 'en';
alter table public.whatsapp_templates drop column replaces;
