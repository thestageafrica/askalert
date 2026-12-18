-- Notification preferences, one set per person per mode (buyer, vendor).
--   * notification_channel_prefs: three master switches (email, whatsapp, push) and, for email and whatsapp, four groups
--     (quotes, booking, messages, reminders). No row means everything on. Push has only its master switch.
--   * notification_group_for(kind): the ONE place that says which group a message belongs to. 'locked' messages (sign-in and
--     security, payment receipts and payment-due notices, account and safety notices) cannot be switched off. An unknown kind
--     is locked, so a new notice type is never silently blocked.
--   * notification_pref_check(user, mode, channel, kind): what every sender asks before sending. Returns allowed, group, locked.
--   * get_notification_prefs / set_notification_pref: the signed-in person's own settings (the web page).
--   * service_set_notification_pref: for the unsubscribe link (the token is checked in the Edge Function, service role only).
--   * notification_pref_skips: a record of a skipped send for the paths that have no delivery table of their own. Ids and codes
--     only; never a name, number, address or message text.
--   * The vendor lead WhatsApp enqueue is wrapped: a vendor who turned off WhatsApp quotes-and-offers gets no lead alert.
--   * notification_send_test(mode): a test push for the signed-in person (event type push_test, always sent).
-- A notice still appears in the in-app list whatever these switches say: nothing here touches the notifications table writes.
-- Down: supabase/rollbacks/20261211000110_notification_preferences.down.sql

create table if not exists public.notification_channel_prefs (
  user_id uuid not null,
  mode text not null check (mode in ('buyer', 'vendor')),
  email_on boolean not null default true,
  whatsapp_on boolean not null default true,
  push_on boolean not null default true,
  email_groups jsonb not null default '{}'::jsonb,
  whatsapp_groups jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, mode)
);
alter table public.notification_channel_prefs enable row level security;
drop policy if exists notification_channel_prefs_own_read on public.notification_channel_prefs;
create policy notification_channel_prefs_own_read on public.notification_channel_prefs
  for select to authenticated using (user_id = auth.uid());
drop policy if exists notification_channel_prefs_service_all on public.notification_channel_prefs;
create policy notification_channel_prefs_service_all on public.notification_channel_prefs
  for all to service_role using (true) with check (true);
revoke all on table public.notification_channel_prefs from public, anon, authenticated;
grant select on table public.notification_channel_prefs to authenticated;
grant select, insert, update, delete on table public.notification_channel_prefs to service_role;

create table if not exists public.notification_pref_skips (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  mode text not null,
  channel text not null,
  grp text not null,
  reason text not null default 'pref_off',
  ref text,
  created_at timestamptz not null default timezone('utc', now())
);
alter table public.notification_pref_skips enable row level security;
drop policy if exists notification_pref_skips_service_all on public.notification_pref_skips;
create policy notification_pref_skips_service_all on public.notification_pref_skips
  for all to service_role using (true) with check (true);
revoke all on table public.notification_pref_skips from public, anon, authenticated;
grant select, insert, update, delete on table public.notification_pref_skips to service_role;

-- Which group a message belongs to. -------------------------------------------------------------------------
create or replace function public.notification_group_for(p_kind text)
returns text
language sql
immutable
as $$
  select case lower(coalesce(p_kind, ''))
    -- Quotes and offers (buyers: quotes arriving; vendors: new leads and the answer to a quote)
    when 'first_quote' then 'quotes' when 'quotes_ready' then 'quotes' when 'shortlist_ready' then 'quotes'
    when 'vendor_offer' then 'quotes' when 'updated_quote' then 'quotes' when 'negotiation_update' then 'quotes'
    when 'request_received' then 'quotes' when 'vendors_contacted' then 'quotes' when 'reopened' then 'quotes'
    when 'parked' then 'quotes' when 'deal_agreed' then 'quotes'
    when 'new_lead' then 'quotes' when 'lead_alert' then 'quotes' when 'vendor_lead' then 'quotes'
    when 'quote_accepted' then 'quotes' when 'quote_closed' then 'quotes' when 'request_cancelled' then 'quotes'
    -- Booking and payments (not the locked receipts and payment-due notices)
    when 'booking_confirmed' then 'booking' when 'inspection_scheduled' then 'booking' when 'check_in_code' then 'booking'
    when 'quote_ready_approve' then 'booking' when 'job_started' then 'booking' when 'job_completed' then 'booking'
    when 'review_request' then 'booking' when 'payout' then 'booking' when 'booking' then 'booking'
    when 'booking_update' then 'booking' when 'job_price' then 'booking'
    -- Messages from the other side
    when 'buyer_message' then 'messages' when 'chat_message' then 'messages' when 'vendor_replied' then 'messages'
    -- Reminders
    when 'shortlist_reminder' then 'reminders' when 'nothing_yet' then 'reminders' when 'lead_reminder' then 'reminders'
    when 'visit_reminder' then 'reminders'
    -- Everything else is always sent: payment_due, payment receipts, account and safety notices, plan notices.
    else 'locked'
  end;
