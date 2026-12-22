-- Migration 170: the registry row for the WhatsApp template askalert_vendor_offer (UTILITY, en), approved at Meta.
-- The template exists at Meta but had no registry row, so the sender could not use it. The row is added as a draft: the approval
-- status is NOT set by hand, "Sync now" on the admin templates page sets it from Meta. Until then the notice is skipped with the
-- reason template_not_approved (buyer-deliveries), and never falls back to free text outside the 24-hour window.
-- Meta body: Update on your AskAlert request {{1}}: {{2}} has sent a {{3}} for {{4}}. Open AskAlert to review it.
--   1 request title, 2 vendor business name, 3 quote | updated quote | inspection offer, 4 the total the buyer is shown.
-- One URL button "View request", dynamic suffix = the request id. Down: supabase/rollbacks/20261211000170_register_vendor_offer_template.down.sql

insert into public.whatsapp_templates (
  name, language_code, category, body, variable_names, buttons, example_values, audience, notification_event, plan_requirement, status
) values (
  'askalert_vendor_offer', 'en', 'UTILITY',
  'Update on your AskAlert request {{request_title}}: {{vendor_name}} has sent a {{offer_kind}} for {{total}}. Open AskAlert to review it.',
  array['request_title','vendor_name','offer_kind','total'],
  '[{"type":"url","text":"View request","url":"https://www.askalert.com/app/request/open/?id={{1}}"}]'::jsonb,
  '{"request_title":"Generator repair","vendor_name":"Fakecool Services","offer_kind":"quote","total":"₦45,000"}'::jsonb,
  'buyer', 'vendor_offer', null, 'draft'
)
on conflict (name, language_code) do nothing;
