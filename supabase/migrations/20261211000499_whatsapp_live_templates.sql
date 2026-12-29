-- WhatsApp templates: our registry says what is live in Meta, and Admin shows both side by side.
-- * whatsapp_live_templates keeps what Meta has (text, category, buttons, variable style). It starts with the list copied from
--   WhatsApp Manager on 29 December 2026; every Sync now replaces it. Buttons are not known until the first sync.
-- * Our texts are set to the live texts. A body keeps variable names, and variable_names gives their order: the name in place n is
--   {{n}} in Meta. The sender fills them by position, without names.
-- * A template whose live category is not ours, or that is marked "do not use", can never be 'approved', which stops every sender.

create table public.whatsapp_live_templates (
  name text not null,
  language text not null,
  category text,
  status text not null check (status in ('draft', 'submitted', 'approved', 'rejected', 'paused', 'disabled')),
  body text,
  -- Null: not read from Meta yet.
  buttons jsonb,
  variable_style text check (variable_style in ('numbered', 'named', 'none')),
  meta_template_id text,
  -- Null: from the copied list, not from a sync.
  synced_at timestamptz,
  primary key (name, language)
);
alter table public.whatsapp_live_templates enable row level security;
create policy whatsapp_live_templates_staff_read on public.whatsapp_live_templates for select to authenticated
  using (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']));
revoke all on public.whatsapp_live_templates from public, anon, authenticated;
grant select on public.whatsapp_live_templates to authenticated;
grant all on public.whatsapp_live_templates to service_role;

insert into public.whatsapp_live_templates (name, language, category, status, body, variable_style) values
  ('askalert_waiting_expired', 'en', 'UTILITY', 'approved', 'Your request {{1}} has expired and was not sent to vendors, because no account was linked in time.', 'numbered'),
  ('askalert_account_link_reminder', 'en', 'MARKETING', 'approved', 'Your request {{1}} is saved and will go to vendors once your account is linked.', 'numbered'),
  ('askalert_waiting_confirm', 'en', 'UTILITY', 'approved', 'Your account is linked. Request {{1}} was saved on {{2}}. Should we still send it to vendors?', 'numbered'),
  ('askalert_job_price_ready_vendor', 'en', 'UTILITY', 'approved', 'Hi {{1}}, the customer replied about your job price for {{2}}. Open the booking to review it.', 'numbered'),
  ('askalert_inspection_choice_vendor', 'en', 'UTILITY', 'approved', 'Hi {{1}}, about the {{2}} booking: the inspection step can be skipped if you both agree. Open the booking to answer.', 'numbered'),
  ('askalert_inspection_reminder_vendor', 'en', 'UTILITY', 'approved', 'Hi {{1}}, a reminder: you have an inspection for {{2}} on {{3}} at {{4}}. Review Now!', 'numbered'),
  ('askalert_vendor_offer', 'en', 'UTILITY', 'approved', 'Update on your AskAlert request {{1}}: {{2}} has sent a {{3}} for {{4}}. Open AskAlert to review it.', 'numbered'),
  ('askalert_bank_review_result', 'en', 'UTILITY', 'approved', 'Hi {{1}}, we checked the payout account ending {{2}} that you sent on WhatsApp. Result: {{3}}. Open AskAlert to finish setting it up or to try another account.', 'numbered'),
  ('askalert_bank_changed', 'en', 'UTILITY', 'approved', 'Hi {{1}}, the payout account on your AskAlert profile was changed to one ending {{2}}. Payouts are paused until {{3}} as a safety check. If this was not you, open AskAlert now to review it.', 'numbered'),
  ('askalert_visit_photo_ready', 'en', 'UTILITY', 'approved', 'Hi {{1}}, {{2}} sent a photo of who is coming for {{3}}, booking {{4}}. Open the booking to check it before they arrive.', 'numbered'),
  ('askalert_inspection_fee_receipt', 'en', 'UTILITY', 'approved', 'Hi {{1}}, we received your inspection fee of {{2}} for booking {{3}} ({{4}}). Your inspection with {{5}} is set for {{6}}. Review booking', 'numbered'),
  ('askalert_visit_late_vendor', 'en', 'UTILITY', 'approved', 'Hi {{1}}, the buyer is waiting for your {{2}} inspection that was set for {{3}}. Please check in on AskAlert, or message the buyer to say when you will arrive.', 'numbered'),
  ('askalert_visit_late_buyer', 'en', 'UTILITY', 'approved', 'Hi {{1}}, {{2}} has not checked in yet for your {{3}} inspection set for {{4}}. You can ask them where they are on AskAlert chat. Nothing is cancelled automatically.', 'numbered'),
  ('askalert_job_done_confirm', 'en', 'UTILITY', 'approved', 'Hi {{1}}, {{2}} marked your {{3}} job as done. Please confirm it, or report an issue, in the app.', 'numbered'),
  ('askalert_change_request', 'en', 'UTILITY', 'approved', 'Hi {{1}}, {{2}} asks for {{3}} more for extra work on {{4}}. Open the request to approve or decline.', 'numbered'),
  ('askalert_inspection_reminder', 'en', 'UTILITY', 'approved', 'Hi {{1}}, a reminder: your inspection for {{2}} is on {{3}} at {{4}}. See details.', 'numbered'),
  ('askalert_job_price_ready', 'en', 'UTILITY', 'approved', 'Hi {{1}}, {{2}} sent a job price of {{3}} for {{4}}. Open the request to accept, negotiate or decline.', 'numbered'),
  ('askalert_payment_due', 'en', 'UTILITY', 'approved', 'Hi {{1}}, a payment of {{2}} for {{3}} is due. Check the breakdown and pay on AskAlert.', 'numbered'),
  ('askalert_inspection_choice', 'en', 'UTILITY', 'approved', 'Hi {{1}}, about your {{2}} booking: the inspection step can be skipped if you both agree. Open the request to answer.', 'numbered'),
  ('askalert_signin_link', 'en', 'UTILITY', 'approved', 'Update on your AskAlert account request {{1}}: your access link is ready for {{2}}. Open the app to view your account details.', 'numbered'),
  ('askalert_vendor_lead_digest', 'en', 'UTILITY', 'approved', 'AskAlert vendor status update for {{1}}: you have {{2}} assigned open tickets in {{3}} pending a response. Check your active queue in the vendor portal.', 'numbered'),
  ('askalert_plug_reward_earned', 'en', 'UTILITY', 'approved', 'Hi {{1}}, your referral reward of {{2}} has been credited to your AskAlert account. Open the app to view your balance.', 'numbered'),
  ('askalert_vendor_document_expiring', 'en', 'UTILITY', 'approved', 'Hi {{1}}, your {{2}} on AskAlert expires on {{3}}. Upload a renewed copy to keep receiving leads.', 'numbered'),
  ('askalert_payout_sent', 'en', 'UTILITY', 'approved', 'A payout of {{1}} for booking {{2}} has been sent to your bank account ending in {{3}}. Tap below to view payouts.', 'numbered'),
  ('askalert_payment_received_vendor', 'en', 'UTILITY', 'approved', 'Payment received for booking {{1}} ({{2}}). Open your vendor hub to view the booking schedule and next steps.', 'numbered'),
  ('askalert_quote_accepted', 'en', 'UTILITY', 'approved', 'Good news {{1}}, your quote for {{2}} was accepted. Booking reference: {{3}} for {{4}} in {{5}}. Tap below to view booking.', 'numbered'),
  ('askalert_vendor_needs_info', 'en', 'UTILITY', 'approved', 'Hi {{1}}, we need one more detail to finish reviewing your AskAlert vendor profile: {{2}}. Open your onboarding checklist to update it.', 'numbered'),
  ('askalert_vendor_approved', 'en', 'UTILITY', 'approved', 'Congratulations {{1}}, your AskAlert vendor profile is approved. You can now receive buyer leads in {{2}} and nearby.', 'numbered'),
  ('askalert_review_request', 'en', 'UTILITY', 'approved', 'Hi {{1}}, how did {{2}} do on booking {{3}}? Tap below to leave a quick rating and help other buyers.', 'numbered'),
  ('askalert_balance_due', 'en', 'UTILITY', 'approved', 'Hi {{1}}, a balance payment of {{2}} is due for booking {{3}} ({{4}}) by {{5}}. Complete it safely in the app.', 'numbered'),
  ('askalert_inspection_quote_ready', 'en', 'UTILITY', 'approved', 'Hi {{1}}, {{2}} has submitted the on-site quote of {{3}} for request {{4}}. Review and approve or decline it in the app.', 'numbered'),
  ('askalert_request_expired', 'en', 'UTILITY', 'approved', 'Hi {{1}}, we did not receive vendor replies yet for request {{2}} ({{3}}). You can widen your search area or edit the request in the app.', 'numbered'),
  ('askalert_inspection_scheduled', 'en', 'UTILITY', 'approved', 'Hi {{1}}, your site inspection with {{2}} for {{3}} is scheduled for {{4}} at {{5}}. Share your check-in code in the app when they arrive.', 'numbered'),
  ('askalert_account_verified', 'en', 'UTILITY', 'approved', 'Hi {{1}}, your WhatsApp number is now verified on AskAlert. Open the app to track your requests or start a new one.', 'numbered'),
  ('askalert_vendor_lead_reminder', 'en', 'UTILITY', 'approved', 'Update on your open AskAlert lead {{1}}: the buyer still needs {{2}} in {{3}}. This lead remains open until {{4}}. Reply below to send a quote or decline.', 'numbered'),
  ('askalert_claim_update', 'en', 'UTILITY', 'approved', 'Update on claim {{1}}: {{2}}. Open the claim for next steps.', 'numbered'),
  ('askalert_job_reminder', 'en', 'UTILITY', 'approved', 'Reminder from AskAlert: your {{1}} job is scheduled for {{2}} at {{3}}. Your booking reference is {{4}}. Follow up.', 'numbered'),
  ('askalert_payment_update', 'en', 'UTILITY', 'approved', 'Update on your AskAlert booking {{1}}: {{2}}. Open the booking in the app for the latest details.', 'numbered'),
  ('askalert_booking_confirmed', 'en', 'UTILITY', 'approved', 'Booking {{1}} is confirmed: {{2}} on {{3}} in {{4}}. Open your booking for details.', 'numbered'),
  ('askalert_quotes_ready', 'en', 'UTILITY', 'approved', 'Hi {{1}}, {{2}} vendors have replied to your request {{3}}. Review and compare their quotes in the app.', 'numbered'),
  ('askalert_vendor_lead', 'en', 'UTILITY', 'approved', 'New AskAlert lead {{1}}: a buyer needs {{2}} for {{3}} in {{4}}. Please reply below to quote, use your rate card, or decline this lead.', 'numbered'),
  ('askalert_request_received', 'en', 'UTILITY', 'approved', 'Hi {{1}}, we have received your request {{2}} for {{3}} in {{4}}. We are contacting vendors now and will update you here.', 'numbered'),
  ('hello_world', 'en_US', 'UTILITY', 'approved', 'Welcome and congratulations!! This message demonstrates your ability to send a WhatsApp message notification from the Cloud API, hosted by Meta. Thank you for taking the time to test with us.', 'none');

alter table public.whatsapp_templates add column do_not_use text;

-- Our text as Meta shows it: {{name}} becomes {{1}}, {{2}} and so on, in the order of variable_names.
create function public.wa_numbered_body(p_body text, p_names text[]) returns text
language plpgsql immutable set search_path to 'public' as $$
declare
  v text := p_body;
begin
  for i in 1 .. coalesce(array_length(p_names, 1), 0) loop
    v := replace(v, '{{' || p_names[i] || '}}', '{{' || i || '}}');
  end loop;
  return v;
end;
$$;

-- The live copy of a registered template: the same language first, then any other kind of English.
create function public.wa_live_template(p_name text, p_language text) returns public.whatsapp_live_templates
language sql stable security definer set search_path to 'public' as $$
  select l from public.whatsapp_live_templates l
   where l.name = p_name and (l.language = p_language or (p_language like 'en%' and l.language like 'en%'))
   order by (l.language = p_language) desc, l.language limit 1;
$$;

create function public.whatsapp_template_guard() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  v_live text := (public.wa_live_template(new.name, new.language_code)).category;
begin
  if new.status = 'approved' and (new.do_not_use is not null or (v_live is not null and v_live <> new.category)) then
    new.status := 'disabled';
    new.rejection_reason := coalesce(new.do_not_use, 'category changed by Meta: ' || lower(v_live));
  end if;
  return new;
end;
$$;
create trigger whatsapp_templates_guard before insert or update on public.whatsapp_templates
  for each row execute function public.whatsapp_template_guard();

update public.whatsapp_templates t set body = v.body, variable_names = v.names
  from (values
  ('askalert_account_link_reminder', 'Your request {{request_ref}} is saved and will go to vendors once your account is linked.', array['request_ref']::text[]),
  ('askalert_bank_review_result', 'Hi {{name}}, we checked the payout account ending {{last4}} that you sent on WhatsApp. Result: {{result}}. Open AskAlert to finish setting it up or to try another account.', array['name', 'last4', 'result']::text[]),
  ('askalert_booking_confirmed', 'Booking {{booking_ref}} is confirmed: {{service}} on {{date}} in {{location}}. Open your booking for details.', array['booking_ref', 'service', 'date', 'location']::text[]),
  ('askalert_inspection_fee_receipt', 'Hi {{name}}, we received your inspection fee of {{amount}} for booking {{booking_ref}} ({{service}}). Your inspection with {{vendor_first_name}} is set for {{visit_when}}. Review booking', array['name', 'amount', 'booking_ref', 'service', 'vendor_first_name', 'visit_when']::text[]),
  ('askalert_inspection_reminder', 'Hi {{name}}, a reminder: your inspection for {{service}} is on {{visit_date}} at {{visit_time}}. See details.', array['name', 'service', 'visit_date', 'visit_time']::text[]),
  ('askalert_inspection_reminder_vendor', 'Hi {{name}}, a reminder: you have an inspection for {{service}} on {{visit_date}} at {{visit_time}}. Review Now!', array['name', 'service', 'visit_date', 'visit_time']::text[]),
  ('askalert_job_reminder', 'Reminder from AskAlert: your {{service}} job is scheduled for {{date}} at {{time}}. Your booking reference is {{booking_ref}}. Follow up.', array['service', 'date', 'time', 'booking_ref']::text[]),
  ('askalert_payment_update', 'Update on your AskAlert booking {{booking_ref}}: {{status_text}}. Open the booking in the app for the latest details.', array['booking_ref', 'status_text']::text[]),
  ('askalert_request_received', 'Hi {{name}}, we have received your request {{request_ref}} for {{service}} in {{location}}. We are contacting vendors now and will update you here.', array['name', 'request_ref', 'service', 'location']::text[]),
  ('askalert_review_request', 'Hi {{name}}, how did {{vendor_first_name}} do on booking {{booking_ref}}? Tap below to leave a quick rating and help other buyers.', array['name', 'vendor_first_name', 'booking_ref']::text[]),
  ('askalert_waiting_confirm', 'Your account is linked. Request {{request_ref}} was saved on {{saved_on}}. Should we still send it to vendors?', array['request_ref', 'saved_on']::text[]),
  ('askalert_waiting_expired', 'Your request {{request_ref}} has expired and was not sent to vendors, because no account was linked in time.', array['request_ref']::text[])
  ) v(name, body, names)
 where t.name = v.name and t.language_code = 'en';

update public.whatsapp_templates set example_values = '{"request_ref": "WA-99YVPZ", "saved_on": "12 Dec"}'
 where name = 'askalert_waiting_confirm' and language_code = 'en';
update public.whatsapp_templates set example_values = '{"request_ref": "WA-99YVPZ"}'
 where name in ('askalert_waiting_expired', 'askalert_account_link_reminder') and language_code = 'en';
update public.whatsapp_templates set do_not_use = 'category changed by Meta, do not use', notification_event = null
 where name = 'askalert_account_link_reminder' and language_code = 'en';

-- Not live yet. Its text names the kind first, and Meta numbers the variables in the order of the text.
update public.whatsapp_templates set variable_names = array['kind', 'name', 'chat_url'] where name = 'askalert_chat_media' and language_code = 'en';

-- The Utility replacement. A draft: nothing is sent with it until Meta approves it (docs/META_TEMPLATE_SUBMISSION.md).
insert into public.whatsapp_templates (name, language_code, category, body, variable_names, example_values, audience, notification_event, status) values
  ('askalert_request_saved', 'en', 'UTILITY',
   'Update on your AskAlert request {{request_ref}}: it is saved, but it cannot go to vendors yet because no account is linked. Link your account here: {{claim_url}}. Reply STOP to stop messages.',
   array['request_ref', 'claim_url'], '{"request_ref": "WA-99YVPZ", "claim_url": "https://www.askalert.com/auth/claim/?token=Qm7xT2vK9dLpR4sW"}',
   'buyer', 'account_link_reminder', 'draft')
on conflict (name, language_code) do nothing;

-- The three messages send what the live texts ask for.
select public.migration_patch('499', 'public.request_waiting_message(uuid, text, text, text, text, jsonb)', array[
  $o$'request_ref', v_r.request_ref)$o$, $n$'request_ref', v_r.request_ref,
        'saved_on', to_char(v_r.created_at at time zone 'Africa/Lagos', 'FMDD Mon'))$n$]);