$$;

create or replace function public.notification_pref_check(p_user_id uuid, p_mode text, p_channel text, p_kind text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_group text := public.notification_group_for(p_kind);
  v_row public.notification_channel_prefs;
  v_master boolean;
  v_groups jsonb;
begin
  if v_group = 'locked' then
    return jsonb_build_object('allowed', true, 'group', 'locked', 'locked', true);
  end if;
  if p_mode not in ('buyer', 'vendor') or p_channel not in ('email', 'whatsapp', 'push') then
    return jsonb_build_object('allowed', true, 'group', v_group, 'locked', false);
  end if;
  select * into v_row from public.notification_channel_prefs where user_id = p_user_id and mode = p_mode;
  if not found then
    return jsonb_build_object('allowed', true, 'group', v_group, 'locked', false);
  end if;
  v_master := case p_channel when 'email' then v_row.email_on when 'whatsapp' then v_row.whatsapp_on else v_row.push_on end;
  if not v_master then
    return jsonb_build_object('allowed', false, 'group', v_group, 'locked', false);
  end if;
  v_groups := case p_channel when 'email' then v_row.email_groups when 'whatsapp' then v_row.whatsapp_groups else '{}'::jsonb end;
  return jsonb_build_object(
    'allowed', coalesce((v_groups->>v_group)::boolean, true),
    'group', v_group, 'locked', false);
end;
$$;
revoke all on function public.notification_pref_check(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.notification_pref_check(uuid, text, text, text) to service_role;

create or replace function public.record_notification_pref_skip(p_user_id uuid, p_mode text, p_channel text, p_kind text, p_ref text default null)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.notification_pref_skips (user_id, mode, channel, grp, ref)
  values (p_user_id, p_mode, p_channel, public.notification_group_for(p_kind), left(p_ref, 80));
$$;
revoke all on function public.record_notification_pref_skip(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_notification_pref_skip(uuid, text, text, text, text) to service_role;

-- The signed-in person's own settings ------------------------------------------------------------------------
create or replace function public.get_notification_prefs(p_mode text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row public.notification_channel_prefs;
  v_groups text[] := array['quotes', 'booking', 'messages', 'reminders'];
  v_g text;
  v_email jsonb := '{}'::jsonb;
  v_wa jsonb := '{}'::jsonb;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode' using errcode = '22023';
  end if;
  select * into v_row from public.notification_channel_prefs where user_id = auth.uid() and mode = p_mode;
  foreach v_g in array v_groups loop
    v_email := v_email || jsonb_build_object(v_g, coalesce((v_row.email_groups->>v_g)::boolean, true));
    v_wa := v_wa || jsonb_build_object(v_g, coalesce((v_row.whatsapp_groups->>v_g)::boolean, true));
  end loop;
  return jsonb_build_object(
    'mode', p_mode,
    'email', coalesce(v_row.email_on, true),
    'whatsapp', coalesce(v_row.whatsapp_on, true),
    'push', coalesce(v_row.push_on, true),
    'email_groups', v_email,
    'whatsapp_groups', v_wa);
end;
$$;
revoke all on function public.get_notification_prefs(text) from public, anon;
grant execute on function public.get_notification_prefs(text) to authenticated;

create or replace function public.service_set_notification_pref(
  p_user_id uuid, p_mode text, p_channel text, p_group text, p_on boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode' using errcode = '22023';
  end if;
  if p_channel not in ('email', 'whatsapp', 'push') then
    raise exception 'invalid_channel' using errcode = '22023';
  end if;
  if p_group is not null and (p_channel = 'push' or p_group not in ('quotes', 'booking', 'messages', 'reminders')) then
    raise exception 'invalid_group' using errcode = '22023';
  end if;
  insert into public.notification_channel_prefs (user_id, mode) values (p_user_id, p_mode)
  on conflict (user_id, mode) do nothing;
  if p_group is null then
    update public.notification_channel_prefs
       set email_on = case when p_channel = 'email' then p_on else email_on end,
           whatsapp_on = case when p_channel = 'whatsapp' then p_on else whatsapp_on end,
           push_on = case when p_channel = 'push' then p_on else push_on end,
           updated_at = timezone('utc', now())
     where user_id = p_user_id and mode = p_mode;
  elsif p_channel = 'email' then
    update public.notification_channel_prefs
       set email_groups = email_groups || jsonb_build_object(p_group, p_on), updated_at = timezone('utc', now())
     where user_id = p_user_id and mode = p_mode;
  else
    update public.notification_channel_prefs
       set whatsapp_groups = whatsapp_groups || jsonb_build_object(p_group, p_on), updated_at = timezone('utc', now())
     where user_id = p_user_id and mode = p_mode;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.service_set_notification_pref(uuid, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.service_set_notification_pref(uuid, text, text, text, boolean) to service_role;

create or replace function public.set_notification_pref(p_mode text, p_channel text, p_group text, p_on boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  perform public.service_set_notification_pref(auth.uid(), p_mode, p_channel, p_group, p_on);
  return public.get_notification_prefs(p_mode);
end;
$$;
revoke all on function public.set_notification_pref(text, text, text, boolean) from public, anon;
grant execute on function public.set_notification_pref(text, text, text, boolean) to authenticated;

-- A test push for the signed-in person. The event type is not a group, so it is always sent. -----------------
create or replace function public.notification_send_test(p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_secret text;
begin
  if auth.uid() is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode' using errcode = '22023';
  end if;
  insert into public.notifications (user_id, event_type, title, body, url, mode)
  values (auth.uid()::text, 'push_test', 'Test notification', 'Push notifications are working on this device.',
          case when p_mode = 'vendor' then '/vendor/notifications/' else '/app/notifications/' end, p_mode)
  returning id into v_id;
  begin
    v_secret := current_setting('app.cron_secret', true);
    perform pg_net.http_post(
      url     := rtrim(current_setting('app.supabase_url', true), '/') || '/functions/v1/send-push',
      headers := jsonb_build_object('content-type', 'application/json', 'x-askalert-cron-secret', coalesce(v_secret, '')),
      body    := jsonb_build_object('notificationId', v_id));
  exception when others then
    null;
  end;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.notification_send_test(text) from public, anon;
grant execute on function public.notification_send_test(text) to authenticated;

-- Vendor lead alerts on WhatsApp: the vendor's own switch is checked first. -----------------------------------
do $$
begin
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = 'request_enqueue_vendor_lead_whatsapp_pre110') then
    alter function public.request_enqueue_vendor_lead_whatsapp(uuid, uuid, text, text, text, text, integer)
      rename to request_enqueue_vendor_lead_whatsapp_pre110;
  end if;
end;
$$;
revoke all on function public.request_enqueue_vendor_lead_whatsapp_pre110(uuid, uuid, text, text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.request_enqueue_vendor_lead_whatsapp_pre110(uuid, uuid, text, text, text, text, integer) to service_role;

create or replace function public.request_enqueue_vendor_lead_whatsapp(
  p_lead_id uuid, p_identity_id uuid, p_lead_ref text, p_summary text, p_category_slug text, p_area_slug text,
  p_quantity integer default 1)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
  v_check jsonb;
begin
  select wi.user_id into v_user from public.whatsapp_identities wi where wi.id = p_identity_id;
  if v_user is not null then
    v_check := public.notification_pref_check(v_user, 'vendor', 'whatsapp', 'lead_alert');
    if not (v_check->>'allowed')::boolean then
      perform public.record_notification_pref_skip(v_user, 'vendor', 'whatsapp', 'lead_alert', p_lead_id::text);
      return jsonb_build_object('ok', false, 'reason', 'pref_off');
    end if;
  end if;
  return public.request_enqueue_vendor_lead_whatsapp_pre110(
    p_lead_id, p_identity_id, p_lead_ref, p_summary, p_category_slug, p_area_slug, p_quantity);
end;
$$;
revoke all on function public.request_enqueue_vendor_lead_whatsapp(uuid, uuid, text, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.request_enqueue_vendor_lead_whatsapp(uuid, uuid, text, text, text, text, integer) to service_role;
