-- Rollback for migration 155.
drop function if exists public.wa_vendor_template_flags();
drop function if exists public.set_wa_vendor_template_approved(text, boolean);
delete from public.app_settings where left(key, 19) = 'wa_vendor_template_';
delete from public.whatsapp_templates
 where name in ('askalert_inspection_reminder_vendor', 'askalert_inspection_choice_vendor',
                'askalert_job_price_ready_vendor', 'askalert_plug_reward_earned_vendor');
