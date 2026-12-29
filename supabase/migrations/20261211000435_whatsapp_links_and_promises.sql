-- WhatsApp templates: every button opens the page it talks about, notices stop naming WhatsApp when nothing is sent there, and the
-- templates no code ever sends are removed.
-- Down: supabase/rollbacks/20261211000435_whatsapp_links_and_promises.down.sql

-- 1. Button links. {{1}} is the id of the request or booking, put in by the sender. A buyer's booking is shown on its request page.
update public.whatsapp_templates t
   set buttons = jsonb_set(t.buttons, '{0,url}', to_jsonb('https://www.askalert.com' || v.path)),
       -- Submitted with the old link: it has to be sent to Meta again.
       status = case when t.status = 'submitted' then 'draft' else t.status end
  from (values
    ('askalert_booking_confirmed', '/app/request/open/?id={{1}}'),
    ('askalert_change_request', '/app/request/open/?id={{1}}'),
    ('askalert_inspection_choice', '/app/request/open/?id={{1}}'),
    ('askalert_inspection_fee_receipt', '/app/request/open/?id={{1}}'),
    ('askalert_inspection_reminder', '/app/request/open/?id={{1}}'),
    ('askalert_inspection_scheduled', '/app/request/open/?id={{1}}'),
    ('askalert_inspection_quote_ready', '/app/request/open/?id={{1}}'),
    ('askalert_job_done_confirm', '/app/request/open/?id={{1}}'),
    ('askalert_job_price_ready', '/app/request/open/?id={{1}}'),
    ('askalert_payment_due', '/app/request/open/?id={{1}}'),
    ('askalert_visit_late_buyer', '/app/request/open/?id={{1}}'),
    ('askalert_visit_photo_ready', '/app/request/open/?id={{1}}'),
    ('askalert_quotes_ready', '/app/request/open/?id={{1}}'),
    ('askalert_request_received', '/app/request/open/?id={{1}}'),
    ('askalert_request_expired', '/app/request/open/?id={{1}}'),
    ('askalert_balance_due', '/app/request/open/?id={{1}}'),
    ('askalert_payment_update', '/app/request/open/?id={{1}}'),
    ('askalert_review_request', '/app/request/done/?id={{1}}'),
    ('askalert_claim_update', '/app/disputes/'),
    ('askalert_signin_link', '/app/account/'),
    ('askalert_payment_received_vendor', '/vendor/bookings/detail/?id={{1}}'),
    ('askalert_visit_late_vendor', '/vendor/bookings/detail/?id={{1}}'),
    ('askalert_bank_changed', '/vendor/account/payout/'),
    ('askalert_bank_review_result', '/vendor/account/payout/')
  ) as v(name, path)
 where t.name = v.name and t.buttons->0->>'url' is distinct from 'https://www.askalert.com' || v.path;

-- These open the buyer's page, so a vendor is only ever sent the vendor copy.
update public.whatsapp_templates set audience = 'buyer'
 where name in ('askalert_inspection_choice', 'askalert_inspection_reminder', 'askalert_job_price_ready');

-- 2. The booking sender needs the request, for the buyer's link.
do $$
declare d text := replace(pg_get_functiondef('public.booking_wa_claim(integer,integer)'::regprocedure), chr(13), '');
  a constant text := $a$jsonb_build_object('service_name', public.booking_service_label((v_item->>'booking_id')::uuid));$a$;
begin
  if position(a in d) = 0 then raise exception 'patch_target_missing'; end if;
  execute replace(d, a, $b$jsonb_build_object('service_name', public.booking_service_label((v_item->>'booking_id')::uuid),
      'request_id', (select m.request_id from public.bookings b join public.missions m on m.id = b.mission_id where b.id = (v_item->>'booking_id')::uuid));$b$);
end;
$$;

-- 3. Notices. A booking refund already has its own WhatsApp message (the booking event), and a payout has none.
update public.notification_templates set channels = channels - 'whatsapp' where event_key in ('payment.refund', 'payout.paid');
-- Template names that were never in the registry, or are not sent from the notice.
update public.notification_templates set wa_template = null where wa_template is not null;

