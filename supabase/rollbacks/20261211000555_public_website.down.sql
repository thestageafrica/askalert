-- Takes 555 back. Roll the web and admin apps back first. The website contact details and every newsletter address are lost:
-- export the Subscribers list from Admin before running this.
drop trigger if exists newsletter_switch_guard on public.feature_switches;
drop function if exists public.newsletter_switch_guard();
drop function if exists public.admin_newsletter_subscribers(text, text, integer, integer, boolean);
drop function if exists public.service_newsletter_unsubscribe(uuid);
drop function if exists public.service_newsletter_confirm(uuid, text);
drop function if exists public.service_newsletter_subscribe(text, text, text);
drop function if exists public.service_newsletter_mail_checked(boolean, text[]);
drop function if exists public.service_newsletter_ready();
drop function if exists public.newsletter_service_only();
drop table if exists public.newsletter_subscribers;
delete from public.app_settings where key = 'newsletter_mail_check';
drop function if exists public.public_website();
drop function if exists public.admin_save_website_settings(jsonb);
drop function if exists public.admin_website_settings();
drop function if exists public.website_settings_json(public.website_settings);
drop function if exists public.website_phone(text);
drop table if exists public.website_settings;
delete from public.feature_switches where key in ('floating_whatsapp_enabled', 'install_prompt_enabled', 'newsletter_enabled', 'buyer_banner_art', 'contact_draft_banner');
notify pgrst, 'reload schema';
