-- Rollback for Prompt 79: second template pack, marketing opt-in, and template health

drop function if exists public.admin_template_health_summary();
drop function if exists public.admin_record_template_fallback(text, text, text);
drop function if exists public.record_marketing_template_send(text);
drop function if exists public.can_send_marketing_template(text, integer);
drop function if exists public.set_whatsapp_marketing_optin(boolean);

-- Restore the Prompt 54 sign-in row (still draft, never approved).
update public.whatsapp_templates
   set body = 'Here is your secure AskAlert sign-in link. It expires in {{minutes}} minutes. If you did not request it, ignore this message.',
       variable_names = array['minutes'],
       buttons = '[{"type":"url","text":"Sign in","url":"https://www.askalert.com/app"}]'::jsonb,
       example_values = '{"minutes":"15"}'::jsonb
 where name = 'askalert_signin_link'
   and language_code = 'en'
   and status in ('draft', 'rejected', 'disabled');

drop table if exists public.whatsapp_template_fallback_log;
drop table if exists public.whatsapp_marketing_consents;

delete from public.whatsapp_templates
 where name in (
   'askalert_account_verified',
   'askalert_inspection_scheduled',
   'askalert_inspection_quote_ready',
   'askalert_request_expired',
   'askalert_balance_due',
   'askalert_review_request',
   'askalert_vendor_approved',
   'askalert_vendor_needs_info',
   'askalert_quote_accepted',
   'askalert_payment_received_vendor',
   'askalert_payout_sent',
   'askalert_vendor_lead_digest',
   'askalert_vendor_document_expiring',
   'askalert_plug_reward_earned'
 );

alter table public.whatsapp_templates drop constraint if exists whatsapp_templates_category_check;
alter table public.whatsapp_templates
  add constraint whatsapp_templates_category_check check (category = 'UTILITY');

alter table public.whatsapp_templates drop constraint if exists whatsapp_templates_audience_check;
alter table public.whatsapp_templates
  add constraint whatsapp_templates_audience_check check (audience in ('buyer', 'vendor'));
