-- Email system, part 1.
--   1. Every vendor-facing notice gets a branded email, through the queue vendor status emails already use
--      (vendor_status_emails): one row per notice (unique notification_id), leased for 5 minutes, back-off on failure,
--      five tries, and a per-row provider key so a retry cannot double send. Review results (vendor_status) keep their own
--      email and are not queued twice.
--   2. A second switch, notifications.vendor_event_email, OFF until a super admin turns it on. The review-result email keeps
--      notifications.vendor_status_email.
--   3. The link repair of migration 28 (notification_fixed_link: /app/requests/detail/, /app/invoice/, /app/claims/,
--      /vendor/bank-account/, /vendor/help/) did not cover the shapes the buyer flow still writes: /app/request/<id>,
--      /app/request/<id>/success, /app/chat/<id>, /app/?tab=plan|credits, /app/?help=, /vendor/?tab=home|profile.
--      normalize_web_link covers those, in a second trigger that runs after the first. Stored links are repaired too.
--   4. The "Vendors contacted" notice no longer says names stay private. Vendor business names are shown on quotes; contact
--      details stay private until a booking is confirmed.
-- Down: supabase/rollbacks/20261211000105_vendor_event_emails_and_links.down.sql

-- ---------------------------------------------------------------------------
-- 1. Queue: any vendor event kind, not only review results
-- ---------------------------------------------------------------------------
alter table public.vendor_status_emails drop constraint if exists vendor_status_emails_kind_check;
alter table public.vendor_status_emails
  add constraint vendor_status_emails_kind_check check (kind ~ '^[a-z_]{1,40}$');

create or replace function public.vendor_event_email_kind(p_event_type text, p_title text default '')
returns text
language sql
immutable
as $$
  select case
    when lower(p_event_type) in ('vendor_lead', 'lead_alert') then
      case when coalesce(p_title, '') ~* '(remind|still open|waiting)' then 'lead_reminder' else 'new_lead' end
    when lower(p_event_type) = 'lead_reminder' then 'lead_reminder'
    when lower(p_event_type) in ('chat_message', 'buyer_message', 'vendor_replied') then 'buyer_message'
    when lower(p_event_type) = 'quote_accepted' then 'quote_accepted'
    when lower(p_event_type) in ('quote_closed', 'request_cancelled') then 'quote_closed'
    when lower(p_event_type) = 'booking.paid' or lower(p_event_type) = 'booking_confirmed'
      or lower(p_event_type) like 'booking\_%' then 'booking_confirmed'
    when lower(p_event_type) like 'visit\_%' or lower(p_event_type) like 'inspection\_%' then 'visit_reminder'
    when lower(p_event_type) like 'payout.%' or lower(p_event_type) = 'vendor.payout_sent' then 'payout'
    when lower(p_event_type) like 'wa\_allowance%' or lower(p_event_type) like 'admin.%'
      or lower(p_event_type) = 'purchase.confirmed' then 'plan_allowance'
    when lower(p_event_type) like 'vendor\_bank\_%' or lower(p_event_type) like 'avatar.%' then 'account'
    else 'update'
  end;
$$;

create or replace function public.vendor_event_email_enqueue()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Review results have their own email (vendor_status_notify). Everything else for a vendor is queued here.
  if new.event_type in ('vendor_status', 'vendor.approved', 'vendor.needs_info', 'vendor.rejected') then
    return new;
  end if;
  if coalesce(new.mode, '') <> 'vendor' and coalesce(new.url, '') not like '/vendor/%' then
    return new;
  end if;
  -- A row marked mode 'vendor' whose link opens the buyer's app (a vendor reply shown to the buyer) is the buyer's notice,
  -- not the vendor's. It has its own buyer email path.
  if coalesce(new.url, '') like '/app/%' then
    return new;
  end if;
  if new.user_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    return new;
  end if;

  insert into public.vendor_status_emails (notification_id, user_id, kind)
  values (new.id, new.user_id::uuid, public.vendor_event_email_kind(new.event_type, new.title))
  on conflict (notification_id) do nothing;
  return new;
end;
$$;

revoke all on function public.vendor_event_email_enqueue() from public, anon, authenticated;

drop trigger if exists notifications_vendor_event_email on public.notifications;
create trigger notifications_vendor_event_email
  after insert on public.notifications
  for each row execute function public.vendor_event_email_enqueue();

-- ---------------------------------------------------------------------------
-- 2. The second switch, off by default
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value)
values ('notifications.vendor_event_email', '{"enabled": false}'::jsonb)
on conflict (key) do nothing;

create or replace function public.set_notification_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  if p_key in ('notifications.vendor_status_email', 'notifications.vendor_event_email') then
    if p_value is null or jsonb_typeof(p_value -> 'enabled') is distinct from 'boolean' then
      raise exception 'invalid_value' using errcode = '22023';
    end if;
    p_value := jsonb_build_object('enabled', (p_value ->> 'enabled')::boolean);
  else
    raise exception 'unknown_setting' using errcode = '22023';
  end if;

  insert into public.app_settings (key, value)
  values (p_key, p_value)
  on conflict (key) do update set value = excluded.value;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'notification_setting_changed', 'app_settings', null,
          jsonb_build_object('key', p_key, 'value', p_value));
