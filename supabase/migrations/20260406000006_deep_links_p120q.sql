-- Prompt 120Q: notification deep links — fix templates, add resolve_deep_link(),
-- update notify() to store mode-aware paths.
-- Down: supabase/rollbacks/20260406000006_deep_links_p120q.down.sql

-- ---------------------------------------------------------------------------
-- 1. resolve_deep_link(event_key, mode) — mirrors resolveLink() in TypeScript.
--    Every notify() call uses this to build the stored url so push, bell and
--    centre all navigate to the exact same path.
-- ---------------------------------------------------------------------------
create or replace function public.resolve_deep_link(
  p_event_key text,
  p_mode      text   default 'buyer',
  p_id        text   default null,
  p_tx_ref    text   default null
)
returns text
language plpgsql
immutable
security invoker
set search_path = public
as $$
declare
  v_buyer boolean := p_mode = 'buyer' or p_mode = 'account';
begin
  return case p_event_key
    -- Events 1-3: plan page
    when 'admin.reset_usage',
         'admin.grant_plan',
         'admin.revoke_plan',
         'plan.expiring',
         'purchase.confirmed' then
      case when v_buyer then '/app/plan/' else '/vendor/plan/' end

    -- Events 4-5: credits page
    when 'admin.grant_credits',
         'admin.revoke_credits',
         'credits.low',
         'credits.empty' then
      case when v_buyer then '/app/credits/' else '/vendor/credits/' end

    -- Event 6: help
    when 'admin.suspend_user',
         'admin.unsuspend_user' then '/app/help/'

    -- Event 7: vendor profile / home
    when 'vendor.approved'   then '/vendor/'
    when 'vendor.needs_info' then '/vendor/profile/'
    when 'vendor.rejected'   then '/vendor/profile/'

    -- Events 8-9: payment receipt / retry
    when 'payment.received',
         'refund.issued' then
      case when p_id is not null
        then '/app/invoices/?id=' || p_id
        else '/app/invoices/'
      end
    when 'payment.failed' then
      case when p_tx_ref is not null
        then '/app/payment/return/?tx_ref=' || p_tx_ref
        else '/app/plan/'
      end

    -- Event 14: booking (vendor)
    when 'booking.paid.vendor' then
      case when p_id is not null
        then '/vendor/bookings/?id=' || p_id
        else '/vendor/bookings/'
      end

    -- Events 15-17: earnings / payout
    when 'job.complete.vendor',
         'payout.processing',
         'payout.paid',
         'payout.failed' then '/vendor/earnings/'

    -- Event 18: payout held
    when 'payout.held' then
      case when v_buyer then
        case when p_id is not null
          then '/app/request/open/?id=' || p_id
          else '/app/bookings/'
        end
      else
        case when p_id is not null
          then '/vendor/bookings/?id=' || p_id
          else '/vendor/bookings/'
        end
      end

    -- Event 19: bank account
    when 'bank.verified',
         'bank.name_mismatch' then '/vendor/profile/'

    -- Fallback
    else case when v_buyer then '/app/' else '/vendor/' end
  end;
end;
$$;

-- No special grants needed — this is called only by notify() (security definer).

-- ---------------------------------------------------------------------------
-- 2. Update notification_templates with correct deep_link values.
--    Templates use null deep_link to mean "resolve at runtime by mode".
--    For mode-neutral events (admin.*, account) we store a sentinel
--    'mode:plan', 'mode:credits', 'mode:help'; notify() resolves it.
--    For vendor-specific events we store the actual /vendor/... path.
-- ---------------------------------------------------------------------------
update public.notification_templates set
  deep_link = 'mode:plan'
where event_key in ('admin.reset_usage', 'admin.grant_plan', 'admin.revoke_plan');

update public.notification_templates set
  deep_link = 'mode:credits'
where event_key in ('admin.grant_credits', 'admin.revoke_credits');

update public.notification_templates set
  deep_link = '/app/help/'
where event_key in ('admin.suspend_user', 'admin.unsuspend_user');

update public.notification_templates set
  deep_link = '/vendor/'
where event_key = 'vendor.approved';

update public.notification_templates set
  deep_link = '/vendor/profile/'
