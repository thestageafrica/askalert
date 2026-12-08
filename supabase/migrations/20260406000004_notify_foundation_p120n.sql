-- Prompt 120N: notification foundation — notification_templates, notify(), admin event wiring.
-- Block A (MONEY RULES) and Block B (NOTIFY RULES) govern this migration.
-- Down: supabase/rollbacks/20260406000004_notify_foundation_p120n.down.sql

-- ---------------------------------------------------------------------------
-- 1. Extend notifications table: mode + dedupe_key
-- ---------------------------------------------------------------------------
alter table public.notifications
  add column if not exists mode text,                   -- 'buyer' | 'vendor' | null (legacy)
  add column if not exists dedupe_key text;             -- prevents double-fire

create unique index if not exists notifications_dedupe_key_idx
  on public.notifications (dedupe_key)
  where dedupe_key is not null;

create index if not exists notifications_user_mode_idx
  on public.notifications (user_id, mode, created_at desc);

-- ---------------------------------------------------------------------------
-- 2. notification_templates — event registry (seeded for events 1-7 below)
-- ---------------------------------------------------------------------------
create table if not exists public.notification_templates (
  event_key   text primary key,
  mode        text,          -- 'buyer' | 'vendor' | null = both
  title_tmpl  text not null, -- {{plan_name}}, {{amount_credits}}, {{meters}} etc.
  body_tmpl   text not null,
  deep_link   text not null default '/app/',
  channels    jsonb not null default '["in_app"]'::jsonb,
  wa_template text           -- approved WhatsApp template name, null = no WA send
);

revoke all on public.notification_templates from public, anon, authenticated;
grant select on public.notification_templates to service_role, authenticated;

-- Seed events 1–7 from the Phase-11 notification matrix.
insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  -- 1. Admin reset usage
  ('admin.reset_usage', null,
   'Your usage was refreshed',
   'An admin refreshed your {{mode}} usage. {{meters_label}}',
   '/app/?tab=plan',
   '["in_app"]'::jsonb,
   null),

  -- 2. Plan granted (buyer or vendor)
  ('admin.grant_plan', null,
   'Plan activated: {{plan_name}}',
   'Your {{plan_name}} plan is now active until {{ends_at}}.',
   '/app/?tab=plan',
   '["in_app","push"]'::jsonb,
   'askalert_plan_active'),

  -- 3. Plan revoked / downgraded
  ('admin.revoke_plan', null,
   'Plan changed',
   'Your {{mode}} plan has been changed to the free tier.',
   '/app/?tab=plan',
   '["in_app","push"]'::jsonb,
   null),

  -- 4. Credits granted
  ('admin.grant_credits', null,
   '{{amount_credits}} credits added',
   '{{amount_credits}} credits were added to your {{mode}} wallet. New balance: {{balance_after}} credits.',
   '/app/?tab=credits',
   '["in_app","push"]'::jsonb,
   null),

  -- 5. Credits revoked
  ('admin.revoke_credits', null,
   'Credits adjusted',
   '{{amount_credits}} credits were removed from your {{mode}} wallet. New balance: {{balance_after}} credits.',
   '/app/?tab=credits',
   '["in_app"]'::jsonb,
   null),

  -- 6. Account suspended or restored (applies to buyer or vendor role)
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

  -- 7. Vendor review decisions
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
  set title_tmpl = excluded.title_tmpl,
      body_tmpl  = excluded.body_tmpl,
      deep_link  = excluded.deep_link,
      channels   = excluded.channels,
      wa_template = excluded.wa_template;

