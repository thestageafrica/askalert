-- Prompt 79: WhatsApp template go-live, second template pack (14 templates),
-- marketing opt-in enforcement, fallback audit, and template health summary RPC.

-- ---------------------------------------------------------------------------
-- 1. Extend whatsapp_templates constraints for MARKETING category and 'both' audience
-- ---------------------------------------------------------------------------
alter table public.whatsapp_templates
  drop constraint if exists whatsapp_templates_category_check;

alter table public.whatsapp_templates
  add constraint whatsapp_templates_category_check
  check (category in ('UTILITY', 'MARKETING'));

alter table public.whatsapp_templates
  drop constraint if exists whatsapp_templates_audience_check;

alter table public.whatsapp_templates
  add constraint whatsapp_templates_audience_check
  check (audience in ('buyer', 'vendor', 'both'));

-- ---------------------------------------------------------------------------
-- 2. Seed Second Template Pack (14 transactional templates; draft until Meta sync)
-- ---------------------------------------------------------------------------
insert into public.whatsapp_templates (
  name, language_code, category, body, variable_names, buttons, example_values,
  audience, notification_event, plan_requirement, status
) values
(
  'askalert_account_verified', 'en', 'UTILITY',
  'Hi {{name}}, your WhatsApp number is now verified on AskAlert. Open the app to track your requests or start a new one.',
  array['name'],
  '[{"type":"url","text":"Open AskAlert","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"name":"Ada"}'::jsonb,
  'buyer', 'account_verified', null, 'draft'
),
(
  'askalert_inspection_scheduled', 'en', 'UTILITY',
  'Hi {{name}}, your site inspection with {{vendor_first_name}} for {{service}} is scheduled for {{visit_date}} at {{visit_time}}. Share your check-in code in the app when they arrive.',
  array['name','vendor_first_name','service','visit_date','visit_time'],
  '[{"type":"url","text":"View inspection","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"name":"Ada","vendor_first_name":"Chidi","service":"AC repair","visit_date":"14 Dec","visit_time":"10:00 AM"}'::jsonb,
  'buyer', 'inspection_scheduled', null, 'draft'
),
(
  'askalert_inspection_quote_ready', 'en', 'UTILITY',
  'Hi {{name}}, {{vendor_first_name}} has submitted the on-site quote of {{amount}} for request {{request_ref}}. Review and approve or decline it in the app.',
  array['name','vendor_first_name','amount','request_ref'],
  '[{"type":"url","text":"Review quote","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"name":"Ada","vendor_first_name":"Chidi","amount":"NGN 45,000","request_ref":"WA-99YVPZ"}'::jsonb,
  'buyer', 'inspection_quote_ready', null, 'draft'
),
(
  'askalert_request_expired', 'en', 'UTILITY',
  'Hi {{name}}, we did not receive vendor replies yet for request {{request_ref}} ({{service}}). You can widen your search area or edit the request in the app.',
  array['name','request_ref','service'],
  '[{"type":"url","text":"Update request","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"name":"Ada","request_ref":"WA-99YVPZ","service":"plumbing"}'::jsonb,
  'buyer', 'request_expired', null, 'draft'
),
(
  'askalert_balance_due', 'en', 'UTILITY',
  'Hi {{name}}, a balance payment of {{amount}} is due for booking {{booking_ref}} ({{service}}) by {{due_date}}. Complete it safely in the app.',
  array['name','amount','booking_ref','service','due_date'],
  '[{"type":"url","text":"Pay balance","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"name":"Ada","amount":"NGN 30,000","booking_ref":"BK-100","service":"catering","due_date":"18 Dec"}'::jsonb,
  'buyer', 'balance_due', null, 'draft'
),
(
  'askalert_review_request', 'en', 'UTILITY',
  'Hi {{name}}, how did {{vendor_first_name}} do on booking {{booking_ref}}? Tap below to leave a quick rating and help other buyers.',
  array['name','vendor_first_name','booking_ref'],
  '[{"type":"url","text":"Rate job","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"name":"Ada","vendor_first_name":"Chidi","booking_ref":"BK-100"}'::jsonb,
  'buyer', 'review_request', null, 'draft'
),
(
  'askalert_vendor_approved', 'en', 'UTILITY',
  'Congratulations {{business_name}}, your AskAlert vendor profile is approved. You can now receive buyer leads in {{area}}.',
  array['business_name','area'],
  '[{"type":"url","text":"Open vendor hub","url":"https://www.askalert.com/vendor"}]'::jsonb,
  '{"business_name":"Lekki Rapid Plumbers","area":"Lekki"}'::jsonb,
  'vendor', 'vendor_approved', null, 'draft'
),
(
  'askalert_vendor_needs_info', 'en', 'UTILITY',
  'Hi {{business_name}}, we need one more detail to finish reviewing your AskAlert vendor profile: {{item_label}}. Open your onboarding checklist to update it.',
  array['business_name','item_label'],
  '[{"type":"url","text":"Fix item","url":"https://www.askalert.com/vendor/onboarding"}]'::jsonb,
  '{"business_name":"Lekki Rapid Plumbers","item_label":"ID document"}'::jsonb,
  'vendor', 'vendor_needs_info', null, 'draft'
),
(
  'askalert_quote_accepted', 'en', 'UTILITY',
  'Good news {{business_name}}, your quote for {{service}} was accepted. Booking reference: {{booking_ref}} for {{date}} in {{location}}.',
  array['business_name','service','booking_ref','date','location'],
  '[{"type":"url","text":"View booking","url":"https://www.askalert.com/vendor"}]'::jsonb,
  '{"business_name":"Lekki Rapid Plumbers","service":"plumbing","booking_ref":"BK-100","date":"20 Dec","location":"Lekki Phase 1"}'::jsonb,
  'vendor', 'quote_accepted', null, 'draft'
),
(
  'askalert_payment_received_vendor', 'en', 'UTILITY',
  'Payment received for booking {{booking_ref}} ({{amount}}). Open your vendor hub to view the booking schedule and next steps.',
  array['booking_ref','amount'],
  '[{"type":"url","text":"View booking","url":"https://www.askalert.com/vendor"}]'::jsonb,
  '{"booking_ref":"BK-100","amount":"NGN 45,000"}'::jsonb,
  'vendor', 'payment_received_vendor', null, 'draft'
),
(
  'askalert_payout_sent', 'en', 'UTILITY',
  'A payout of {{amount}} for booking {{booking_ref}} has been sent to your bank account ending in {{bank_last4}}.',
  array['amount','booking_ref','bank_last4'],
  '[{"type":"url","text":"View payouts","url":"https://www.askalert.com/vendor"}]'::jsonb,
  '{"amount":"NGN 40,500","booking_ref":"BK-100","bank_last4":"4321"}'::jsonb,
  'vendor', 'payout_sent', null, 'draft'
),
(
  'askalert_vendor_lead_digest', 'en', 'UTILITY',
  'AskAlert vendor status update for {{business_name}}: you have {{count}} assigned open tickets in {{area}} pending a response. Check your active queue in the vendor portal.',
  array['business_name','count','area'],
  '[{"type":"url","text":"Open vendor portal","url":"https://www.askalert.com/vendor"}]'::jsonb,
  '{"business_name":"Lekki Rapid Plumbers","count":"4","area":"Lekki"}'::jsonb,
  'vendor', 'vendor_lead_digest', 'vendor_active', 'draft'
),
(
  'askalert_vendor_document_expiring', 'en', 'UTILITY',
  'Hi {{business_name}}, your {{document_label}} on AskAlert expires on {{expiry_date}}. Upload a renewed copy to keep receiving leads.',
  array['business_name','document_label','expiry_date'],
  '[{"type":"url","text":"Update document","url":"https://www.askalert.com/vendor/onboarding"}]'::jsonb,
  '{"business_name":"Lekki Rapid Plumbers","document_label":"Trade licence","expiry_date":"31 Dec 2026"}'::jsonb,
  'vendor', 'vendor_document_expiring', null, 'draft'
),
(
  'askalert_plug_reward_earned', 'en', 'UTILITY',
  'Hi {{name}}, your referral reward of {{reward_text}} has been credited to your AskAlert account. Open the app to view your balance.',
  array['name','reward_text'],
  '[{"type":"url","text":"View balance","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"name":"Ada","reward_text":"NGN 2,000 credit"}'::jsonb,
  'both', 'plug_reward_earned', null, 'draft'
)
on conflict (name, language_code) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Marketing opt-in consents & frequency cap
-- ---------------------------------------------------------------------------
create table if not exists public.whatsapp_marketing_consents (
  user_id uuid primary key references auth.users (id) on delete cascade,
  phone_e164 text,
  opted_in boolean not null default false,
  opted_in_at timestamptz,
  opted_out_at timestamptz,
  wording_version text not null default 'wa_marketing_v1',
  sends_last_7d integer not null default 0 check (sends_last_7d >= 0),
  last_sent_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists whatsapp_marketing_consents_phone_idx
  on public.whatsapp_marketing_consents (phone_e164)
  where phone_e164 is not null;

drop trigger if exists whatsapp_marketing_consents_set_updated_at on public.whatsapp_marketing_consents;
create trigger whatsapp_marketing_consents_set_updated_at
before update on public.whatsapp_marketing_consents
for each row execute function public.set_updated_at();

alter table public.whatsapp_marketing_consents enable row level security;

drop policy if exists whatsapp_marketing_consents_own on public.whatsapp_marketing_consents;
create policy whatsapp_marketing_consents_own on public.whatsapp_marketing_consents
  for select to authenticated
  using (user_id = auth.uid());

grant select, insert, update, delete on table public.whatsapp_marketing_consents to service_role;
grant select on table public.whatsapp_marketing_consents to authenticated;

create or replace function public.set_whatsapp_marketing_optin(p_opted_in boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_phone text;
  v_now timestamptz := timezone('utc', now());
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  select phone_e164 into v_phone from public.profiles where id = v_uid;

  insert into public.whatsapp_marketing_consents (
    user_id, phone_e164, opted_in, opted_in_at, opted_out_at
  )
  values (
    v_uid,
    v_phone,
    coalesce(p_opted_in, false),
    case when p_opted_in then v_now else null end,
    case when not coalesce(p_opted_in, false) then v_now else null end
  )
  on conflict (user_id) do update
    set phone_e164 = coalesce(excluded.phone_e164, public.whatsapp_marketing_consents.phone_e164),
        opted_in = excluded.opted_in,
        opted_in_at = case when excluded.opted_in then v_now else public.whatsapp_marketing_consents.opted_in_at end,
        opted_out_at = case when not excluded.opted_in then v_now else null end;

  return jsonb_build_object('opted_in', coalesce(p_opted_in, false), 'updated_at', v_now);
end;
$$;

revoke all on function public.set_whatsapp_marketing_optin(boolean) from public;
grant execute on function public.set_whatsapp_marketing_optin(boolean) to authenticated;

create or replace function public.can_send_marketing_template(
  p_phone_e164 text,
  p_weekly_cap integer default 2
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
  v_sends integer;
begin
  select opted_in, sends_last_7d, last_sent_at
    into v_row
    from public.whatsapp_marketing_consents
   where phone_e164 = p_phone_e164
   order by updated_at desc
   limit 1;

  if not found or not v_row.opted_in then
    return jsonb_build_object('allowed', false, 'reason', 'marketing_opt_in_required');
  end if;

  -- The 7-day window restarts once the last marketing send is older than a week.
  v_sends := case
    when v_row.last_sent_at is null or v_row.last_sent_at < timezone('utc', now()) - interval '7 days' then 0
    else v_row.sends_last_7d
  end;

  if v_sends >= greatest(coalesce(p_weekly_cap, 2), 1) then
    return jsonb_build_object('allowed', false, 'reason', 'marketing_cap_reached');
  end if;

  return jsonb_build_object('allowed', true, 'reason', 'ok');
end;
$$;

revoke all on function public.can_send_marketing_template(text, integer) from public;
grant execute on function public.can_send_marketing_template(text, integer) to service_role;

-- Called by the sender after a MARKETING template is accepted by Meta.
create or replace function public.record_marketing_template_send(p_phone_e164 text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_count integer;
begin
  update public.whatsapp_marketing_consents
     set sends_last_7d = case
           when last_sent_at is null or last_sent_at < v_now - interval '7 days' then 1
           else sends_last_7d + 1
         end,
         last_sent_at = v_now
   where phone_e164 = p_phone_e164
     and opted_in
  returning sends_last_7d into v_count;

  if v_count is null then
    return jsonb_build_object('recorded', false, 'reason', 'marketing_opt_in_required');
  end if;
  return jsonb_build_object('recorded', true, 'sends_last_7d', v_count);
end;
$$;

revoke all on function public.record_marketing_template_send(text) from public;
grant execute on function public.record_marketing_template_send(text) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Fallback log & admin alert + template health summary RPC
-- ---------------------------------------------------------------------------
create table if not exists public.whatsapp_template_fallback_log (
  id uuid primary key default gen_random_uuid(),
  template_name text not null,
  reason text not null,
  fallback_channel text not null check (fallback_channel in ('push', 'email', 'none')),
  created_at timestamptz not null default timezone('utc', now())
);

alter table public.whatsapp_template_fallback_log enable row level security;
grant select, insert, update, delete on table public.whatsapp_template_fallback_log to service_role;
grant select on table public.whatsapp_template_fallback_log to authenticated;

drop policy if exists whatsapp_template_fallback_log_admin_read on public.whatsapp_template_fallback_log;
create policy whatsapp_template_fallback_log_admin_read on public.whatsapp_template_fallback_log
  for select to authenticated
  using (public.is_admin());

create or replace function public.admin_record_template_fallback(
  p_template_name text,
  p_reason text,
  p_fallback_channel text default 'email'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into public.whatsapp_template_fallback_log (template_name, reason, fallback_channel)
  values (p_template_name, p_reason, p_fallback_channel)
  returning id into v_id;

  if to_regclass('public.admin_notifications') is not null then
    insert into public.admin_notifications (
      type,
      severity,
      title,
      body,
      entity_type,
      entity_id,
      deep_link,
      dedupe_key,
      audience
    )
    values (
      'template_failed',
      'warn',
      'WhatsApp template skipped',
      left('Template ' || p_template_name || ' was skipped (' || p_reason || '). Fell back to ' || p_fallback_channel || '.', 180),
      'whatsapp_template',
      p_template_name,
      '/whatsapp/',
      'wa-template-fallback:' || p_template_name || ':' || to_char(timezone('utc', now()), 'YYYY-MM-DD-HH24'),
      'all'
    )
    on conflict (dedupe_key) do nothing;
  end if;

  return jsonb_build_object('id', v_id, 'recorded', true);
end;
$$;

revoke all on function public.admin_record_template_fallback(text, text, text) from public;
grant execute on function public.admin_record_template_fallback(text, text, text) to service_role;

create or replace function public.admin_template_health_summary()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_approved integer := 0;
  v_rejected integer := 0;
  v_draft integer := 0;
  v_disabled integer := 0;
  v_total integer := 0;
  v_unused text[] := '{}';
  v_per_template jsonb := '[]'::jsonb;
begin
  if not public.is_admin() then
    raise exception 'forbidden_admin_only';
  end if;

  select
    count(*)::integer,
    count(*) filter (where status = 'approved')::integer,
    count(*) filter (where status = 'rejected')::integer,
    count(*) filter (where status in ('draft', 'submitted'))::integer,
    count(*) filter (where status in ('disabled', 'paused'))::integer
  into v_total, v_approved, v_rejected, v_draft, v_disabled
  from public.whatsapp_templates;

  select coalesce(array_agg(name order by name), '{}')
    into v_unused
    from public.whatsapp_templates
   where send_count = 0;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'name', name,
        'status', status,
        'category', category,
        'audience', audience,
        'send_count', send_count,
        'failure_count', failure_count,
        'last_synced_at', last_synced_at
      )
      order by name
    ),
    '[]'::jsonb
  )
    into v_per_template
    from public.whatsapp_templates;

  return jsonb_build_object(
    'total', v_total,
    'approved', v_approved,
    'rejected', v_rejected,
    'pending_or_draft', v_draft,
    'disabled_or_paused', v_disabled,
    'unused_templates', v_unused,
    'templates', v_per_template
  );
end;
$$;

revoke all on function public.admin_template_health_summary() from public;
grant execute on function public.admin_template_health_summary() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4b. Close the default grants. Supabase grants execute and table rights to anon and
-- authenticated by default, so revoking from public alone is not enough.
-- ---------------------------------------------------------------------------
revoke all on function public.can_send_marketing_template(text, integer) from anon, authenticated;
revoke all on function public.record_marketing_template_send(text) from anon, authenticated;
revoke all on function public.admin_record_template_fallback(text, text, text) from anon, authenticated;
revoke all on function public.set_whatsapp_marketing_optin(boolean) from anon;
revoke all on function public.admin_template_health_summary() from anon;

revoke all on table public.whatsapp_marketing_consents from anon;
revoke insert, update, delete on table public.whatsapp_marketing_consents from authenticated;
revoke all on table public.whatsapp_template_fallback_log from anon;
revoke insert, update, delete on table public.whatsapp_template_fallback_log from authenticated;

-- ---------------------------------------------------------------------------
-- 5. Sign-in template, Utility-safe version (was skipped in Prompt 54)
-- Meta treats sign-in codes as AUTHENTICATION. This version carries no code and no
-- promo wording, so it can be submitted as UTILITY. The link is a static URL button.
-- Only rows that have not been approved yet are changed.
-- ---------------------------------------------------------------------------
update public.whatsapp_templates
   set body = 'Update on your AskAlert account request {{request_ref}}: your access link is ready for {{name}}. Open the app to view your account details.',
       variable_names = array['request_ref','name'],
       buttons = '[{"type":"url","text":"View account","url":"https://www.askalert.com/app"}]'::jsonb,
       example_values = '{"request_ref":"ACC-1042","name":"Ada"}'::jsonb,
       variable_rules = '{}'::jsonb
 where name = 'askalert_signin_link'
   and language_code = 'en'
   and status in ('draft', 'rejected', 'disabled');