select public.migration_patch('499', 'public.whatsapp_run_account_reminders(timestamptz, integer)', array[
  $o$'templateName', 'askalert_account_link_reminder'$o$, $n$'templateName', 'askalert_request_saved'$n$,
  $o$jsonb_build_object('name', coalesce(nullif(r.wa_profile_name, ''), 'there'), 'request_ref', r.request_ref, 'claim_url', v_url)$o$,
  $n$jsonb_build_object('request_ref', r.request_ref, 'claim_url', v_url)$n$]);

-- What Sync now read from Meta. Service role only. With the whole list, a template that is no longer there stops being live.
create function public.record_live_templates(p_rows jsonb, p_complete boolean) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare
  v_updated integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'invalid_value' using errcode = '22023';
  end if;
  insert into public.whatsapp_live_templates as l (name, language, category, status, body, buttons, variable_style, meta_template_id, synced_at)
  select distinct on (r.name, r.language) r.name, r.language, r.category, r.status, r.body, coalesce(r.buttons, '[]'::jsonb), r.variable_style, r.meta_template_id, now()
    from jsonb_to_recordset(p_rows) as r(name text, language text, category text, status text, body text, buttons jsonb, variable_style text, meta_template_id text)
  on conflict (name, language) do update set category = excluded.category, status = excluded.status, body = excluded.body, buttons = excluded.buttons,
    variable_style = excluded.variable_style, meta_template_id = excluded.meta_template_id, synced_at = excluded.synced_at;
  -- An empty answer is never taken as "Meta has nothing".
  if p_complete and jsonb_array_length(p_rows) > 0 then
    delete from public.whatsapp_live_templates l
     where not exists (select 1 from jsonb_array_elements(p_rows) r where r ->> 'name' = l.name and r ->> 'language' = l.language);
    update public.whatsapp_templates t set status = 'draft', updated_at = now()
     where t.status = 'approved' and (public.wa_live_template(t.name, t.language_code)).name is null;
  end if;
  update public.whatsapp_templates t
     set status = l.status, meta_template_id = coalesce(l.meta_template_id, t.meta_template_id), last_synced_at = l.synced_at, updated_at = now(),
         rejection_reason = (select r ->> 'rejection_reason' from jsonb_array_elements(p_rows) r where r ->> 'name' = l.name and r ->> 'language' = l.language limit 1)
    from public.whatsapp_live_templates l
   where l.name = t.name and l.language = (public.wa_live_template(t.name, t.language_code)).language
     and exists (select 1 from jsonb_array_elements(p_rows) r where r ->> 'name' = l.name and r ->> 'language' = l.language);
  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

