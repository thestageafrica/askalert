-- Prompt 73: vendor status feedback.
-- Every status change writes an in-app notification for the vendor, with a link to the right step.
-- It also queues one email. The send-vendor-status-email Edge Function sends it with the same
-- layout as the auth emails, and only if the notification router allows it.
-- Down steps: supabase/rollbacks/20260363_vendor_status_feedback_down.sql

-- ---------------------------------------------------------------------------
-- 1. Which onboarding step fixes which item the admin listed.
--    Mirrors stepForReviewItem() in packages/db/src/vendor-feedback.ts.
--    Both read packages/db/src/vendor-steps.fixture.json in their tests.
-- ---------------------------------------------------------------------------
create or replace function public.vendor_step_for_item(p_code text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when p_code like 'doc:%' or p_code like 'licence:%' then 'documents'
    when p_code in ('face_check', 'guarantor_details', 'guarantor_name', 'guarantor_relationship', 'guarantor_phone')
      then 'documents'
    when p_code in ('display_name', 'legal_name', 'date_of_birth', 'home_address', 'business_name',
                    'business_address', 'rc_or_bn_number', 'id_number')
      then 'who'
    when p_code = 'categories' then 'categories'
    when p_code = 'areas' then 'areas'
    when p_code = 'weekly_hours' then 'availability'
    when p_code = 'rate_cards' then 'rate_cards'
    else 'review'
  end;
$$;

grant execute on function public.vendor_step_for_item(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. In-app notifications. The table already exists (Prompt 17). Until now only the demo user
--    could read it. A signed-in user may now read their own rows and mark them read. Nothing else.
-- ---------------------------------------------------------------------------
alter table public.notifications
  add column if not exists data jsonb not null default '{}'::jsonb;

drop policy if exists notifications_auth_select_own on public.notifications;
create policy notifications_auth_select_own on public.notifications
  for select to authenticated
  using (user_id = auth.uid()::text);

drop policy if exists notifications_auth_update_own on public.notifications;
create policy notifications_auth_update_own on public.notifications
  for update to authenticated
  using (user_id = auth.uid()::text)
  with check (user_id = auth.uid()::text);

-- A signed-in user cannot write their own notifications or rewrite the words in them.
revoke insert, update, delete on table public.notifications from authenticated;
grant update (read_at) on table public.notifications to authenticated;

-- ---------------------------------------------------------------------------
-- 3. The email queue. One row per status notification. Nobody reads or writes it directly.
--    The Edge Function uses the two service-only functions below.
-- ---------------------------------------------------------------------------
create table if not exists public.vendor_status_emails (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null unique references public.notifications (id) on delete cascade,
  user_id uuid not null,
  kind text not null
    check (kind in ('submitted', 'needs_info', 'approved', 'reinstated', 'rejected', 'suspended')),
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'skipped', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  claimed_at timestamptz,
  not_before timestamptz,
  last_note text check (last_note is null or last_note ~ '^[a-z0-9_]{1,60}$'),
  created_at timestamptz not null default timezone('utc', now()),
  finished_at timestamptz
);

create index if not exists vendor_status_emails_pending_idx
  on public.vendor_status_emails (created_at)
  where status = 'pending';

alter table public.vendor_status_emails enable row level security;
revoke all on table public.vendor_status_emails from public, anon, authenticated;
grant select, insert, update on table public.vendor_status_emails to service_role;

-- ---------------------------------------------------------------------------
-- 4. The switch for the email. Off until a super admin turns it on in Settings.
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value)
values ('notifications.vendor_status_email', '{"enabled": false}'::jsonb)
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

  if p_key = 'notifications.vendor_status_email' then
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

-- ---------------------------------------------------------------------------
-- 5. The trigger. One place, so no path can change a status without telling the vendor.
--    The words are plain and carry no personal data. The admin's own message stays in the app.
-- ---------------------------------------------------------------------------
create or replace function public.vendor_status_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind text;
  v_title text;
  v_body text;
  v_url text := '/vendor/';
  v_count integer := coalesce(cardinality(new.review_items), 0);
  v_notification uuid;
begin
  v_kind := case new.status::text
    when 'pending_review' then 'submitted'
    when 'needs_info' then 'needs_info'
    when 'approved' then case when old.status::text = 'suspended' then 'reinstated' else 'approved' end
    when 'rejected' then 'rejected'
    when 'suspended' then 'suspended'
    else null
  end;

  if v_kind is null then
    return new;
  end if;

  case v_kind
    when 'submitted' then
      v_title := 'We are checking your details';
      v_body := 'Most checks take 1 to 2 working days. We will alert you when we decide.';
    when 'needs_info' then
      v_title := 'We need a bit more from you';
      v_body := case v_count
        when 0 then 'Open the app to read our note.'
        when 1 then 'We listed 1 thing to fix. Open the app to see it.'
        else 'We listed ' || v_count || ' things to fix. Open the app to see them.'
      end;
      if v_count > 0 then
        v_url := '/vendor/onboarding/?step=' || public.vendor_step_for_item(new.review_items[1]);
      end if;
    when 'approved' then
      v_title := 'You are approved';
      v_body := 'Leads are open. You can reply to them now.';
      v_url := '/vendor/leads/';
    when 'reinstated' then
      v_title := 'Your account is back';
      v_body := 'Leads are open again. You can reply to them now.';
      v_url := '/vendor/leads/';
    when 'rejected' then
      v_title := 'We could not approve your profile';
      v_body := 'Open the app to see why. You can fix it and apply again.';
    else
      v_title := 'Your account is paused';
      v_body := 'Open the app to see why and how to reach support.';
  end case;

  insert into public.notifications (user_id, event_type, title, body, url, data)
  values (
    new.user_id::text,
    'vendor_status',
    v_title,
    v_body,
    v_url,
    jsonb_build_object('kind', v_kind, 'from', old.status::text, 'to', new.status::text)
  )
  returning id into v_notification;

  insert into public.vendor_status_emails (notification_id, user_id, kind)
  values (v_notification, new.user_id, v_kind);

  return new;
end;
$$;

drop trigger if exists vendor_profiles_status_notify on public.vendor_profiles;
create trigger vendor_profiles_status_notify
  after update of status on public.vendor_profiles
  for each row
  when (old.status is distinct from new.status)
  execute function public.vendor_status_notify();

-- ---------------------------------------------------------------------------
-- 6. For the Edge Function only. Take the next emails to send, then report each result.
--    Only service_role may call these. A row is leased for 5 minutes, so two runs cannot send
--    the same email. The provider also gets a per-notification key, so a retry cannot double send.
-- ---------------------------------------------------------------------------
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
  v_enabled boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select coalesce((s.value ->> 'enabled')::boolean, false) into v_enabled
  from public.app_settings s
  where s.key = 'notifications.vendor_status_email';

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
    coalesce(v_enabled, false)
  from marked m
  join public.notifications n on n.id = m.notification_id
  left join auth.users u on u.id = m.user_id
  left join public.notification_preferences p on p.user_id = m.user_id::text
  order by m.id;
end;
$$;

revoke all on function public.claim_vendor_status_emails(integer) from public, anon, authenticated;
grant execute on function public.claim_vendor_status_emails(integer) to service_role;

create or replace function public.finish_vendor_status_email(
  p_outbox_id uuid,
  p_result text,
  p_note text default null,
  p_hold_minutes integer default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.vendor_status_emails;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_result not in ('sent', 'skipped', 'failed', 'hold') then
    raise exception 'invalid_result' using errcode = '22023';
  end if;
  if p_note is not null and p_note !~ '^[a-z0-9_]{1,60}$' then
    raise exception 'invalid_note' using errcode = '22023';
  end if;

  select * into v_row from public.vendor_status_emails where id = p_outbox_id and status = 'pending' for update;
  if not found then
    return;
  end if;

  if p_result = 'sent' or p_result = 'skipped' then
    update public.vendor_status_emails
    set status = p_result,
        attempts = attempts + case when p_result = 'sent' then 1 else 0 end,
        last_note = p_note,
        finished_at = timezone('utc', now())
    where id = p_outbox_id;
  elsif p_result = 'hold' then
    -- Quiet hours. Try again when they end. This is not a failed attempt.
    update public.vendor_status_emails
    set claimed_at = null,
        not_before = now() + make_interval(mins => greatest(1, least(coalesce(p_hold_minutes, 60), 720))),
        last_note = coalesce(p_note, 'quiet_hours')
    where id = p_outbox_id;
  else
    -- Failed. Try again a little later, up to five times in all.
    update public.vendor_status_emails
    set attempts = attempts + 1,
        status = case when attempts + 1 >= 5 then 'failed' else 'pending' end,
        claimed_at = null,
        not_before = now() + make_interval(mins => 2 * (attempts + 1)),
        last_note = p_note,
        finished_at = case when attempts + 1 >= 5 then timezone('utc', now()) else null end
    where id = p_outbox_id;
  end if;
end;
$$;

revoke all on function public.finish_vendor_status_email(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.finish_vendor_status_email(uuid, text, text, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Every minute, wake the Edge Function, but only if an email is waiting.
--    Same pattern as process-jobs: the call needs the functions address and a key.
-- ---------------------------------------------------------------------------
create or replace function public.invoke_vendor_status_email_cron()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  base_url text;
  cron_secret text;
  auth_bearer text;
begin
  if not exists (
    select 1
    from public.vendor_status_emails e
    where e.status = 'pending'
      and (e.not_before is null or e.not_before <= now())
      and (e.claimed_at is null or e.claimed_at < now() - interval '5 minutes')
  ) then
    return;
  end if;

  select value into base_url from public.app_runtime_config where key = 'functions_base_url';
  select value into cron_secret from public.app_runtime_config where key = 'cron_shared_secret';
  select value into auth_bearer from public.app_runtime_config where key = 'functions_auth_bearer';
  if auth_bearer is null or length(trim(auth_bearer)) = 0 then
    select value into auth_bearer from public.app_runtime_config where key = 'functions_anon_key';
  end if;

  if base_url is null or length(trim(base_url)) = 0
     or auth_bearer is null or length(trim(auth_bearer)) = 0 then
    return;
  end if;

  perform net.http_post(
    url := rtrim(base_url, '/') || '/send-vendor-status-email',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'authorization', 'Bearer ' || auth_bearer,
      'apikey', auth_bearer,
      'x-askalert-cron-secret', coalesce(cron_secret, '')
    ),
    body := jsonb_build_object('source', 'pg_cron')
  );
end;
$$;

revoke all on function public.invoke_vendor_status_email_cron() from public, anon, authenticated;
grant execute on function public.invoke_vendor_status_email_cron() to service_role;

do $outer$
begin
  perform cron.unschedule(jobid)
  from cron.job
  where jobname = 'askalert-vendor-status-email-every-minute';
exception
  when others then
    null;
end;
$outer$;

do $outer$
begin
  perform cron.schedule(
    'askalert-vendor-status-email-every-minute',
    '* * * * *',
    $job$select public.invoke_vendor_status_email_cron();$job$
  );
exception
  when others then
    raise notice 'pg_cron not available: schedule send-vendor-status-email by hand.';
end;
$outer$;
