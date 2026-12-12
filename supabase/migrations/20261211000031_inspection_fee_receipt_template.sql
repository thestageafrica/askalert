-- The inspection fee WhatsApp note is reworded as a receipt for one booking, with its reference, so
-- Meta files it as Utility. It has a new name because Meta does not allow a name to be reused after
-- it has been categorised. The earlier draft is removed.
-- Down: supabase/rollbacks/20261211000031_inspection_fee_receipt_template.down.sql

delete from public.whatsapp_templates where name = 'askalert_inspection_booked' and status = 'draft';

insert into public.whatsapp_templates (
  name, language_code, category, body, variable_names, buttons, example_values,
  audience, notification_event, plan_requirement, status
) values
(
  'askalert_inspection_fee_receipt', 'en', 'UTILITY',
  'Hi {{name}}, we received your inspection fee of {{amount}} for booking {{booking_ref}} ({{service}}). Your inspection with {{vendor_first_name}} is set for {{visit_when}}.',
  array['name','amount','booking_ref','service','vendor_first_name','visit_when'],
  '[{"type":"url","text":"View booking","url":"https://www.askalert.com/app/requests"}]'::jsonb,
  '{"name":"Ada","amount":"NGN 5,000","booking_ref":"BK-936324","service":"AC servicing","vendor_first_name":"Chidi","visit_when":"13 Dec at 10:00 AM"}'::jsonb,
  'buyer', 'inspection_booked', null, 'draft'
)
on conflict (name, language_code) do nothing;
