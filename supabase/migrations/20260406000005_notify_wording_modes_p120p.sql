-- Prompt 120P: notification wording + separate buyer/vendor feeds.
-- Block A (MONEY RULES) and Block B (NOTIFY RULES) govern this migration.
-- Down: supabase/rollbacks/20260406000005_notify_wording_modes_p120p.down.sql

-- ---------------------------------------------------------------------------
-- 1. Make notifications.mode NOT NULL (backfill first)
--    vendor.* events → mode 'vendor'; everything else → mode 'buyer'
-- ---------------------------------------------------------------------------
update public.notifications
  set mode = case
    when event_type like 'vendor.%' then 'vendor'
    else 'buyer'
  end
  where mode is null;

alter table public.notifications
  alter column mode set not null,
  alter column mode set default 'buyer';

-- ---------------------------------------------------------------------------
-- 2. notification_list(p_mode) — per-mode feed + account-level items
--    Returns the same jsonb shape as the old buyer_list_notifications so
--    existing notifications-remote.ts parsing still works.
-- ---------------------------------------------------------------------------
create or replace function public.notification_list(
  p_mode   text,
  p_limit  integer default 40,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_rows   jsonb;
  v_unread int;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_mode not in ('buyer', 'vendor', 'account') then
    raise exception 'invalid_mode' using errcode = '22023';
  end if;

  select count(*)::int into v_unread
    from public.notifications n
   where n.user_id = v_uid::text
     and (n.mode = p_mode or n.mode = 'account')
     and n.read_at is null;

  select coalesce(jsonb_agg(row_to_json(x)::jsonb), '[]'::jsonb)
    into v_rows
    from (
      select
        n.id,
        n.event_type,
        n.title,
        n.body,
        n.url,
        n.read_at,
        n.created_at,
        n.data
      from public.notifications n
      where n.user_id = v_uid::text
        and (n.mode = p_mode or n.mode = 'account')
      order by n.created_at desc
      limit  greatest(1, least(coalesce(p_limit, 40), 100))
      offset greatest(0, coalesce(p_offset, 0))
    ) x;

  return jsonb_build_object(
    'items',        v_rows,
    'unread_count', v_unread
  );
end;
$$;

revoke all on function public.notification_list(text, integer, integer) from public, anon;
grant execute on function public.notification_list(text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. notification_unread(p_mode) — just the count, cheap for the bell badge
-- ---------------------------------------------------------------------------
create or replace function public.notification_unread(
  p_mode text
)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_count int;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_mode not in ('buyer', 'vendor', 'account') then
    raise exception 'invalid_mode' using errcode = '22023';
  end if;

  select count(*)::int into v_count
    from public.notifications n
   where n.user_id = v_uid::text
     and (n.mode = p_mode or n.mode = 'account')
     and n.read_at is null;

  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.notification_unread(text) from public, anon;
grant execute on function public.notification_unread(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. notification_mark_read(p_id) — mode-aware wrapper
--    (The old buyer_mark_notification_read stays for compat; this new one
--    is used by the unified notification page on both buyer and vendor sides.)
-- ---------------------------------------------------------------------------
create or replace function public.notification_mark_read(
  p_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  update public.notifications
     set read_at = now()
   where id = p_id
     and user_id = v_uid::text
     and read_at is null;
end;
$$;

revoke all on function public.notification_mark_read(uuid) from public, anon;
grant execute on function public.notification_mark_read(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. notification_mark_all_read(p_mode) — bulk mark for a feed
-- ---------------------------------------------------------------------------
create or replace function public.notification_mark_all_read(
  p_mode text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_mode not in ('buyer', 'vendor', 'account') then
    raise exception 'invalid_mode' using errcode = '22023';
  end if;

  update public.notifications
     set read_at = now()
   where user_id = v_uid::text
     and (mode = p_mode or mode = 'account')
     and read_at is null;
end;
$$;

revoke all on function public.notification_mark_all_read(text) from public, anon;
grant execute on function public.notification_mark_all_read(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Re-seed templates with plain-language wording (idempotent upsert).
--    Tokens: {{mode}} → "buyer"/"vendor", {{plan_name}} → "Starter",
--             {{meters_label}} → "Lead Alerts and Messages" (pre-formatted by SQL),
--             {{ends_at}} → "15 April 2027" (pre-formatted by SQL),
--             {{amount_credits}} → plain integer string,
--             {{balance_after}} → plain integer string.
--    None of these tokens are raw DB column names or snake_case codes.
-- ---------------------------------------------------------------------------
insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('admin.reset_usage', null,
   'Your usage was refreshed',
   'An admin refreshed your {{mode}} usage. {{meters_label}}',
   '/app/?tab=plan',
   '["in_app"]'::jsonb,
   null),

  ('admin.grant_plan', null,
   'Plan activated: {{plan_name}}',
   'Your {{plan_name}} plan is now active until {{ends_at}}.',
   '/app/?tab=plan',
   '["in_app","push"]'::jsonb,
   'askalert_plan_active'),

  ('admin.revoke_plan', null,
   'Plan changed',
   'Your {{mode}} plan has been changed to the free tier.',
   '/app/?tab=plan',
   '["in_app","push"]'::jsonb,
   null),

  ('admin.grant_credits', null,
   '{{amount_credits}} credits added',
   '{{amount_credits}} credits were added to your {{mode}} wallet. New balance: {{balance_after}} credits.',
   '/app/?tab=credits',
   '["in_app","push"]'::jsonb,
   null),

  ('admin.revoke_credits', null,
   'Credits adjusted',
   '{{amount_credits}} credits were removed from your {{mode}} wallet. New balance: {{balance_after}} credits.',
   '/app/?tab=credits',
   '["in_app"]'::jsonb,
   null),

  ('admin.suspend_user', null,
   'Your account has been suspended',
   'Your account has been suspended. If you believe this is a mistake, please contact support.',
   '/app/?help=1',
   '["in_app","push"]'::jsonb,
   null),

  ('admin.unsuspend_user', null,
   'Your account has been restored',
   'Your account access has been restored. Welcome back.',
   '/app/',
   '["in_app","push"]'::jsonb,
   null),

  ('vendor.approved', 'vendor',
   'Your vendor profile is approved!',
   'Congratulations — your AskAlert vendor profile has been approved. You can now receive bookings.',
   '/vendor/?tab=home',
   '["in_app","push"]'::jsonb,
   'askalert_vendor_status'),

  ('vendor.needs_info', 'vendor',
   'Action needed on your vendor profile',
   'We need a bit more information before approving your profile. Tap to see what''s needed.',
   '/vendor/?tab=profile',
   '["in_app","push"]'::jsonb,
   'askalert_vendor_status'),

  ('vendor.rejected', 'vendor',
   'Vendor profile not approved',
   'Unfortunately your vendor profile was not approved at this time. Tap to see the reason.',
   '/vendor/?tab=profile',
   '["in_app","push"]'::jsonb,
   'askalert_vendor_status')

on conflict (event_key) do update
  set title_tmpl  = excluded.title_tmpl,
      body_tmpl   = excluded.body_tmpl,
      deep_link   = excluded.deep_link,
      channels    = excluded.channels,
      wa_template = excluded.wa_template;

-- ---------------------------------------------------------------------------
-- 7. Update notify() to default mode 'buyer' when not supplied by caller
--    and to enforce NOT NULL (belt-and-suspenders; column is now NOT NULL).
-- ---------------------------------------------------------------------------
create or replace function public.notify(
  p_user_id    text,
  p_mode       text,
  p_event_key  text,
  p_params     jsonb  default '{}'::jsonb,
  p_deep_link  text   default null,
  p_dedupe_key text   default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tmpl   public.notification_templates%rowtype;
  v_title  text;
  v_body   text;
  v_url    text;
  v_id     uuid;
  v_key    text;
  v_val    text;
  v_mode   text;
  v_secret text;
begin
  -- Resolve mode (never null; default to buyer)
  v_mode := coalesce(nullif(trim(p_mode), ''), 'buyer');

  -- Dedup check: if same dedupe_key already fired, return existing id.
  if p_dedupe_key is not null then
    select id into v_id
      from public.notifications
     where dedupe_key = p_dedupe_key
     limit 1;
    if found then
      return v_id;
    end if;
  end if;

  -- Fetch template
  select * into v_tmpl
    from public.notification_templates
   where event_key = p_event_key;

  if not found then
    raise exception 'notify: unknown event_key "%"', p_event_key using errcode = '22023';
  end if;

  -- Interpolate {{tokens}} in title and body
  v_title := v_tmpl.title_tmpl;
  v_body  := v_tmpl.body_tmpl;

  for v_key, v_val in
    select k, v from jsonb_each_text(coalesce(p_params, '{}'::jsonb))
  loop
    v_title := replace(v_title, '{{' || v_key || '}}', coalesce(v_val, ''));
    v_body  := replace(v_body,  '{{' || v_key || '}}', coalesce(v_val, ''));
  end loop;

  -- Build deep_link URL (caller override or template default)
  v_url := coalesce(p_deep_link, v_tmpl.deep_link);

  -- Insert notification row
  insert into public.notifications
    (user_id, event_type, title, body, url, data, mode, dedupe_key)
  values
    (p_user_id, p_event_key, v_title, v_body, v_url,
     coalesce(p_params, '{}'::jsonb),
     v_mode,
     p_dedupe_key)
  returning id into v_id;

  -- Fan out push if channels includes "push"
  if v_tmpl.channels ? 'push' then
    begin
      v_secret := current_setting('app.cron_secret', true);
      perform pg_net.http_post(
        url     := rtrim(current_setting('app.supabase_url', true), '/') || '/functions/v1/send-push',
        headers := jsonb_build_object(
          'content-type',           'application/json',
          'x-askalert-cron-secret', coalesce(v_secret, '')
        ),
        body    := jsonb_build_object('notificationId', v_id)
      );
    exception when others then
      null; -- push failures never block the in-app write
    end;
  end if;

  return v_id;
end;
$$;

revoke all on function public.notify(text, text, text, jsonb, text, text) from public, anon;
grant execute on function public.notify(text, text, text, jsonb, text, text) to service_role, authenticated;
