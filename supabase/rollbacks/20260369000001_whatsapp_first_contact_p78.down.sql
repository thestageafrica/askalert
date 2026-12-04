-- Rollback for Prompt 78: WhatsApp first-contact flow

drop function if exists public.set_whatsapp_first_contact_settings(integer, jsonb);
drop function if exists public.get_whatsapp_first_contact_settings();
drop function if exists public.redeem_whatsapp_claim_token(text);
drop function if exists public.inspect_whatsapp_claim_token(text);
drop function if exists public.create_whatsapp_claim_token(uuid, text, uuid);

delete from public.app_settings
 where key in ('whatsapp.new_user_free_requests', 'whatsapp.first_contact_texts');

drop table if exists public.whatsapp_usage_events;
drop table if exists public.whatsapp_claim_tokens;
drop table if exists public.vendor_intake_drafts;

drop index if exists public.whatsapp_identities_state_idx;
alter table public.whatsapp_identities
  drop column if exists referral_attributed_at,
  drop column if exists referral_code_attributed,
  drop column if exists referral_credits,
  drop column if exists free_requests_used,
  drop column if exists identity_state;
