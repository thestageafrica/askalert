-- The security notice for outside the 24-hour window.

-- A draft only: nothing sends it. For a security notice outside the 24-hour window.
insert into public.whatsapp_templates (name, language_code, category, body, variable_names, buttons, example_values, audience, notification_event, plan_requirement, status)
values ('askalert_security_notice', 'en', 'UTILITY',
  'Hi {{name}}, {{change}} on your AskAlert account. If this was not you, reset your password now: {{reset_url}}. Reply STOP to stop messages.',
  array['name', 'change', 'reset_url'], '[]'::jsonb,
  '{"name":"Ada","change":"two-factor authentication was turned off","reset_url":"https://www.askalert.com/auth/forgot-password/"}'::jsonb,
  'buyer', 'account_security', null, 'draft')
on conflict (name, language_code) do nothing;

notify pgrst, 'reload schema';