-- ---------------------------------------------------------------------------
-- 3. notify() — the single entry point for all user-facing notifications.
--    Block B rule: never insert into notifications directly from feature code.
--
--    Returns: the notifications.id that was written (or existing id if deduped).
-- ---------------------------------------------------------------------------
create or replace function public.notify(
  p_user_id    text,
  p_mode       text,          -- 'buyer' | 'vendor'
  p_event_key  text,
  p_params     jsonb  default '{}'::jsonb,
  p_deep_link  text   default null,   -- overrides template deep_link when supplied
  p_dedupe_key text   default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tmpl   public.notification_templates;
  v_title  text;
  v_body   text;
  v_url    text;
  v_dk     text := nullif(trim(coalesce(p_dedupe_key, '')), '');
  v_id     uuid;
  v_param  record;
  v_key    text;
  v_val    text;
  v_base   text;
  v_secret text;
begin
  -- Dedupe: if a row with this key already exists, return it and stop.
  if v_dk is not null then
    select id into v_id
      from public.notifications
     where dedupe_key = v_dk
     limit 1;
    if found then
      return v_id;
    end if;
  end if;

  -- Look up the template.
  select * into v_tmpl
    from public.notification_templates
   where event_key = p_event_key;

  if not found then
    raise exception 'notify: unknown event_key "%"', p_event_key using errcode = '22023';
  end if;

  -- Simple {{key}} interpolation on title and body.
  v_title := v_tmpl.title_tmpl;
  v_body  := v_tmpl.body_tmpl;
  v_url   := coalesce(nullif(trim(coalesce(p_deep_link, '')), ''), v_tmpl.deep_link);

  -- Replace {{mode}} explicitly.
  v_title := replace(v_title, '{{mode}}', coalesce(p_mode, ''));
  v_body  := replace(v_body,  '{{mode}}', coalesce(p_mode, ''));

  -- Replace each param key.
  for v_key, v_val in
    select key, value #>> '{}' from jsonb_each(coalesce(p_params, '{}'::jsonb))
  loop
    v_title := replace(v_title, '{{' || v_key || '}}', coalesce(v_val, ''));
    v_body  := replace(v_body,  '{{' || v_key || '}}', coalesce(v_val, ''));
  end loop;

  -- Write in-app notification.
  insert into public.notifications
    (user_id, event_type, title, body, url, data, mode, dedupe_key)
  values
    (p_user_id,
     p_event_key,
     v_title,
     v_body,
     v_url,
     coalesce(p_params, '{}'::jsonb),
     p_mode,
     v_dk)
  returning id into v_id;

  -- Queue push when the template includes 'push' as a channel.
  -- We call send-push via pg_net; it fans to all VAPID subscriptions for the user.
  if v_tmpl.channels ? 'push' then
    begin
      select value into v_base
        from public.app_runtime_config
       where key = 'functions_base_url';
      select value into v_secret
        from public.app_runtime_config
       where key = 'cron_shared_secret';

      if v_base is not null and length(trim(v_base)) > 0 then
        perform net.http_post(
          url     := rtrim(v_base, '/') || '/send-push',
          headers := jsonb_build_object(
            'content-type',              'application/json',
            'x-askalert-cron-secret',    coalesce(v_secret, '')
          ),
          body    := jsonb_build_object('notificationId', v_id)
        );
      end if;
    exception
      when others then
        null; -- Push failures never block the in-app write
    end;
  end if;

  return v_id;
end;
$$;

revoke all on function public.notify(text, text, text, jsonb, text, text) from public, anon;
grant execute on function public.notify(text, text, text, jsonb, text, text) to service_role, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Update admin_reset_usage to call notify()
-- ---------------------------------------------------------------------------
create or replace function public.admin_reset_usage(
  p_user_id uuid,
  p_mode    text,
  p_meters  text[] default null,
  p_reason  text   default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted   integer := 0;
  v_wa_reset  integer := 0;
  v_period    timestamptz := date_trunc('month', timezone('utc', now()));

  v_buyer_meters   constant text[] := array[
    'request','relay_message','assist_suggestion','ai_suggestion',
    'autopilot_session','lead_alert','chat_message','ai_call','stt_minute',
    'wa_service','wa_template'
  ];
  v_vendor_meters  constant text[] := array[
    'chat_message','lead_alert','ai_call','stt_minute',
    'relay_message','assist_suggestion','ai_suggestion','autopilot_session'
  ];

  v_meter_map jsonb := '{
    "request":          ["request"],
    "relay_message":    ["relay_message"],
    "chat":             ["relay_message","wa_service","wa_template"],
    "assist_suggestion":["assist_suggestion","ai_suggestion"],
    "autopilot":        ["autopilot_session"],
    "whatsapp_free_asks":["whatsapp_free_asks"],
    "lead_alert":       ["lead_alert"],
    "chat_message":     ["chat_message"],
    "ai_call":          ["ai_call"],
    "stt":              ["stt_minute"]
  }'::jsonb;

  v_types_to_delete text[];
  v_m               text;
  v_arr             jsonb;
  v_meters_label    text;
  v_notif_id        uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'user_required' using errcode = '22023';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'mode_invalid' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  v_types_to_delete := '{}';

  if p_meters is null then
    v_types_to_delete := case
      when p_mode = 'buyer' then v_buyer_meters
      else v_vendor_meters
    end;
    v_meters_label := 'All your usage meters were refreshed.';
  else
    foreach v_m in array p_meters loop
      v_arr := v_meter_map -> v_m;
      if v_arr is not null then
        select array_agg(distinct t)
          into v_types_to_delete
          from (
            select unnest(v_types_to_delete)
            union
            select jsonb_array_elements_text(v_arr)
          ) as t(t);
      end if;
    end loop;
    v_meters_label := 'Refreshed: ' || array_to_string(p_meters, ', ') || '.';
  end if;

  if array_length(v_types_to_delete, 1) > 0 then
    delete from public.usage_events u
     where u.user_id = p_user_id
       and coalesce(u.mode, p_mode) = p_mode
       and u.type = any(v_types_to_delete)
       and u.created_at >= v_period;
    get diagnostics v_deleted = row_count;
  end if;

  if p_meters is null
     or 'whatsapp_free_asks' = any(p_meters)
     or 'request' = any(p_meters) then
    update public.whatsapp_identities wi
       set free_requests_used = 0
     where wi.user_id = p_user_id
       and coalesce(wi.free_requests_used, 0) > 0;
    get diagnostics v_wa_reset = row_count;
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text),
    'admin.reset_usage',
    'usage_events',
    p_user_id,
    jsonb_build_object(
      'mode', p_mode,
      'meters', coalesce(p_meters, array['all']),
      'types_deleted', v_types_to_delete,
      'deleted', v_deleted,
      'whatsapp_free_reset', v_wa_reset,
      'reason', left(trim(p_reason), 500)
    )
  );

  -- Notify the user (event 1 — in-app only per matrix)
  v_notif_id := public.notify(
    p_user_id    := p_user_id::text,
    p_mode       := p_mode,
    p_event_key  := 'admin.reset_usage',
    p_params     := jsonb_build_object('meters_label', v_meters_label),
    p_dedupe_key := 'admin.reset_usage:' || p_user_id::text || ':' || p_mode || ':' ||
                    to_char(timezone('utc', now()), 'YYYY-MM-DD')
  );

  return jsonb_build_object(
    'ok', true,
    'deleted', v_deleted,
    'whatsapp_free_reset', v_wa_reset,
    'mode', p_mode,
    'meters', coalesce(p_meters, array['all']),
    'notification_id', v_notif_id
  );