end;
$$;

revoke all on function public.set_notification_setting(text, jsonb) from public, anon;
grant execute on function public.set_notification_setting(text, jsonb) to authenticated;

-- The claim now reads the switch that matches each row's kind.
create or replace function public.claim_vendor_status_emails(p_limit integer default 20)
returns table (
  outbox_id uuid,
  user_id uuid,
  kind text,
  title text,
  body text,
  url text,
  email text,
  email_verified boolean,
  preferences jsonb,
  email_enabled boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status_enabled boolean;
  v_event_enabled boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select coalesce((s.value ->> 'enabled')::boolean, false) into v_status_enabled
  from public.app_settings s where s.key = 'notifications.vendor_status_email';
  select coalesce((s.value ->> 'enabled')::boolean, false) into v_event_enabled
  from public.app_settings s where s.key = 'notifications.vendor_event_email';

  return query
  with picked as (
    select e.id
    from public.vendor_status_emails e
    where e.status = 'pending'
      and (e.not_before is null or e.not_before <= now())
      and (e.claimed_at is null or e.claimed_at < now() - interval '5 minutes')
    order by e.created_at
    limit greatest(1, least(coalesce(p_limit, 20), 50))
    for update skip locked
  ),
  marked as (
    update public.vendor_status_emails e
    set claimed_at = now()
    from picked
    where e.id = picked.id
    returning e.id, e.user_id, e.kind, e.notification_id
  )
  select
    m.id,
    m.user_id,
    m.kind,
    n.title,
    n.body,
    n.url,
    u.email::text,
    (u.email_confirmed_at is not null),
    jsonb_build_object('channels_by_event', p.channels_by_event, 'quiet_hours', p.quiet_hours),
    case when m.kind in ('submitted', 'needs_info', 'approved', 'reinstated', 'rejected', 'suspended')
         then coalesce(v_status_enabled, false)
         else coalesce(v_event_enabled, false) end
  from marked m
  join public.notifications n on n.id = m.notification_id
  left join auth.users u on u.id = m.user_id
  left join public.notification_preferences p on p.user_id = m.user_id::text
  order by m.id;
end;
$$;

revoke all on function public.claim_vendor_status_emails(integer) from public, anon, authenticated;
grant execute on function public.claim_vendor_status_emails(integer) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Links: one repair function, a trigger, and a one-off repair of stored links
-- ---------------------------------------------------------------------------
create or replace function public.normalize_web_link(p_url text)
returns text
language plpgsql
immutable
as $$
declare
  v text := coalesce(p_url, '');
begin
  if v = '' or v !~ '^/' then
    return p_url;
  end if;
  if v ~ '^/app/request/[A-Za-z0-9_-]+/success/?$' and v !~ '^/app/request/(open|done)/' then
    return '/app/request/done/?id=' || substring(v from '^/app/request/([A-Za-z0-9_-]+)/');
  end if;
  if v ~ '^/app/request/[A-Za-z0-9_-]+/?$' and v !~ '^/app/request/(open|done)/?$' then
    return '/app/request/open/?id=' || substring(v from '^/app/request/([A-Za-z0-9_-]+)');
  end if;
  if v ~ '^/app/chat/[A-Za-z0-9_-]+/?$' and v !~ '^/app/chat/open/?$' then
    return '/app/chat/open/?id=' || substring(v from '^/app/chat/([A-Za-z0-9_-]+)');
  end if;
  if v ~ '^/app/?\?tab=plan' then return '/app/plan/'; end if;
  if v ~ '^/app/?\?tab=credits' then return '/app/credits/'; end if;
  if v ~ '^/app/?\?help=' then return '/app/help/'; end if;
  if v ~ '^/vendor/?\?tab=home' then return '/vendor/'; end if;
  if v ~ '^/vendor/?\?tab=profile' then return '/vendor/profile/'; end if;
  return p_url;
end;
$$;

create or replace function public.notifications_normalize_link()
returns trigger
language plpgsql
as $$
begin
  new.url := public.normalize_web_link(new.url);
  return new;
end;
$$;

-- Runs after notifications_a_fix_link (before-insert triggers fire in name order).
drop trigger if exists notifications_normalize_link on public.notifications;
create trigger notifications_normalize_link
  before insert on public.notifications
  for each row execute function public.notifications_normalize_link();

update public.notifications
   set url = public.normalize_web_link(url)
 where url is distinct from public.normalize_web_link(url);

-- ---------------------------------------------------------------------------
-- 4. Product rule: names are shown, contact details stay private until booking
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = 'buyer_milestone_copy_base') then
    alter function public.buyer_milestone_copy(text) rename to buyer_milestone_copy_base;
  end if;
end;
$$;

create or replace function public.buyer_milestone_copy(p_milestone text)
returns jsonb
language sql
immutable
as $$
  select case
    when p_milestone = 'vendors_contacted' then jsonb_build_object(
      'title', 'Vendors contacted',
      'body', 'We asked vendors for quotes. Contact details stay private until you book.',
      'event_type', 'vendor_replied')
    else public.buyer_milestone_copy_base(p_milestone)
  end;
$$;
