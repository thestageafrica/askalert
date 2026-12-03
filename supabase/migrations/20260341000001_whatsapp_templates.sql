-- Prompt 54: WhatsApp template registry

create table if not exists public.whatsapp_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  language_code text not null default 'en',
  category text not null default 'UTILITY',
  body text not null,
  variable_names text[] not null default '{}',
  variable_rules jsonb not null default '{}'::jsonb,
  buttons jsonb not null default '[]'::jsonb,
  example_values jsonb not null default '{}'::jsonb,
  audience text not null default 'buyer'
    check (audience in ('buyer', 'vendor')),
  notification_event text,
  plan_requirement text,
  status text not null default 'draft'
    check (status in ('draft', 'submitted', 'approved', 'rejected', 'paused', 'disabled')),
  meta_template_id text,
  rejection_reason text,
  last_synced_at timestamptz,
  send_count integer not null default 0 check (send_count >= 0),
  failure_count integer not null default 0 check (failure_count >= 0),
  consecutive_template_errors integer not null default 0 check (consecutive_template_errors >= 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint whatsapp_templates_name_lang_unique unique (name, language_code),
  constraint whatsapp_templates_category_check check (category = 'UTILITY'),
  constraint whatsapp_templates_name_format check (name ~ '^[a-z0-9_]+$')
);

create index if not exists whatsapp_templates_status_idx
  on public.whatsapp_templates (status);

create index if not exists whatsapp_templates_event_idx
  on public.whatsapp_templates (notification_event)
  where notification_event is not null;

drop trigger if exists whatsapp_templates_set_updated_at on public.whatsapp_templates;
create trigger whatsapp_templates_set_updated_at
before update on public.whatsapp_templates
for each row execute function public.set_updated_at();

alter table public.whatsapp_templates enable row level security;

drop policy if exists whatsapp_templates_service_all on public.whatsapp_templates;
create policy whatsapp_templates_service_all on public.whatsapp_templates
  for all to service_role
  using (true)
  with check (true);

drop policy if exists whatsapp_templates_admin_select on public.whatsapp_templates;
create policy whatsapp_templates_admin_select on public.whatsapp_templates
  for select to authenticated
  using (public.is_admin());

drop policy if exists whatsapp_templates_admin_update on public.whatsapp_templates;
create policy whatsapp_templates_admin_update on public.whatsapp_templates
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

grant select, insert, update, delete on table public.whatsapp_templates to service_role;
grant select, update on table public.whatsapp_templates to authenticated;

-- Quiet queue for non-critical template sends outside quiet hours
alter table public.whatsapp_outbox
  add column if not exists not_before timestamptz,
  add column if not exists notification_event text,
  add column if not exists template_name text;

create index if not exists whatsapp_outbox_not_before_idx
  on public.whatsapp_outbox (not_before)
  where not_before is not null and status = 'queued';