-- Our templates next to the live ones, what differs, and the live ones the code does not know. Texts and names only.
create function public.admin_live_templates() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'synced_at', (select max(synced_at) from public.whatsapp_live_templates),
    'templates', (select coalesce(jsonb_object_agg(x.name, jsonb_build_object(
        'live_status', (x.l).status, 'live_category', (x.l).category, 'live_body', (x.l).body, 'live_buttons', (x.l).buttons, 'variable_style', (x.l).variable_style,
        'our_body', x.ours, 'do_not_use', x.do_not_use,
        'category_differs', (x.l).name is not null and (x.l).category is distinct from x.category,
        'differs', case when (x.l).name is null then '[]'::jsonb else to_jsonb(array_remove(array[
          case when (x.l).body is distinct from x.ours then 'text' end,
          case when (x.l).variable_style = 'named' then 'variables have names' end,
          case when (x.l).language <> x.language_code then 'language' end,
          case when (x.l).buttons is not null and (select coalesce(jsonb_agg(jsonb_build_array(b ->> 'type', b ->> 'text', b ->> 'url')), '[]'::jsonb) from jsonb_array_elements((x.l).buttons) b)
            <> (select coalesce(jsonb_agg(jsonb_build_array(b ->> 'type', b ->> 'text', b ->> 'url')), '[]'::jsonb) from jsonb_array_elements(x.buttons) b) then 'buttons' end], null)) end)), '{}'::jsonb)
      from (select t.name, t.category, t.language_code, t.buttons, t.do_not_use, public.wa_numbered_body(t.body, t.variable_names) as ours,
                   public.wa_live_template(t.name, t.language_code) as l from public.whatsapp_templates t) x),
    'unknown', (select coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'language', l.language, 'category', l.category, 'status', l.status, 'body', l.body) order by l.name), '[]'::jsonb)
      from public.whatsapp_live_templates l where not exists (select 1 from public.whatsapp_templates t where t.name = l.name)));