-- 4. Registered, never sent, and covered by app, push and email.
delete from public.whatsapp_templates where name in (
  'askalert_quote_accepted', 'askalert_vendor_lead_reminder', 'askalert_vendor_lead_digest', 'askalert_payout_sent', 'askalert_account_verified',
  'askalert_vendor_approved', 'askalert_vendor_needs_info', 'askalert_vendor_document_expiring', 'askalert_plug_reward_earned', 'askalert_plug_reward_earned_vendor');
delete from public.app_settings where key = 'wa_vendor_template_askalert_plug_reward_earned_vendor';

-- 5. The answer to a pressed booking button says which page this person sees the booking on, so "in the app" opens their own side.
alter function public.booking_wa_apply(uuid, uuid, text, integer, text, jsonb) rename to booking_wa_apply_pre435;
create function public.booking_wa_apply(p_user_id uuid, p_booking_id uuid, p_action text, p_state_version integer, p_token_hash text, p_input jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_page text;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  select case p_user_id when b.vendor_user_id then '/vendor/bookings/detail/?id=' || b.id when b.buyer_user_id then '/app/request/open/?id=' || m.request_id end
    into v_page from public.bookings b left join public.missions m on m.id = b.mission_id where b.id = p_booking_id;
  return public.booking_wa_apply_pre435(p_user_id, p_booking_id, p_action, p_state_version, p_token_hash, p_input)
    || case when v_page is null then '{}'::jsonb else jsonb_build_object('page', v_page) end;
end;
$$;
revoke all on function public.booking_wa_apply(uuid, uuid, text, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.booking_wa_apply(uuid, uuid, text, integer, text, jsonb) to service_role;

-- 6. Texts Meta usually refuses: a variable at the start or the end, or words that sell in a Utility template. The variables are the same.
update public.whatsapp_templates t set body = v.body
  from (values
    ('askalert_chat_media', 'You have a new {{kind}} from {{name}} in your AskAlert chat. Open it here: {{chat_url}}. Reply STOP to stop messages.'),
    ('askalert_inspection_reminder', 'Hi {{name}}, a reminder: your inspection for {{service}} is on {{visit_date}} at {{visit_time}}. Open the request to see the details.'),
    ('askalert_inspection_reminder_vendor', 'Hi {{name}}, a reminder: you have an inspection for {{service}} on {{visit_date}} at {{visit_time}}. Open the booking to see the details.'),
    ('askalert_inspection_fee_receipt', 'Hi {{name}}, we received your inspection fee of {{amount}} for booking {{booking_ref}} ({{service}}). Your inspection with {{vendor_first_name}} is set for {{visit_when}}. Open the request to see the details.'),
    ('askalert_job_reminder', 'Reminder: your {{service}} is scheduled for {{date}} at {{time}}. The booking number is {{booking_ref}}. Open AskAlert to see the details.'),
    ('askalert_payment_update', 'Update on booking {{booking_ref}}: {{status_text}}. Open the request to see the payment.'),
    ('askalert_review_request', 'Hi {{name}}, how did {{vendor_first_name}} do on booking {{booking_ref}}? Tap below to leave a quick rating.'),
    ('askalert_booking_confirmed', 'Your AskAlert booking {{booking_ref}} is confirmed: {{service}} on {{date}} in {{location}}. Open the request to see the details and what happens next.'),
    ('askalert_request_received', 'Hi {{name}}, we have received your request {{request_ref}} for {{service}} in {{location}}. We are contacting vendors now and will update you here. Reply STOP to stop messages.')
  ) as v(name, body)
 where t.name = v.name;
update public.whatsapp_templates set example_values = example_values || '{"claim_url": "https://www.askalert.com/auth/claim/?token=Qm7xT2vK9dLpR4sW"}'::jsonb
 where name = 'askalert_account_link_reminder';
