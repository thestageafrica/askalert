-- Prompt 89: watchdogs, loop funnel, health snapshot, weekly summary.
-- Down: supabase/rollbacks/20260382000001_watchdogs_p89.down.sql

-- ---------------------------------------------------------------------------
-- 1. Widen admin notification types
-- ---------------------------------------------------------------------------
alter table public.admin_notifications drop constraint if exists admin_notifications_type_check;
alter table public.admin_notifications
  add constraint admin_notifications_type_check check (type in (
    'human_requested', 'new_thread', 'inbound_waiting', 'assigned_to_you',
    'sla_warning', 'sla_breach', 'handback', 'dead_letter_alert',
    'template_failed', 'token_or_quality_alert', 'system', 'morning_digest',
    'watchdog_alert', 'weekly_summary'
  ));

create or replace function public.notify_admins(
  p_type text,
  p_title text,
  p_body text,
  p_entity_type text default null,
  p_entity_id text default null,
  p_deep_link text default null,
  p_dedupe_key text default null,
  p_audience text default 'all',
  p_severity text default null,
  p_audience_role text default null,
  p_audience_admin_id uuid default null,
  p_expires_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_severity text;
  v_audience text := coalesce(nullif(trim(p_audience), ''), 'all');
  v_title text;
  v_body text;
  v_key text := nullif(trim(p_dedupe_key), '');
  v_role text := nullif(trim(p_audience_role), '');
  v_admin uuid := p_audience_admin_id;
begin
  if p_type not in (
    'human_requested', 'new_thread', 'inbound_waiting', 'assigned_to_you',
    'sla_warning', 'sla_breach', 'handback', 'dead_letter_alert',
    'template_failed', 'token_or_quality_alert', 'system', 'morning_digest',
    'watchdog_alert', 'weekly_summary'
  ) then
    raise exception 'invalid_notification_type';
  end if;

  if v_audience not in ('all', 'role', 'admin') then
    raise exception 'invalid_notification_audience';
  end if;

  if v_audience = 'all' then
    v_role := null;
    v_admin := null;
  elsif v_audience = 'role' then
    v_admin := null;
    if v_role is null then
      raise exception 'audience_role_required';
    end if;
  elsif v_audience = 'admin' then
    v_role := null;
    if v_admin is null then
      raise exception 'audience_admin_required';
    end if;
  end if;

  v_severity := coalesce(nullif(trim(p_severity), ''), case p_type
    when 'sla_breach' then 'critical'
    when 'dead_letter_alert' then 'critical'
    when 'token_or_quality_alert' then 'critical'
    when 'watchdog_alert' then 'warn'
    when 'template_failed' then 'warn'
    when 'sla_warning' then 'warn'
    when 'human_requested' then 'warn'
    else 'info'
  end);
  if v_severity not in ('info', 'warn', 'critical') then
    v_severity := 'info';
  end if;

  v_title := public.desk_mask_text(p_title);
  v_body := public.desk_mask_text(p_body);
  if v_title = '' then
    v_title := 'AskAlert desk';
  end if;
  if v_body = '' then
    v_body := 'Open the admin desk.';
  end if;

  if v_key is not null then
    select id into v_id from public.admin_notifications where dedupe_key = v_key;
    if v_id is not null then
      return v_id;
    end if;
  end if;

  insert into public.admin_notifications (
    type, severity, title, body, entity_type, entity_id, deep_link, dedupe_key,
    audience, audience_role, audience_admin_id, expires_at
  ) values (
    p_type, v_severity, v_title, v_body,
    nullif(trim(p_entity_type), ''), nullif(trim(p_entity_id), ''),
    nullif(trim(p_deep_link), ''), v_key,
    v_audience, v_role, v_admin, p_expires_at
  )
  on conflict (dedupe_key) do nothing
  returning id into v_id;

  if v_id is null and v_key is not null then
    select id into v_id from public.admin_notifications where dedupe_key = v_key;
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Watchdog settings + run log
-- ---------------------------------------------------------------------------
create table if not exists public.watchdog_settings (
  id text primary key default 'default',
  lifecycle_sla_hours integer not null default 6 check (lifecycle_sla_hours > 0),
  awaiting_buyer_sla_hours integer not null default 24 check (awaiting_buyer_sla_hours > 0),
  unpaid_booking_hours integer not null default 2 check (unpaid_booking_hours > 0),
  payment_unverified_hours integer not null default 1 check (payment_unverified_hours > 0),
  outbox_sending_minutes integer not null default 15 check (outbox_sending_minutes > 0),
  review_prompt_hours integer not null default 24 check (review_prompt_hours > 0),
  auto_remedies_enabled boolean not null default true,
  updated_at timestamptz not null default timezone('utc', now())
);

insert into public.watchdog_settings (id) values ('default')
on conflict (id) do nothing;

alter table public.watchdog_settings enable row level security;
drop policy if exists watchdog_settings_admin on public.watchdog_settings;
create policy watchdog_settings_admin on public.watchdog_settings
  for select to authenticated using (public.is_admin());
grant select on public.watchdog_settings to authenticated;
grant select, insert, update on public.watchdog_settings to service_role;

create table if not exists public.watchdog_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default timezone('utc', now()),
  finished_at timestamptz,
  summary jsonb not null default '{}'::jsonb
);