end;
$$;

-- Health: a template in use that Meta moved to another category is a problem. One we already stopped using is only listed.
select public.migration_patch('499', 'public.health_rows()', array[
  $o$  -- Payments.
  select max(received_at)$o$, $n$  select count(*) filter (where t.do_not_use is null), count(*) filter (where t.do_not_use is not null),
         coalesce(jsonb_agg(jsonb_build_object('name', t.name || ': ' || lower(l.category) || ' in Meta', 'count', 1) order by t.name), '[]'::jsonb)
    into n_a, n_b, v_dead
    from public.whatsapp_templates t cross join lateral public.wa_live_template(t.name, t.language_code) l
   where l.name is not null and l.category is distinct from t.category;
  v_rows := v_rows || public.health_row('whatsapp_templates', 'WhatsApp templates', n_a::integer, 0,
    (select max(synced_at) from public.whatsapp_live_templates),
    n_a || ' in use stopped because Meta changed the category, ' || n_b || ' already retired for that', v_dead);

  -- Payments.
  select max(received_at)$n$]);

revoke all on function public.wa_numbered_body(text, text[]), public.wa_live_template(text, text), public.whatsapp_template_guard(),
  public.record_live_templates(jsonb, boolean), public.admin_live_templates() from public, anon, authenticated;
grant execute on function public.record_live_templates(jsonb, boolean) to service_role;
grant execute on function public.admin_live_templates() to authenticated;

-- Runs the guard once over what is there.
update public.whatsapp_templates set status = status where status = 'approved';
notify pgrst, 'reload schema';
