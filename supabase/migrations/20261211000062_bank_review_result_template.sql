-- Template for the payout account decision when the vendor's 24-hour WhatsApp window has closed.
-- Registered as a draft for Meta review: the send gate (opt-out, entitlement, plan budget, quiet hours,
-- 24h window, template registry, maskContactDetails, usage_event) does not send a draft. Nothing is
-- wired to send it until Meta approves it and an admin sets it live.
-- The button is a Call to action link. Its URL is held on the template row (buttons), like the other
-- templates, so it can be changed there. payment_provider_settings.redirect_base_url is not used: it
-- defaults to askalert.ng. The in-window message is unchanged.
-- Down: supabase/rollbacks/20261211000062_bank_review_result_template.down.sql

insert into public.whatsapp_templates (
  name, language_code, category, body, variable_names, buttons, example_values,
  audience, notification_event, plan_requirement, status
) values (
  'askalert_bank_review_result', 'en', 'UTILITY',
  'Hi {{name}}, we checked the payout account ending {{last4}} that you sent on WhatsApp. The result is: {{result}}. Open AskAlert to finish setting it up or to try another account.',
  array['name','last4','result'],
  jsonb_build_array(jsonb_build_object(
    'type', 'url',
    'text', 'Finish setup',
    'url', 'https://www.askalert.com/vendor/account/payout/'
  )),
  '{"name":"Chidi","last4":"0004","result":"approved, you can finish setup now"}'::jsonb,
  'vendor', 'bank_review_result', null, 'draft'
)
on conflict (name, language_code) do nothing;