alter table public.watchdog_runs enable row level security;
drop policy if exists watchdog_runs_admin on public.watchdog_runs;
create policy watchdog_runs_admin on public.watchdog_runs
  for select to authenticated using (public.is_admin());
grant select on public.watchdog_runs to authenticated;
grant select, insert, update on public.watchdog_runs to service_role;

create or replace function public.watchdog_audit(
  p_action text,
  p_table text,
  p_record_id text,
  p_reason text,
  p_payload jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rid uuid;
begin
  begin
    v_rid := nullif(p_record_id, '')::uuid;
  exception when others then
    v_rid := null;
  end;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (
    'system',
    p_action,
    p_table,
    v_rid,
    coalesce(p_payload, '{}'::jsonb) || jsonb_build_object(
      'reason', p_reason,
      'source', 'watchdog',
      'record_ref', p_record_id
    )
  );
end;
$$;

revoke all on function public.watchdog_audit(text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.watchdog_audit(text, text, text, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Detectors
-- ---------------------------------------------------------------------------
create or replace function public.watchdog_run_detectors()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings public.watchdog_settings;
  v_run_id uuid;
  v_counts jsonb := '{}'::jsonb;
  v_n int;
  r record;
  v_notified int := 0;
  v_remedied int := 0;
begin
  select * into v_settings from public.watchdog_settings where id = 'default';
  insert into public.watchdog_runs (summary) values ('{}'::jsonb) returning id into v_run_id;

  -- A. Lifecycle SLA: MATCHING / OUTREACH / COLLECTING
  v_n := 0;
  for r in
    select req.id, req.lifecycle::text as lifecycle, req.updated_at
      from public.requests req
     where req.lifecycle in ('MATCHING', 'OUTREACH', 'COLLECTING')
       and req.updated_at < timezone('utc', now()) - make_interval(hours => v_settings.lifecycle_sla_hours)
  loop
    perform public.notify_admins(
      'watchdog_alert',
      'Request stuck in ' || r.lifecycle,
      'Request waiting beyond SLA. Open ops to nudge or widen.',
      'request', r.id::text, '/requests/detail/?id=' || r.id::text,
      'watchdog:lifecycle:' || r.lifecycle || ':' || r.id::text,
      'all', 'warn'
    );
    v_n := v_n + 1;
    v_notified := v_notified + 1;
    if v_settings.auto_remedies_enabled and r.lifecycle in ('MATCHING', 'OUTREACH') then
      begin
        perform public.request_run_second_wave(r.id);
        perform public.watchdog_audit(
          'watchdog_second_wave', 'requests', r.id::text,
          'auto_remedy_lifecycle_sla', jsonb_build_object('lifecycle', r.lifecycle)
        );
        v_remedied := v_remedied + 1;
      exception when others then
        null;
      end;
    end if;
  end loop;
  v_counts := v_counts || jsonb_build_object('lifecycle_stuck', v_n);

  -- B. AWAITING_BUYER beyond SLA
  v_n := 0;
  for r in
    select req.id
      from public.requests req
     where req.lifecycle in ('AWAITING_BUYER', 'SHORTLISTED')
       and coalesce((req.buyer_feedback->>'parked')::boolean, false) is not true
       and req.updated_at < timezone('utc', now()) - make_interval(hours => v_settings.awaiting_buyer_sla_hours)
  loop
    perform public.notify_admins(
      'watchdog_alert',
      'Buyer silent on shortlist',
      'Shortlist waiting beyond SLA. Reminders or park may apply.',
      'request', r.id::text, '/requests/detail/?id=' || r.id::text,
      'watchdog:awaiting_buyer:' || r.id::text,
      'all', 'warn'
    );
    v_n := v_n + 1;
    v_notified := v_notified + 1;
  end loop;
  v_counts := v_counts || jsonb_build_object('awaiting_buyer', v_n);

  -- C. Leads never delivered
  v_n := 0;
  for r in
    select vl.id, vl.request_id, vl.lead_ref
      from public.vendor_leads vl
     where vl.status = 'pending_send'
       and vl.created_at < timezone('utc', now()) - interval '1 hour'
       and not exists (
         select 1 from public.lead_delivery_attempts a
          where a.lead_id = vl.id and a.status in ('sent', 'attempted')
       )
     limit 50
  loop
    perform public.notify_admins(
      'watchdog_alert',
      'Lead not delivered',
      'A vendor lead has no successful delivery attempt.',
      'vendor_lead', r.id::text, '/requests/detail/?id=' || r.request_id::text,
      'watchdog:lead_undelivered:' || r.id::text,
      'all', 'warn'
    );
    v_n := v_n + 1;
    v_notified := v_notified + 1;
  end loop;
  v_counts := v_counts || jsonb_build_object('leads_undelivered', v_n);

  -- D. Quotes not shown (quotes exist, no shortlist_ready / buyer fanout)
  v_n := 0;
  for r in
    select req.id
      from public.requests req
     where req.lifecycle in ('COLLECTING', 'OUTREACH', 'SHORTLISTED', 'AWAITING_BUYER')
       and exists (
         select 1 from public.quotes q
          where q.request_id = req.id and q.status in ('sent', 'viewed', 'countered')
       )
       and not exists (
         select 1 from public.request_events e
          where e.request_id = req.id and e.kind = 'shortlist_ready'
       )
       and req.updated_at < timezone('utc', now()) - interval '2 hours'
     limit 50
  loop
    perform public.notify_admins(
      'watchdog_alert',
      'Quotes not shown',
      'Quotes exist but the buyer was not notified.',
      'request', r.id::text, '/requests/detail/?id=' || r.id::text,
      'watchdog:quotes_not_shown:' || r.id::text,
      'all', 'warn'
    );
    v_n := v_n + 1;
    v_notified := v_notified + 1;
    if v_settings.auto_remedies_enabled then
      begin
        perform public.service_mark_shortlist_ready(r.id);
        perform public.watchdog_audit(
          'watchdog_mark_shortlist', 'requests', r.id::text, 'auto_remedy_quotes_not_shown'
        );
        v_remedied := v_remedied + 1;
      exception when others then
        null;
      end;
    end if;
  end loop;
  v_counts := v_counts || jsonb_build_object('quotes_not_shown', v_n);

  -- E. Bookings awaiting payment
  v_n := 0;
  for r in
    select b.id
      from public.bookings b
     where b.status = 'awaiting_payment'
       and b.created_at < timezone('utc', now()) - make_interval(hours => v_settings.unpaid_booking_hours)
     limit 50
  loop
    perform public.notify_admins(
      'watchdog_alert',
      'Booking unpaid',
      'A booking is still awaiting payment past the SLA.',
      'booking', r.id::text, '/payments/',
      'watchdog:unpaid_booking:' || r.id::text,
      'all', 'warn'
    );
    v_n := v_n + 1;
    v_notified := v_notified + 1;
  end loop;
  v_counts := v_counts || jsonb_build_object('unpaid_bookings', v_n);

  -- F. Payments pending without verification
  v_n := 0;
  for r in
    select p.id
      from public.payments p
     where p.status = 'pending'
       and p.created_at < timezone('utc', now()) - make_interval(hours => v_settings.payment_unverified_hours)
     limit 50
  loop
    perform public.notify_admins(
      'watchdog_alert',
      'Payment unverified',
      'A payment is pending without server verification.',
      'payment', r.id::text, '/payments/',
      'watchdog:payment_unverified:' || r.id::text,
      'all', 'critical'
    );
    v_n := v_n + 1;
    v_notified := v_notified + 1;
  end loop;
  v_counts := v_counts || jsonb_build_object('payments_unverified', v_n);

  -- G. Completed jobs with no review
  v_n := 0;
  for r in
    select b.id
      from public.bookings b
     where b.status = 'completed'
       and b.completed_at is not null
       and b.completed_at < timezone('utc', now()) - make_interval(hours => v_settings.review_prompt_hours)
       and not exists (select 1 from public.reviews rv where rv.booking_id = b.id)
       and not exists (
         select 1 from public.buyer_update_deliveries d
          where d.request_id = (
            select m.request_id from public.missions m where m.id = b.mission_id
          )
            and d.milestone = 'review_request'
       )
     limit 50
  loop
    perform public.notify_admins(
      'watchdog_alert',
      'Review prompt missing',
      'A completed job has no review yet.',
      'booking', r.id::text, '/requests/',
      'watchdog:no_review:' || r.id::text,
      'all', 'info'
    );
    v_n := v_n + 1;
    v_notified := v_notified + 1;
  end loop;
  v_counts := v_counts || jsonb_build_object('missing_reviews', v_n);

  -- H. Inspection no-shows
  v_n := 0;
  for r in
    select ib.id, ib.request_id
      from public.inspection_bookings ib
     where ib.state in ('VENDOR_NO_SHOW', 'BUYER_NO_SHOW')
       and ib.updated_at > timezone('utc', now()) - interval '7 days'
     limit 50
  loop
    perform public.notify_admins(
      'watchdog_alert',
      'Inspection no-show',
      'An inspection ended in a no-show state.',
      'inspection', r.id::text,
      case when r.request_id is null then '/inspections/'
           else '/requests/detail/?id=' || r.request_id::text end,
      'watchdog:inspection_noshow:' || r.id::text,
      'all', 'warn'
    );
    v_n := v_n + 1;
    v_notified := v_notified + 1;
  end loop;
  v_counts := v_counts || jsonb_build_object('inspection_noshows', v_n);

  -- I. Dead-letter jobs
  select count(*)::int into v_n
    from public.job_dead_letters
   where created_at > timezone('utc', now()) - interval '24 hours';
  if v_n > 0 then
    perform public.notify_admins(
      'dead_letter_alert',
      'Dead-letter jobs',
      left(v_n::text || ' dead-letter jobs in the last 24 hours.', 180),
      'queue', null, '/health/',
      'watchdog:dead_letters:' || timezone('utc', now())::date::text,
      'all', 'critical'
    );
    v_notified := v_notified + 1;
  end if;
  v_counts := v_counts || jsonb_build_object('dead_letters_24h', v_n);

  -- J. Outbox stuck in sending
  v_n := 0;
  for r in
    select o.id
      from public.whatsapp_outbox o
     where o.status = 'sending'
       and o.updated_at < timezone('utc', now())
         - make_interval(mins => v_settings.outbox_sending_minutes)
     limit 50
  loop
    perform public.notify_admins(
      'watchdog_alert',
      'Outbox stuck sending',
      'A WhatsApp outbox row is stuck in sending.',
      'whatsapp_outbox', r.id::text, '/whatsapp/',
      'watchdog:outbox_sending:' || r.id::text,
      'all', 'warn'
    );
    v_n := v_n + 1;
    v_notified := v_notified + 1;
    if v_settings.auto_remedies_enabled then
      begin
        update public.whatsapp_outbox
           set status = 'queued', updated_at = timezone('utc', now())
         where id = r.id and status = 'sending';
        perform public.watchdog_audit(
          'watchdog_requeue_outbox', 'whatsapp_outbox', r.id::text, 'auto_remedy_stuck_sending'
        );
        v_remedied := v_remedied + 1;
      exception when others then
        null;
      end;
    end if;
  end loop;
  v_counts := v_counts || jsonb_build_object('outbox_stuck', v_n);

  -- K. Conversations awaiting human (thin count)
  select count(*)::int into v_n
    from public.threads t
   where coalesce(t.human_controlled, false) is true
     and t.updated_at < timezone('utc', now()) - interval '30 minutes';
  if v_n > 0 then
    perform public.notify_admins(
      'sla_warning',
      'Human desk backlog',
      left(v_n::text || ' threads await a human beyond 30 minutes.', 180),
      'conversation', null, '/whatsapp/',
      'watchdog:human_backlog:' || timezone('utc', now())::date::text,
      'all', 'warn'
    );
    v_notified := v_notified + 1;
  end if;
  v_counts := v_counts || jsonb_build_object('human_backlog', v_n);

  update public.watchdog_runs
     set finished_at = timezone('utc', now()),
         summary = v_counts || jsonb_build_object(
           'notified', v_notified,
           'remedied', v_remedied,
           'run_id', v_run_id
         )
   where id = v_run_id;

  perform public.watchdog_audit(
    'watchdog_run', 'watchdog_runs', v_run_id::text, 'detectors_completed', v_counts
  );

  return jsonb_build_object(
    'ok', true,
    'run_id', v_run_id,
    'counts', v_counts,
    'notified', v_notified,
    'remedied', v_remedied
  );
end;
$$;

revoke all on function public.watchdog_run_detectors() from public, anon, authenticated;
grant execute on function public.watchdog_run_detectors() to service_role;

create or replace function public.admin_run_watchdogs()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return public.watchdog_run_detectors();
end;
$$;

revoke all on function public.admin_run_watchdogs() from public, anon;
grant execute on function public.admin_run_watchdogs() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Weekly summary
-- ---------------------------------------------------------------------------
create or replace function public.watchdog_weekly_summary()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_week text := to_char(timezone('Africa/Lagos', now()), 'IYYY-"W"IW');
  v_requests int;
  v_paid int;
  v_stuck int;
  v_dead int;
  v_body text;
begin
  select count(*)::int into v_requests
    from public.requests
   where created_at > timezone('utc', now()) - interval '7 days';
  select count(*)::int into v_paid
    from public.payments
   where status = 'paid' and paid_at > timezone('utc', now()) - interval '7 days';
  select count(*)::int into v_stuck
    from public.admin_notifications
   where type = 'watchdog_alert'
     and created_at > timezone('utc', now()) - interval '7 days';
  select count(*)::int into v_dead
    from public.job_dead_letters
   where created_at > timezone('utc', now()) - interval '7 days';

  v_body := left(
    'Week ' || v_week || ': ' || v_requests::text || ' asks, ' ||
    v_paid::text || ' paid, ' || v_stuck::text || ' watchdog alerts, ' ||
    v_dead::text || ' dead letters.',
    180
  );

  perform public.notify_admins(
    'weekly_summary',
    'Weekly loop summary',
    v_body,
    'ops', null, '/funnel/',
    'weekly_summary:' || v_week,
    'all', 'info'
  );

  return jsonb_build_object(
    'ok', true,
    'week', v_week,
    'requests', v_requests,
    'paid', v_paid,
    'watchdog_alerts', v_stuck,
    'dead_letters', v_dead
  );
end;
$$;

revoke all on function public.watchdog_weekly_summary() from public, anon, authenticated;
grant execute on function public.watchdog_weekly_summary() to service_role;

-- ---------------------------------------------------------------------------
-- 5. Funnel + health RPCs
-- ---------------------------------------------------------------------------
create or replace function public.admin_loop_funnel(
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_from timestamptz := coalesce(p_from, timezone('utc', now()) - interval '30 days');
  v_to timestamptz := coalesce(p_to, timezone('utc', now()));
  v_requests int;
  v_matched int;
  v_quoted int;
  v_accepted int;
  v_paid int;
  v_completed int;
  v_reviewed int;
  v_by_channel jsonb;
  v_unmet jsonb;
  v_cost jsonb;
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select count(*)::int into v_requests
    from public.requests r
   where r.created_at between v_from and v_to;

  select count(distinct r.id)::int into v_matched
    from public.requests r
    join public.vendor_leads vl on vl.request_id = r.id
   where r.created_at between v_from and v_to;

  select count(distinct q.request_id)::int into v_quoted
    from public.quotes q
    join public.requests r on r.id = q.request_id
   where r.created_at between v_from and v_to
     and q.status in ('sent', 'viewed', 'countered', 'accepted');

  select count(*)::int into v_accepted
    from public.bookings b
   where b.created_at between v_from and v_to;

  select count(*)::int into v_paid
    from public.payments p
   where p.status = 'paid' and coalesce(p.paid_at, p.created_at) between v_from and v_to;

  select count(*)::int into v_completed
    from public.bookings b
   where b.status = 'completed'
     and coalesce(b.completed_at, b.updated_at) between v_from and v_to;

  select count(*)::int into v_reviewed
    from public.reviews rv
   where rv.created_at between v_from and v_to;

  select coalesce(jsonb_object_agg(src, n), '{}'::jsonb)
    into v_by_channel
    from (
      select coalesce(r.request_source, 'app') as src, count(*)::int as n
        from public.requests r
       where r.created_at between v_from and v_to
       group by 1
    ) s;

  select coalesce(jsonb_agg(jsonb_build_object(
    'category', u.category_slug,
    'area', u.area_slug,
    'count', u.n
  ) order by u.n desc), '[]'::jsonb)
    into v_unmet
    from (
      select category_slug, area_slug, count(*)::int as n
        from public.unmet_demand
       where created_at between v_from and v_to
       group by 1, 2
       order by 3 desc
       limit 20
    ) u;

  select jsonb_build_object(
    'usage_events', (select count(*) from public.usage_events
                      where created_at between v_from and v_to),
    'whatsapp_events', (
      select count(*) from public.whatsapp_usage_events
       where created_at between v_from and v_to
    ),
    'paid_bookings', v_paid,
    'cost_per_paid_hint', case when v_paid > 0 then
      round(((select count(*) from public.usage_events where created_at between v_from and v_to)::numeric
        / v_paid::numeric), 2)
      else null end
  ) into v_cost;

  return jsonb_build_object(
    'from', v_from,
    'to', v_to,
    'requests', v_requests,
    'matched', v_matched,
    'quoted', v_quoted,
    'accepted', v_accepted,
    'paid', v_paid,
    'completed', v_completed,
    'reviewed', v_reviewed,
    'match_rate', case when v_requests > 0 then round(v_matched::numeric / v_requests, 3) else null end,
    'quote_rate', case when v_matched > 0 then round(v_quoted::numeric / v_matched, 3) else null end,
    'by_channel', v_by_channel,
    'unmet_heat', v_unmet,
    'cost', v_cost
  );
end;
$$;

revoke all on function public.admin_loop_funnel(timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_loop_funnel(timestamptz, timestamptz) to authenticated;

create or replace function public.admin_loop_health()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dead int;
  v_outbox_fail int := 0;
  v_outbox_sending int := 0;
  v_webhook_age_sec int;
  v_watchdog jsonb;
  v_payments_pending int;
  v_unpaid int;
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select count(*)::int into v_dead from public.job_dead_letters
   where created_at > timezone('utc', now()) - interval '24 hours';

  select count(*)::int into v_outbox_fail
    from public.whatsapp_outbox
   where status = 'failed'
     and updated_at > timezone('utc', now()) - interval '24 hours';
  select count(*)::int into v_outbox_sending
    from public.whatsapp_outbox
   where status = 'sending';

  select greatest(0, extract(epoch from (timezone('utc', now()) - max(received_at)))::int)
    into v_webhook_age_sec
    from public.webhook_events;

  select count(*)::int into v_payments_pending
    from public.payments where status = 'pending';
  select count(*)::int into v_unpaid
    from public.bookings where status = 'awaiting_payment';

  select summary into v_watchdog
    from public.watchdog_runs
   order by started_at desc
   limit 1;

  return jsonb_build_object(
    'ok', true,
    'checked_at', timezone('utc', now()),
    'dead_letters_24h', v_dead,
    'outbox_failed_24h', v_outbox_fail,
    'outbox_sending', v_outbox_sending,
    'webhook_age_seconds', v_webhook_age_sec,
    'payments_pending', v_payments_pending,
    'bookings_unpaid', v_unpaid,
    'last_watchdog', v_watchdog,
    'providers', jsonb_build_object(
      'flutterwave', 'configured_via_env',
      'whatsapp_graph', 'configured_via_env',
      'byt_id', 'sandbox_or_env',
      'speech_to_text', 'configured_via_env'
    ),
    'runbooks', jsonb_build_array(
      jsonb_build_object('title', 'WhatsApp desk', 'href', '/whatsapp/'),
      jsonb_build_object('title', 'Payments', 'href', '/payments/'),
      jsonb_build_object('title', 'Requests', 'href', '/requests/')
    )
  );
end;
$$;

revoke all on function public.admin_loop_health() from public, anon;
grant execute on function public.admin_loop_health() to authenticated;