-- Seed registry (status draft until Meta sync marks approved)
insert into public.whatsapp_templates (
  name, language_code, category, body, variable_names, buttons, example_values,
  audience, notification_event, status
) values
(
  'askalert_request_received', 'en', 'UTILITY',
  'Hi {{name}}, we have received your request {{request_ref}} for {{service}} in {{location}}. We are contacting vendors now and will update you here.',
  array['name','request_ref','service','location'],
  '[{"type":"url","text":"View request","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"name":"Ada","request_ref":"WA-99YVPZ","service":"catering","location":"Lekki Phase 1"}'::jsonb,
  'buyer', 'request_received', 'submitted'
),
(
  'askalert_quotes_ready', 'en', 'UTILITY',
  'Hi {{name}}, {{count}} vendors have replied to your request {{request_ref}}. Review and compare their quotes in the app.',
  array['name','count','request_ref'],
  '[{"type":"url","text":"Review quotes","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"name":"Ada","count":"3","request_ref":"WA-99YVPZ"}'::jsonb,
  'buyer', 'quotes_ready', 'draft'
),
(
  'askalert_vendor_lead', 'en', 'UTILITY',
  'New AskAlert lead {{lead_ref}}: a buyer needs {{service}} for {{quantity_text}} in {{location}}. Please reply below to quote, use your rate card, or decline this lead.',
  array['lead_ref','service','quantity_text','location'],
  '[{"type":"quick_reply","text":"Quote"},{"type":"quick_reply","text":"Use my rate card"},{"type":"quick_reply","text":"Decline"}]'::jsonb,
  '{"lead_ref":"LEAD-100","service":"catering","quantity_text":"250 guests","location":"Lekki Phase 1"}'::jsonb,
  'vendor', 'lead_alert', 'submitted'
),
(
  'askalert_vendor_lead_reminder', 'en', 'UTILITY',
  'Reminder: lead {{lead_ref}} ({{service}}, {{location}}) is still open. Quote by {{deadline}} to stay in the running.',
  array['lead_ref','service','location','deadline'],
  '[{"type":"quick_reply","text":"Quote"},{"type":"quick_reply","text":"Decline"}]'::jsonb,
  '{"lead_ref":"LEAD-100","service":"catering","location":"Lekki Phase 1","deadline":"6pm"}'::jsonb,
  'vendor', 'lead_alert', 'draft'
),
(
  'askalert_booking_confirmed', 'en', 'UTILITY',
  'Booking {{booking_ref}} is confirmed: {{service}} on {{date}} in {{location}}. Open your booking for details.',
  array['booking_ref','service','date','location'],
  '[{"type":"url","text":"View booking","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"booking_ref":"BK-100","service":"catering","date":"20 Dec","location":"Lekki Phase 1"}'::jsonb,
  'buyer', 'booking_confirmed', 'draft'
),
(
  'askalert_payment_update', 'en', 'UTILITY',
  'Update on booking {{booking_ref}}: {{status_text}}.',
  array['booking_ref','status_text'],
  '[{"type":"url","text":"View booking","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"booking_ref":"BK-100","status_text":"Payment received"}'::jsonb,
  'buyer', 'payment_issue', 'draft'
),
(
  'askalert_job_reminder', 'en', 'UTILITY',
  'Reminder: your {{service}} is scheduled for {{date}} at {{time}}. Booking {{booking_ref}}.',
  array['service','date','time','booking_ref'],
  '[]'::jsonb,
  '{"service":"catering","date":"20 Dec","time":"14:00","booking_ref":"BK-100"}'::jsonb,
  'buyer', 'reminder', 'draft'
),
(
  'askalert_claim_update', 'en', 'UTILITY',
  'Update on claim {{claim_ref}}: {{status_text}}. Open the claim for next steps.',
  array['claim_ref','status_text'],
  '[{"type":"url","text":"View claim","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"claim_ref":"CL-100","status_text":"Under review"}'::jsonb,
  'buyer', null, 'draft'
),
(
  'askalert_signin_link', 'en', 'UTILITY',
  'Here is your secure AskAlert sign-in link. It expires in {{minutes}} minutes. If you did not request it, ignore this message.',
  array['minutes'],
  '[{"type":"url","text":"Sign in","url":"https://www.askalert.com/app"}]'::jsonb,
  '{"minutes":"15"}'::jsonb,
  'buyer', null, 'draft'
)
on conflict (name, language_code) do nothing;

-- Respect quiet-hours deferral (not_before) when claiming outbox
create or replace function public.claim_whatsapp_outbox(
  p_limit integer default 10,
  p_lease_seconds integer default 60,
  p_worker_id text default 'worker'
)
returns table (
  id uuid,
  identity_id uuid,
  thread_id uuid,
  message_id uuid,
  idempotency_key text,
  payload jsonb,
  status text,
  phone_e164 text,
  opted_out_at timestamptz,
  blocked boolean,
  unreachable boolean,
  last_inbound_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with candidates as (
    select o.id
    from public.whatsapp_outbox o
    where o.status in ('queued', 'sending')
      and (o.lease_expires_at is null or o.lease_expires_at < timezone('utc', now()))
      and (o.not_before is null or o.not_before <= timezone('utc', now()))
    order by o.created_at asc
    for update skip locked
    limit greatest(p_limit, 1)
  ),
  claimed as (
    update public.whatsapp_outbox o
    set
      status = 'sending',
      lease_owner = p_worker_id,
      lease_expires_at = timezone('utc', now()) + make_interval(secs => greatest(p_lease_seconds, 5)),
      attempt_count = o.attempt_count + 1,
      updated_at = timezone('utc', now())
    from candidates c
    where o.id = c.id
    returning o.*
  )
  select
    c.id,
    c.identity_id,
    c.thread_id,
    c.message_id,
    c.idempotency_key,
    c.payload,
    c.status,
    i.phone_e164,
    i.opted_out_at,
    i.blocked,
    i.unreachable,
    i.last_inbound_at
  from claimed c
  join public.whatsapp_identities i on i.id = c.identity_id;
end;
$$;

revoke all on function public.claim_whatsapp_outbox(integer, integer, text) from public;
grant execute on function public.claim_whatsapp_outbox(integer, integer, text) to service_role;

-- Admin sync helper: apply Meta status patch
create or replace function public.admin_sync_whatsapp_template(
  p_name text,
  p_language text,
  p_status text,
  p_meta_id text default null,
  p_rejection text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;

  update public.whatsapp_templates
  set
    status = p_status,
    meta_template_id = coalesce(p_meta_id, meta_template_id),
    rejection_reason = p_rejection,
    last_synced_at = timezone('utc', now()),
    updated_at = timezone('utc', now())
  where name = p_name
    and (
      language_code = p_language
      or (p_language like 'en%' and language_code = 'en')
    );

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.admin_sync_whatsapp_template(text, text, text, text, text) from public;
grant execute on function public.admin_sync_whatsapp_template(text, text, text, text, text) to authenticated;
grant execute on function public.admin_sync_whatsapp_template(text, text, text, text, text) to service_role;