end;
$$;

revoke all on function public.admin_reset_usage(uuid, text, text[], text) from public, anon;
grant execute on function public.admin_reset_usage(uuid, text, text[], text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. admin_grant_plan — add notify() call (event 2)
-- ---------------------------------------------------------------------------
create or replace function public.admin_grant_plan(
  p_user_id  uuid,
  p_mode     text,
  p_plan_slug text,
  p_days     integer,
  p_reason   text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan_id    text;
  v_version    integer;
  v_plan_name  text;
  v_starts     timestamptz := timezone('utc', now());
  v_ends       timestamptz;
  v_sub_id     uuid;
  v_notif_id   uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then raise exception 'user_required' using errcode = '22023'; end if;
  if p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  if coalesce(p_days, 0) < 1 or p_days > 3650 then raise exception 'days_invalid' using errcode = '22023'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;

  select p.id, pv.version, p.name
    into v_plan_id, v_version, v_plan_name
    from public.plans p
    join public.plan_versions pv on pv.plan_id = p.id
   where p.slug = p_plan_slug and p.audience = p_mode
     and p.disabled = false and p.slug not in ('buyer_free', 'vendor_free')
   order by pv.version desc limit 1;

  if v_plan_id is null then raise exception 'plan_not_found' using errcode = 'P0002'; end if;

  v_ends := v_starts + make_interval(days => p_days);

  update public.subscriptions
     set status = 'cancelled', ends_at = v_starts, updated_at = timezone('utc', now())
   where user_id = p_user_id and mode = p_mode and status = 'active';

  insert into public.subscriptions (user_id, plan_id, version, mode, starts_at, ends_at, status)
  values (p_user_id, v_plan_id, v_version, p_mode, v_starts, v_ends, 'active')
  returning id into v_sub_id;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'admin.grant_plan', 'subscriptions', p_user_id,
    jsonb_build_object('mode', p_mode, 'plan_slug', p_plan_slug, 'plan_id', v_plan_id,
                       'days', p_days, 'ends_at', v_ends, 'reason', left(trim(p_reason), 500),
                       'subscription_id', v_sub_id)
  );

  -- Notify (event 2)
  v_notif_id := public.notify(
    p_user_id    := p_user_id::text,
    p_mode       := p_mode,
    p_event_key  := 'admin.grant_plan',
    p_params     := jsonb_build_object(
                      'plan_name', coalesce(v_plan_name, p_plan_slug),
                      'ends_at',   to_char(v_ends at time zone 'Africa/Lagos', 'Mon DD, YYYY')
                    ),
    p_dedupe_key := 'admin.grant_plan:' || v_sub_id::text
  );

  return jsonb_build_object(
    'ok', true, 'subscription_id', v_sub_id, 'plan_id', v_plan_id,
    'plan_slug', p_plan_slug, 'mode', p_mode, 'ends_at', v_ends,
    'notification_id', v_notif_id
  );
end;
$$;

revoke all on function public.admin_grant_plan(uuid, text, text, integer, text) from public, anon;
grant execute on function public.admin_grant_plan(uuid, text, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. admin_revoke_plan — add notify() call (event 3)
-- ---------------------------------------------------------------------------
create or replace function public.admin_revoke_plan(
  p_user_id uuid,
  p_mode    text,
  p_reason  text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_revoked  integer := 0;
  v_notif_id uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then raise exception 'user_required' using errcode = '22023'; end if;
  if p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;

  update public.subscriptions
     set status = 'cancelled', ends_at = timezone('utc', now()), updated_at = timezone('utc', now())
   where user_id = p_user_id and mode = p_mode and status = 'active'
     and plan_id not in (select p.id from public.plans p where p.slug in ('buyer_free', 'vendor_free'));
  get diagnostics v_revoked = row_count;

  perform public.ensure_plan_assignment(p_user_id, p_mode);

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'admin.revoke_plan', 'subscriptions', p_user_id,
    jsonb_build_object('mode', p_mode, 'revoked', v_revoked, 'reason', left(trim(p_reason), 500))
  );

  -- Notify (event 3)
  v_notif_id := public.notify(
    p_user_id    := p_user_id::text,
    p_mode       := p_mode,
    p_event_key  := 'admin.revoke_plan',
    p_params     := jsonb_build_object('mode', p_mode),
    p_dedupe_key := 'admin.revoke_plan:' || p_user_id::text || ':' || p_mode || ':' ||
                    to_char(timezone('utc', now()), 'YYYY-MM-DD-HH24')
  );

  return jsonb_build_object('ok', true, 'mode', p_mode, 'revoked', v_revoked, 'notification_id', v_notif_id);
end;
$$;

revoke all on function public.admin_revoke_plan(uuid, text, text) from public, anon;
grant execute on function public.admin_revoke_plan(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. admin_grant_credits — add notify() call (event 4)
-- ---------------------------------------------------------------------------
create or replace function public.admin_grant_credits(
  p_user_id       uuid,
  p_mode          text,
  p_amount_credits integer,
  p_reason        text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result   jsonb;
  v_notif_id uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then raise exception 'user_required' using errcode = '22023'; end if;
  if p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  if coalesce(p_amount_credits, 0) < 1 then raise exception 'amount_invalid' using errcode = '22023'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;

  v_result := public.credit_ledger_apply(
    p_user_id, p_mode, 'grant', p_amount_credits,
    left(trim(p_reason), 500), null, auth.uid(), jsonb_build_object('admin_grant', true)
  );

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'admin.grant_credits', 'credit_ledger', p_user_id,
    jsonb_build_object('mode', p_mode, 'amount_credits', p_amount_credits,
                       'reason', left(trim(p_reason), 500),
                       'ledger_id', v_result->>'ledger_id', 'balance_after', v_result->>'balance_after')
  );

  -- Notify (event 4)
  v_notif_id := public.notify(
    p_user_id    := p_user_id::text,
    p_mode       := p_mode,
    p_event_key  := 'admin.grant_credits',
    p_params     := jsonb_build_object(
                      'amount_credits', p_amount_credits::text,
                      'balance_after',  coalesce(v_result->>'balance_after', '?')
                    ),
    p_dedupe_key := 'admin.grant_credits:' || coalesce(v_result->>'ledger_id', gen_random_uuid()::text)
  );

  return v_result || jsonb_build_object('notification_id', v_notif_id);
end;
$$;

revoke all on function public.admin_grant_credits(uuid, text, integer, text) from public, anon;
grant execute on function public.admin_grant_credits(uuid, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. admin_revoke_credits — add notify() call (event 5)
-- ---------------------------------------------------------------------------
create or replace function public.admin_revoke_credits(
  p_user_id       uuid,
  p_mode          text,
  p_amount_credits integer,
  p_reason        text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result   jsonb;
  v_notif_id uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null then raise exception 'user_required' using errcode = '22023'; end if;
  if p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  if coalesce(p_amount_credits, 0) < 1 then raise exception 'amount_invalid' using errcode = '22023'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;

  v_result := public.credit_ledger_apply(
    p_user_id, p_mode, 'void', p_amount_credits,
    left(trim(p_reason), 500), null, auth.uid(), jsonb_build_object('admin_revoke', true)
  );

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    coalesce(auth.jwt() ->> 'email', auth.uid()::text), 'admin.revoke_credits', 'credit_ledger', p_user_id,
    jsonb_build_object('mode', p_mode, 'amount_credits', p_amount_credits,
                       'reason', left(trim(p_reason), 500),
                       'ledger_id', v_result->>'ledger_id', 'balance_after', v_result->>'balance_after',
                       'ok', v_result->>'ok')
  );

  -- Notify (event 5)
  v_notif_id := public.notify(
    p_user_id    := p_user_id::text,
    p_mode       := p_mode,
    p_event_key  := 'admin.revoke_credits',
    p_params     := jsonb_build_object(
                      'amount_credits', p_amount_credits::text,
                      'balance_after',  coalesce(v_result->>'balance_after', '?')
                    ),
    p_dedupe_key := 'admin.revoke_credits:' || coalesce(v_result->>'ledger_id', gen_random_uuid()::text)
  );

  return v_result || jsonb_build_object('notification_id', v_notif_id);
end;
$$;

revoke all on function public.admin_revoke_credits(uuid, text, integer, text) from public, anon;
grant execute on function public.admin_revoke_credits(uuid, text, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. admin_set_user_role_status — add notify() for suspend/unsuspend (event 6)
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_user_role_status(
  p_user_id uuid,
  p_role    text,
  p_status  text,
  p_reason  text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event_key text;
begin
  if not public.is_admin() then
    raise exception 'Not authorised';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Reason is required';
  end if;
  if p_status not in ('active', 'pending', 'suspended') then
    raise exception 'Invalid status';
  end if;

  update public.user_roles
     set status = p_status, updated_at = timezone('utc', now())
   where user_id = p_user_id and role = p_role;

  if not found then
    insert into public.user_roles (user_id, role, status)
    values (p_user_id, p_role, p_status);
  end if;

  perform public.admin_write_audit(
    'user.role_status', 'user_roles', p_user_id::text,
    jsonb_build_object('role', p_role, 'status', p_status, 'reason', p_reason)
  );

  -- Notify (event 6): mode derives from role
  v_event_key := case p_status
    when 'suspended' then 'admin.suspend_user'
    when 'active'    then 'admin.unsuspend_user'
    else null
  end;

  if v_event_key is not null then
    perform public.notify(
      p_user_id    := p_user_id::text,
      p_mode       := case when p_role = 'vendor' then 'vendor' else 'buyer' end,
      p_event_key  := v_event_key,
      p_params     := '{}'::jsonb,
      p_dedupe_key := v_event_key || ':' || p_user_id::text || ':' || p_role || ':' ||
                      to_char(timezone('utc', now()), 'YYYY-MM-DD-HH24')
    );
  end if;
end;
$$;

revoke all on function public.admin_set_user_role_status(uuid, text, text, text) from public;
grant execute on function public.admin_set_user_role_status(uuid, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. admin_review_vendor — add notify() for decisions (event 7)
-- ---------------------------------------------------------------------------
create or replace function public.admin_review_vendor(
  p_vendor_id uuid,
  p_action    text,
  p_reason    text    default '',
  p_message   text    default '',
  p_tier      text    default null,
  p_items     text[]  default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile  public.vendor_profiles;
  v_from     text;
  v_to       text;
  v_reason   text := btrim(coalesce(p_reason, ''));
  v_message  text := btrim(coalesce(p_message, ''));
  v_missing  text[];
  v_open     text[];
  v_blockers jsonb;
  v_requested text;
  v_tiers    public.vendor_verification_tier[];
  v_item     text;
  v_items    text[] := coalesce(p_items, '{}');
  v_event_key text;
begin
  if p_action in ('approve', 'reject', 'suspend', 'unsuspend') then
    if not public.has_admin_role(array['admin_super', 'admin_operations']) then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
  elsif p_action = 'request_info' then
    if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
      raise exception 'not_authorised' using errcode = '42501';
    end if;
  else
    raise exception 'unknown_action' using errcode = '22023';
  end if;

  select * into v_profile from public.vendor_profiles where id = p_vendor_id for update;
  if not found then raise exception 'no_profile' using errcode = 'P0002'; end if;
  v_from := v_profile.status::text;

  if v_message <> '' and (v_message ~ '[0-9][0-9 -]{8,}[0-9]' or position('@' in v_message) > 0) then
    raise exception 'message_has_personal_data' using errcode = '22023';
  end if;
  if char_length(v_message) > 1000 or char_length(v_reason) > 500 then
    raise exception 'text_too_long' using errcode = '22023';
  end if;

  if p_action = 'approve' then
    if v_from <> 'pending_review' then raise exception 'not_pending' using errcode = 'P0001'; end if;

    v_missing := public.vendor_requirements_met(p_vendor_id);
    if cardinality(v_missing) > 0 then
      raise exception 'incomplete:%', array_to_string(v_missing, ',') using errcode = 'P0001';
    end if;
    v_blockers := public.vendor_document_approval_blockers(p_vendor_id);
    if jsonb_array_length(v_blockers) > 0 then
      raise exception 'document_blockers:%', (
        select string_agg(distinct b ->> 'reason', ',') from jsonb_array_elements(v_blockers) as b
      ) using errcode = 'P0001';
    end if;
    v_open := public.vendor_review_open_checks(p_vendor_id);
    if cardinality(v_open) > 0 then
      raise exception 'checklist_open:%', array_to_string(v_open, ',') using errcode = 'P0001';
    end if;

    v_requested := coalesce(nullif(btrim(coalesce(p_tier, '')), ''),
                            case when v_profile.entity_type::text = 'business' then 'business' else 'id' end);
    if v_requested not in ('phone', 'id', 'business') then raise exception 'tier_not_available' using errcode = '22023'; end if;
    if v_requested = 'business' and v_profile.entity_type::text <> 'business' then
      raise exception 'tier_not_supported' using errcode = '22023';
    end if;
    v_tiers := case v_requested
      when 'phone' then array['phone']::public.vendor_verification_tier[]
      when 'id'    then array['phone','id']::public.vendor_verification_tier[]
      else              array['phone','id','business']::public.vendor_verification_tier[]
    end;

    v_to := 'approved';
    v_event_key := 'vendor.approved';
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
       set status = 'approved'::public.vendor_profile_status, verification_tiers = v_tiers,
           review_reason = null, review_items = '{}',
           reviewed_at = timezone('utc', now()), reviewed_by = auth.uid(), updated_at = timezone('utc', now())
     where id = p_vendor_id;
    perform set_config('askalert.vendor_internal', 'off', true);

    insert into public.user_roles (user_id, role, status) values (v_profile.user_id, 'vendor', 'active')
    on conflict (user_id, role) do update set status = 'active';

  elsif p_action = 'request_info' then
    if v_from <> 'pending_review' then raise exception 'not_pending' using errcode = 'P0001'; end if;
    if cardinality(v_items) < 1 or cardinality(v_items) > 30 then raise exception 'items_required' using errcode = '22023'; end if;
    foreach v_item in array v_items loop
      if v_item !~ '^(doc:[a-z_]+|licence:[a-z0-9-]{1,60}/[a-z0-9-]{1,80}:[a-z0-9-]{1,80}|[a-z_]{2,40})$' then
        raise exception 'invalid_items' using errcode = '22023';
      end if;
    end loop;
    if char_length(v_message) < 5 then raise exception 'message_required' using errcode = '22023'; end if;

    v_to := 'needs_info';
    v_event_key := 'vendor.needs_info';
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
       set status = 'needs_info'::public.vendor_profile_status, review_reason = v_message,
           review_items = v_items, reviewed_at = timezone('utc', now()), reviewed_by = auth.uid(),
           updated_at = timezone('utc', now())
     where id = p_vendor_id;
    perform set_config('askalert.vendor_internal', 'off', true);

    delete from public.vendor_review_checks where vendor_profile_id = p_vendor_id;
    insert into public.user_roles (user_id, role, status) values (v_profile.user_id, 'vendor', 'pending')
    on conflict (user_id, role) do update set status = 'pending';

  elsif p_action = 'reject' then
    if v_from not in ('pending_review', 'needs_info') then raise exception 'not_reviewable' using errcode = 'P0001'; end if;
    if char_length(v_reason) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;
    if char_length(v_message) < 5 then raise exception 'message_required' using errcode = '22023'; end if;

    v_to := 'rejected';
    v_event_key := 'vendor.rejected';
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
       set status = 'rejected'::public.vendor_profile_status, review_reason = v_message, review_items = '{}',
           reviewed_at = timezone('utc', now()), reviewed_by = auth.uid(), updated_at = timezone('utc', now())
     where id = p_vendor_id;
    perform set_config('askalert.vendor_internal', 'off', true);

    delete from public.vendor_review_checks where vendor_profile_id = p_vendor_id;
    insert into public.user_roles (user_id, role, status) values (v_profile.user_id, 'vendor', 'pending')
    on conflict (user_id, role) do update set status = 'pending';

  elsif p_action = 'suspend' then
    if v_from <> 'approved' then raise exception 'not_approved' using errcode = 'P0001'; end if;
    if char_length(v_reason) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;

    v_to := 'suspended';
    v_event_key := 'admin.suspend_user';
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
       set status = 'suspended'::public.vendor_profile_status, review_reason = nullif(v_message, ''),
           reviewed_at = timezone('utc', now()), reviewed_by = auth.uid(), updated_at = timezone('utc', now())
     where id = p_vendor_id;
    perform set_config('askalert.vendor_internal', 'off', true);
    update public.user_roles set status = 'suspended'
     where user_id = v_profile.user_id and role = 'vendor';

  else -- unsuspend
    if v_from <> 'suspended' then raise exception 'not_suspended' using errcode = 'P0001'; end if;
    if char_length(v_reason) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;

    v_to := 'approved';
    v_event_key := 'admin.unsuspend_user';
    perform set_config('askalert.vendor_internal', 'on', true);
    update public.vendor_profiles
       set status = 'approved'::public.vendor_profile_status, review_reason = null,
           reviewed_at = timezone('utc', now()), reviewed_by = auth.uid(), updated_at = timezone('utc', now())
     where id = p_vendor_id;
    perform set_config('askalert.vendor_internal', 'off', true);
    update public.user_roles set status = 'active'
     where user_id = v_profile.user_id and role = 'vendor';
  end if;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    auth.uid()::text, 'vendor_' || p_action, 'vendor_profiles', p_vendor_id,
    jsonb_strip_nulls(jsonb_build_object(
      'from', v_from, 'to', v_to,
      'reason', nullif(v_reason, ''),
      'message', nullif(v_message, ''),
      'items', case when p_action = 'request_info' then to_jsonb(v_items) else null end,
      'tiers', case when p_action = 'approve' then to_jsonb(v_tiers) else null end
    ))
  );

  -- Notify (event 7: vendor.approved / vendor.needs_info / vendor.rejected; event 6: suspend/unsuspend)
  if v_event_key is not null then
    perform public.notify(
      p_user_id    := v_profile.user_id::text,
      p_mode       := 'vendor',
      p_event_key  := v_event_key,
      p_params     := '{}'::jsonb,
      p_dedupe_key := v_event_key || ':' || p_vendor_id::text || ':' ||
                      to_char(timezone('utc', now()), 'YYYY-MM-DD-HH24')
    );
  end if;

  return jsonb_build_object('status', v_to);
end;
$$;

revoke all on function public.admin_review_vendor(uuid, text, text, text, text, text[]) from public, anon;
grant execute on function public.admin_review_vendor(uuid, text, text, text, text, text[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 11. RLS: authenticated users can read their own notifications by user_id.
--     (The existing policies already allow this; just ensure the new columns
--      are covered — no changes needed to grants since mode/dedupe_key are
--      new columns on an already-readable row.)
-- ---------------------------------------------------------------------------

-- allow admins to read the new notification_id from admin actions
grant select on public.notification_templates to authenticated;
