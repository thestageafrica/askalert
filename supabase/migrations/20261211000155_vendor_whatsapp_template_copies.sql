-- Migration 155: vendor copies of the WhatsApp templates whose button opens the buyer area, and the switch that turns each one on.
--
-- Four registered templates have a fixed button to https://www.askalert.com/app but can reach a vendor: askalert_inspection_reminder,
-- askalert_inspection_choice, askalert_job_price_ready (its job_counter_proposed rule goes to the vendor) and
-- askalert_plug_reward_earned. Each gets a copy named <name>_vendor, audience vendor, status draft, with a dynamic button that opens
-- the vendor's own page. Draft means the worker will not send it. Nothing changes for any vendor until BOTH are true: the template is
-- approved at Meta (whatsapp_templates.status = 'approved') and a super admin has marked the copy approved here (default false).
-- While the flag is false the worker keeps sending the original template, exactly as today.
--   * set_wa_vendor_template_approved(name, bool): super admin only, one audit row in global_switch_audit (key wa_vendor_template_<name>)
--   * wa_vendor_template_flags(): service role only, { name: bool } for the worker
-- The bodies carry no amount, budget or rate. Down: supabase/rollbacks/20261211000155_vendor_whatsapp_template_copies.down.sql

insert into public.whatsapp_templates (
  name, language_code, category, body, variable_names, buttons, example_values, audience, notification_event, plan_requirement, status
) values
(
  'askalert_inspection_reminder_vendor', 'en', 'UTILITY',
  'Hi {{name}}, a reminder: you have an inspection for {{service}} on {{visit_date}} at {{visit_time}}.',
  array['name','service','visit_date','visit_time'],
  '[{"type":"url","text":"Open booking","url":"https://www.askalert.com/vendor/bookings/detail/?id={{1}}"}]'::jsonb,
  '{"name":"Fakecool Services","service":"AC servicing","visit_date":"10 Dec","visit_time":"10:00 AM"}'::jsonb,
  'vendor', 'inspection_reminder_vendor', null, 'draft'
),
(
  'askalert_inspection_choice_vendor', 'en', 'UTILITY',
  'Hi {{name}}, about the {{service}} booking: the inspection step can be skipped if you both agree. Open the booking to answer.',
  array['name','service'],
  '[{"type":"url","text":"Open booking","url":"https://www.askalert.com/vendor/bookings/detail/?id={{1}}"}]'::jsonb,
  '{"name":"Fakecool Services","service":"AC servicing"}'::jsonb,
  'vendor', 'inspection_choice_vendor', null, 'draft'
),
(
  'askalert_job_price_ready_vendor', 'en', 'UTILITY',
  'Hi {{name}}, the customer replied about your job price for {{service}}. Open the booking to review it.',
  array['name','service'],
  '[{"type":"url","text":"Open booking","url":"https://www.askalert.com/vendor/bookings/detail/?id={{1}}"}]'::jsonb,
  '{"name":"Fakecool Services","service":"AC servicing"}'::jsonb,
  'vendor', 'job_price_ready_vendor', null, 'draft'
),
(
  'askalert_plug_reward_earned_vendor', 'en', 'UTILITY',
  'Hi {{name}}, a referral reward has been credited to your AskAlert account. Open AskAlert to view your balance.',
  array['name'],
  '[{"type":"url","text":"View balance","url":"https://www.askalert.com/vendor/account/"}]'::jsonb,
  '{"name":"Fakecool Services"}'::jsonb,
  'vendor', 'plug_reward_earned_vendor', null, 'draft'
)
on conflict (name, language_code) do nothing;

insert into public.app_settings (key, value) values
  ('wa_vendor_template_askalert_inspection_reminder_vendor', 'false'::jsonb),
  ('wa_vendor_template_askalert_inspection_choice_vendor', 'false'::jsonb),
  ('wa_vendor_template_askalert_job_price_ready_vendor', 'false'::jsonb),
  ('wa_vendor_template_askalert_plug_reward_earned_vendor', 'false'::jsonb)
on conflict (key) do nothing;

create or replace function public.set_wa_vendor_template_approved(p_template text, p_approved boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_template is null or p_approved is null then
    raise exception 'invalid_value' using errcode = '22023';
  end if;
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.whatsapp_templates t
     where t.name = p_template and t.audience = 'vendor' and t.name like '%\_vendor'
  ) then
    raise exception 'unknown_template' using errcode = '22023';
  end if;
  perform public.global_switch_write('wa_vendor_template_' || p_template, p_approved);
end;
$$;
revoke all on function public.set_wa_vendor_template_approved(text, boolean) from public, anon;
grant execute on function public.set_wa_vendor_template_approved(text, boolean) to authenticated;

create or replace function public.wa_vendor_template_flags()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_object_agg(substr(s.key, 20), (s.value #>> '{}')::boolean)
      from public.app_settings s
     where left(s.key, 19) = 'wa_vendor_template_' and jsonb_typeof(s.value) = 'boolean'
  ), '{}'::jsonb);
end;
$$;
revoke all on function public.wa_vendor_template_flags() from public, anon, authenticated;
grant execute on function public.wa_vendor_template_flags() to service_role;