where event_key in ('vendor.needs_info', 'vendor.rejected');

-- ---------------------------------------------------------------------------
-- 3. Update existing notification rows that have wrong deep links.
--    Fix only the rows with the known bad ?tab= patterns.
-- ---------------------------------------------------------------------------
update public.notifications
  set url = '/app/plan/'
where url like '/app/?tab=plan%'
   or url like '/vendor/?tab=home%';

update public.notifications
  set url = '/app/credits/'
where url like '/app/?tab=credits%';

update public.notifications
  set url = '/app/help/'
where url like '/app/?help=%';

update public.notifications
  set url = '/vendor/profile/'
where url like '/vendor/?tab=profile%';

-- ---------------------------------------------------------------------------
-- 4. Replace notify() with a version that calls resolve_deep_link() so the
--    stored url is always the right path for the notification's mode.
-- ---------------------------------------------------------------------------
create or replace function public.notify(
  p_user_id    text,
  p_mode       text,
  p_event_key  text,
  p_params     jsonb  default '{}'::jsonb,
  p_deep_link  text   default null,   -- explicit override; null = resolve by event+mode
  p_dedupe_key text   default null,
  p_id         text   default null,   -- optional record id for detail deep links
  p_tx_ref     text   default null    -- optional tx_ref for payment return deep link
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

  -- Dedup check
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

  -- Interpolate {{tokens}}
  v_title := v_tmpl.title_tmpl;
  v_body  := v_tmpl.body_tmpl;
  for v_key, v_val in
    select k, v from jsonb_each_text(coalesce(p_params, '{}'::jsonb))
  loop
    v_title := replace(v_title, '{{' || v_key || '}}', coalesce(v_val, ''));
    v_body  := replace(v_body,  '{{' || v_key || '}}', coalesce(v_val, ''));
  end loop;

  -- Resolve deep link:
  --   1. Explicit caller override wins.
  --   2. Template has 'mode:plan' / 'mode:credits' / 'mode:help' sentinels
  --      that are resolved per-mode at runtime.
  --   3. Template has an absolute path → use it.
  --   4. Fall through to resolve_deep_link(event_key, mode).
  if p_deep_link is not null then
    v_url := p_deep_link;
  elsif v_tmpl.deep_link = 'mode:plan' then
    v_url := case when v_mode = 'vendor' then '/vendor/plan/' else '/app/plan/' end;
  elsif v_tmpl.deep_link = 'mode:credits' then
    v_url := case when v_mode = 'vendor' then '/vendor/credits/' else '/app/credits/' end;
  elsif v_tmpl.deep_link = 'mode:help' then
    v_url := '/app/help/';
  elsif v_tmpl.deep_link is not null and v_tmpl.deep_link not like 'mode:%' then
    v_url := v_tmpl.deep_link;
  else
    v_url := public.resolve_deep_link(p_event_key, v_mode, p_id, p_tx_ref);
  end if;

  -- Insert notification row
  insert into public.notifications
    (user_id, event_type, title, body, url, data, mode, dedupe_key)
  values
    (p_user_id, p_event_key, v_title, v_body, v_url,
     coalesce(p_params, '{}'::jsonb),
     v_mode,
     p_dedupe_key)
  returning id into v_id;

  -- Fan out push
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
      null;
    end;
  end if;

  return v_id;
end;
$$;

revoke all on function public.notify(text, text, text, jsonb, text, text, text, text) from public, anon;
grant execute on function public.notify(text, text, text, jsonb, text, text, text, text) to service_role, authenticated;

-- Keep old 6-arg signature for backward compat (calls without p_id/p_tx_ref).
create or replace function public.notify(
  p_user_id    text,
  p_mode       text,
  p_event_key  text,
  p_params     jsonb  default '{}'::jsonb,
  p_deep_link  text   default null,
  p_dedupe_key text   default null
)
returns uuid
language sql
security definer
set search_path = public
as $$
  select public.notify(p_user_id, p_mode, p_event_key, p_params, p_deep_link, p_dedupe_key, null, null);
$$;

revoke all on function public.notify(text, text, text, jsonb, text, text) from public, anon;
grant execute on function public.notify(text, text, text, jsonb, text, text) to service_role, authenticated;
