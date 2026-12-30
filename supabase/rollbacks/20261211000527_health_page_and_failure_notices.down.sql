-- Rollback for 20261211000527_health_page_and_failure_notices.sql. Puts the earlier functions back. Notices keep their new words.
do $$ begin
  perform cron.schedule('askalert-health-tick', '*/5 * * * *', $job$select public.health_tick();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end $$;

CREATE OR REPLACE FUNCTION public.health_rows()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s public.health_settings;
  v_now timestamptz := timezone('utc', now());
  v_day timestamptz := timezone('utc', now()) - interval '24 hours';
  v_stuck timestamptz;
  v_rows jsonb := '[]'::jsonb;
  v_queue text;
  v_pending jsonb := '[]'::jsonb;
  v_dead jsonb;
  v_beat timestamptz;
  n_stuck bigint := 0;
  n_dead bigint;
  n_a bigint;
  n_b bigint;
  n_c bigint;
  n_refunds bigint;
  v_good timestamptz;
  v_cron jsonb := '[]'::jsonb;
  v_mode text;
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role'
     and not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into s from public.health_settings where id = 'default';
  v_stuck := v_now - make_interval(mins => s.stuck_job_minutes);

  -- Background jobs.
  v_queue := case when to_regclass('pgmq.q_askalert_jobs') is not null then 'select message, enqueued_at from pgmq.q_askalert_jobs'
                  when to_regclass('pgmq.q') is not null then $q$select message, enqueued_at from pgmq.q where queue_name = 'askalert_jobs'$q$ end;
  if v_queue is not null then
    execute format($q$select coalesce(jsonb_agg(jsonb_build_object('name', t, 'waiting', n, 'stuck', k) order by t), '[]'::jsonb), coalesce(sum(k), 0)
        from (select coalesce(message->>'type', 'unknown') as t, count(*) as n, count(*) filter (where enqueued_at < %L) as k
                from (%s) j group by 1) g$q$, v_stuck, v_queue) into v_pending, n_stuck;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', t, 'failed', n) order by t), '[]'::jsonb), coalesce(sum(n), 0) into v_dead, n_dead
    from (select coalesce(payload->>'type', 'unknown') as t, count(*) as n from public.job_dead_letters
           where created_at > v_day group by 1) d;
  select last_ok_at into v_beat from public.ops_heartbeats where name = 'process-jobs';
  v_rows := v_rows || public.health_row('jobs', 'Background jobs',
    n_stuck::integer + (v_beat is not null and v_beat < v_stuck)::integer,
    n_dead::integer + (v_beat is null)::integer, v_beat,
    case when v_beat is null then 'The job worker has not reported yet. ' when v_beat < v_stuck then 'The job worker has stopped. ' else '' end
      || n_stuck || ' stuck, ' || n_dead || ' gave up in 24 hours', v_pending || v_dead);

  -- Scheduled jobs.
  n_a := 0; n_b := 0; v_good := null;
  if to_regclass('cron.job') is not null and to_regclass('cron.job_run_details') is not null then
    execute $q$
      with j as (
        select j.jobname,
               case when j.schedule ~ '^\* \* \* \* \*$' then 1
                    when j.schedule ~ '^\*/\d+ ' then substring(j.schedule from '^\*/(\d+)')::integer
                    when j.schedule ~ '^\d+ \* ' then 60 else 1440 end as every_min,
               (select max(d.end_time) from cron.job_run_details d where d.jobid = j.jobid and d.status = 'succeeded') as ok_at,
               (select d.status from cron.job_run_details d where d.jobid = j.jobid and d.status in ('succeeded', 'failed')
                 order by d.start_time desc limit 1) as last_status
          from cron.job j where j.jobname is not null)
      select coalesce(jsonb_agg(jsonb_build_object('name', jobname, 'last_good_at', ok_at,
                 'bad', coalesce(last_status = 'failed', false) or coalesce(ok_at < $1 - make_interval(mins => every_min * 3 + 5), false)) order by jobname), '[]'::jsonb),
             count(*) filter (where last_status = 'failed' or ok_at < $1 - make_interval(mins => every_min * 3 + 5)),
             count(*) filter (where ok_at is null and coalesce(last_status, '') <> 'failed'),
             min(ok_at)
        from j$q$ into v_cron, n_a, n_b, v_good using v_now;
    v_rows := v_rows || public.health_row('schedules', 'Scheduled jobs', n_a::integer, n_b::integer, v_good,
      n_a || ' failing or late, ' || n_b || ' not run yet', v_cron);
  else
    v_rows := v_rows || public.health_row('schedules', 'Scheduled jobs', 0, 1, null, 'The scheduler keeps no run history here');
  end if;

  -- Push, email, WhatsApp.
  select count(*) filter (where status = 'failed'), count(*) filter (where status in ('sent', 'failed')),
         max(updated_at) filter (where status = 'sent')
    into n_a, n_b, v_good
    from (select status, updated_at from public.push_event_deliveries where updated_at > v_day
          union all select status, updated_at from public.buyer_update_deliveries where channel = 'push' and updated_at > v_day) x;
  select count(*) into n_c from public.push_event_deliveries where status = 'queued' and coalesce(not_before, created_at) < v_stuck;
  v_rows := v_rows || public.health_sends('push', 'Push messages', n_a, n_b, n_c, v_good);

  select count(*) filter (where status = 'failed'), count(*) filter (where status in ('sent', 'failed')), max(at) filter (where status = 'sent')
    into n_a, n_b, v_good
    from (select status, coalesce(finished_at, created_at) as at from public.vendor_status_emails where coalesce(finished_at, created_at) > v_day
          union all select status, updated_at from public.buyer_update_deliveries where channel = 'email' and updated_at > v_day) x;
  select count(*) into n_c from public.vendor_status_emails where status = 'pending' and coalesce(not_before, created_at) < v_stuck;
  v_rows := v_rows || public.health_sends('email', 'Email', n_a, n_b, n_c, v_good);

  select count(*) filter (where status = 'failed'), count(*) filter (where status in ('sent', 'failed')), max(updated_at) filter (where status = 'sent')
    into n_a, n_b, v_good from public.whatsapp_outbox where updated_at > v_day and error_code is distinct from 'no_template';
  select count(*) into n_c from public.whatsapp_outbox where status in ('queued', 'sending') and coalesce(not_before, created_at) < v_stuck;
  v_rows := v_rows || public.health_sends('whatsapp', 'WhatsApp', n_a, n_b, n_c, v_good,
    (select coalesce(jsonb_agg(jsonb_build_object('name', 'templates ' || status, 'count', n) order by status), '[]'::jsonb)
       from (select status, count(*) as n from public.whatsapp_templates group by status) t));

  select count(*) filter (where t.do_not_use is null), count(*) filter (where t.do_not_use is not null),
         coalesce(jsonb_agg(jsonb_build_object('name', t.name || ': ' || lower(l.category) || ' in Meta', 'count', 1) order by t.name), '[]'::jsonb)
    into n_a, n_b, v_dead
    from public.whatsapp_templates t cross join lateral public.wa_live_template(t.name, t.language_code) l
   where l.name is not null and l.category is distinct from t.category;
  v_rows := v_rows || public.health_row('whatsapp_templates', 'WhatsApp templates', n_a::integer, 0,
    (select max(synced_at) from public.whatsapp_live_templates),
    n_a || ' in use stopped because Meta changed the category, ' || n_b || ' already retired for that', v_dead);

  -- Payments.
  select max(received_at) into v_good from public.webhook_events where source = 'flutterwave';
  select count(*) into n_a from public.payments p
   where p.provider = 'flutterwave' and p.paid_at > coalesce(v_good, '-infinity') and p.paid_at > v_day
     and p.paid_at < v_now - make_interval(mins => s.webhook_grace_minutes);
  select count(*) into n_b from public.payments p
   where p.status not in ('paid', 'refunded', 'partially_refunded', 'fee_shortfall')
     and (exists (select 1 from public.ops_payment_mismatches m where m.payment_id = p.id)
          or exists (select 1 from public.webhook_events w
                      where w.source = 'flutterwave' and w.received_at < v_now - interval '10 minutes'
                        and w.received_at > v_now - interval '14 days'
                        and w.payload->>'event' = 'charge.completed' and lower(w.payload->'data'->>'status') = 'successful'
                        and (w.payload->'data'->>'tx_ref' = p.tx_ref
                             or exists (select 1 from public.payment_attempts a where a.payment_id = p.id and a.tx_ref = w.payload->'data'->>'tx_ref'))));
  select count(*) into n_c from public.payments p
   where p.status in ('pending', 'pending_payment', 'processing')
     and p.created_at < v_now - make_interval(mins => s.pending_payment_minutes)
     and exists (select 1 from public.payment_attempts a where a.payment_id = p.id);
  select count(*) into n_refunds from public.refunds where status = 'processing' and updated_at < v_day;
  v_rows := v_rows || public.health_row('webhooks', 'Payment provider messages', n_a::integer, 0, v_good,
    case when n_a > 0 then n_a || ' payments were taken and the provider has sent nothing since' else 'Arriving' end);
  v_rows := v_rows || public.health_row('payments', 'Payments', (n_b + n_refunds)::integer, n_c::integer,
    (select max(paid_at) from public.payments),
    n_b || ' paid at the provider but not here, ' || n_c || ' waiting longer than ' || s.pending_payment_minutes || ' minutes'
      || case when n_refunds > 0 then ', ' || n_refunds || ' refunds stuck for over a day' else '' end);

  -- Payouts.
  select count(*) into n_a from public.payouts o
   where o.status = 'processing' and o.carried_by is null and not public.payout_is_split(o.id)
     and o.released_at < v_now - make_interval(days => s.payout_unpaid_days);
  select count(*) into n_b from public.payouts o
   where o.status = 'pending' and o.eligible_at < v_now - make_interval(days => s.payout_settlement_days)
     and public.payout_awaits_settlement(o.payment_id);
  v_rows := v_rows || public.health_row('payouts', 'Payouts', (n_a + n_b)::integer, 0,
    (select max(paid_at) from public.payouts where status = 'paid'),
    n_a || ' released and not paid for over ' || s.payout_unpaid_days || ' days, ' || n_b || ' waiting for settlement over '
      || s.payout_settlement_days || ' days');

  -- Moderator.
  v_mode := coalesce(public.moderator_configured_mode(), 'off');
  select count(*) filter (where category = 'error'), max(created_at) filter (where category <> 'error')
    into n_a, v_good from public.moderation_verdicts where created_at > v_day;
  v_rows := v_rows || public.health_row('moderator', 'Message checker',
    case when n_a >= s.failure_red_count then n_a::integer else 0 end,
    case when n_a < s.failure_red_count then n_a::integer else 0 end, v_good,
    'Mode ' || case v_mode when 'off' then 'Off' when 'shadow' then 'Test' else 'On' end || '; ' || n_a || ' errors in 24 hours');

  -- Sign-in and sign-up email.
  select coalesce(sum(failed), 0), coalesce(sum(sent + failed), 0), max(hour) filter (where sent > 0)
    into n_a, n_b, v_good from public.ops_auth_email_hours where hour > v_day - interval '1 hour';
  v_rows := v_rows || public.health_sends('auth_email', 'Sign-in email', n_a, n_b, 0, v_good);

  return v_rows;
end;
$function$;

CREATE OR REPLACE FUNCTION public.health_tick()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s public.health_settings;
  v_now timestamptz := timezone('utc', now());
  r jsonb;
  st public.health_states;
  v_alerts integer := 0;
  v_key text;
  v_title text;
  v_body text;
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role' then
    raise exception 'service_role_only' using errcode = '42501';
  end if;
  select * into s from public.health_settings where id = 'default';
  -- Five tries used and still "queued": no claim will pick these up again.
  update public.booking_wa_queue set status = 'failed' where status in ('queued', 'processing') and attempts >= 5
     and (lease_expires_at is null or lease_expires_at < v_now);
  update public.vendor_wa_alerts set status = 'failed' where status in ('queued', 'processing') and attempts >= 5
     and (lease_expires_at is null or lease_expires_at < v_now);

  for r in select * from jsonb_array_elements(public.health_rows()) loop
    insert into public.health_states as h (area, state, red_since, last_good_at)
    values (r->>'area', r->>'state', case when r->>'state' = 'red' then v_now end,
            coalesce((r->>'last_good_at')::timestamptz, case when r->>'state' = 'green' then v_now end))
    on conflict (area) do update set
      state = excluded.state,
      red_since = case when excluded.state = 'red' then coalesce(h.red_since, v_now) end,
      alerted_at = case when excluded.state = 'red' then h.alerted_at end,
      last_good_at = coalesce(excluded.last_good_at, h.last_good_at)
    returning * into st;
    continue when st.state <> 'red' or st.alerted_at is not null or st.red_since > v_now - make_interval(mins => s.red_alert_minutes);
    v_key := 'health:' || st.area || ':' || floor(extract(epoch from st.red_since))::bigint;
    v_title := 'AskAlert health: ' || (r->>'label') || ' is red';
    v_body := (r->>'summary') || '. Open the Health page.';
    perform public.notify_admins(p_type => 'system', p_title => v_title, p_body => v_body, p_entity_type => 'health',
      p_entity_id => st.area, p_deep_link => '/health/', p_dedupe_key => v_key, p_audience => 'all', p_severity => 'critical');
    insert into public.desk_escalation_emails (dedupe_key, to_email, subject, body)
    select v_key || ':' || u.id, u.email, v_title, v_body
      from public.user_roles ur join auth.users u on u.id = ur.user_id
     where ur.role = 'admin_super' and ur.status = 'active' and u.email is not null
    on conflict (dedupe_key) do nothing;
    update public.health_states set alerted_at = v_now where area = st.area;
    v_alerts := v_alerts + 1;
  end loop;
  return jsonb_build_object('alerts', v_alerts);
end;
$function$;

CREATE OR REPLACE FUNCTION public.ops_alert(p_queue text, p_code text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_queue text := left(regexp_replace(coalesce(p_queue, ''), '[^a-z0-9_]', '', 'gi'), 60);
  v_code text := left(regexp_replace(coalesce(p_code, ''), '[^a-z0-9_]', '', 'gi'), 80);
begin
  insert into public.admin_notifications (type, severity, title, body, entity_type, entity_id, deep_link, dedupe_key, audience)
  values ('system', 'critical', 'Something failed quietly', 'Part ' || v_queue || ' reported ' || v_code || '.', 'queue', v_queue,
          '/health/', 'job-alert:' || v_queue || ':' || v_code || ':' || to_char(timezone('utc', now()), 'YYYYMMDDHH24'), 'all')
  on conflict (dedupe_key) do nothing;
exception when others then
  raise warning 'ops_alert failed %', sqlstate;
end;
$function$;

CREATE OR REPLACE FUNCTION public.ops_raise_job_alert(p_queue text, p_code text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_queue text := left(regexp_replace(coalesce(p_queue, ''), '[^a-z0-9_]', '', 'gi'), 60);
  v_code text := left(regexp_replace(coalesce(p_code, ''), '[^a-z0-9_]', '', 'gi'), 80);
  v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  if v_queue = '' or v_code = '' then
    return false;
  end if;
  -- One alert per queue and code per hour: the first failure is shown at once, a repeat does not flood.
  insert into public.admin_notifications (type, severity, title, body, entity_type, entity_id, deep_link, dedupe_key, audience)
  values (
    'system', 'critical', 'Background job problem',
    'Queue ' || v_queue || ' reported ' || v_code || '.',
    'queue', v_queue, '/admin/',
    'job-alert:' || v_queue || ':' || v_code || ':' || to_char(timezone('utc', now()), 'YYYYMMDDHH24'),
    'all'
  )
  on conflict (dedupe_key) do nothing
  returning id into v_id;
  return v_id is not null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_whatsapp_undelivered(p_days integer DEFAULT 7)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'waiting', (select count(*) from public.whatsapp_outbox where status = 'queued' and payload ? 'quietHeld'),
    'reasons', (select coalesce(jsonb_agg(jsonb_build_object('reason', reason, 'count', n) order by n desc, reason), '[]'::jsonb) from (
      select reason, count(*) as n from (
        select case
          when status = 'shadow' then 'shadow_mode'
          when error_code in ('no_template', 'skipped_no_template') then 'no_template'
          when error_code in ('window_closed_service_only', '131047') then 'window_closed'
          when error_code in ('not_allowlisted', 'opted_out', 'quiet_hours_too_old', 'chat_blocked') then error_code
          when error_code in ('blocked', 'unreachable', 'number_removed', '131026') then 'number_unavailable'
          when error_code ~* 'allowance|entitlement|plan|credit|budget|limit' then 'allowance_used'
          when status = 'failed' then 'send_failed'
          else 'other' end as reason
          from public.whatsapp_outbox
         where status in ('failed', 'skipped', 'shadow')
           and updated_at > timezone('utc', now()) - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 30))) x
       group by reason) y));
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_list_notifications(p_limit integer DEFAULT 20, p_offset integer DEFAULT 0, p_unread_only boolean DEFAULT false, p_severity text DEFAULT NULL::text, p_type text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_items jsonb;
  v_unread integer;
  v_attention integer;
begin
  if not (public.is_admin() or public.has_admin_role(array['admin_finance'])) then
    raise exception 'not_admin';
  end if;

  select count(*)::int into v_unread
  from public.admin_notifications n
  left join public.admin_notification_reads r
    on r.notification_id = n.id
   and r.admin_id = auth.uid()
  where public.admin_can_see_notification(n.audience, n.audience_role, n.audience_admin_id)
    and (n.expires_at is null or n.expires_at > timezone('utc', now()))
    and r.read_at is null;

  v_attention := case when public.is_admin() then public.admin_desk_attention_count() else 0 end;

  select coalesce(jsonb_agg(row_to_json(x)::jsonb), '[]'::jsonb)
  into v_items
  from (
    select
      n.id,
      n.type,
      n.severity,
      n.title,
      n.body,
      n.entity_type as "entityType",
      n.entity_id as "entityId",
      n.deep_link as "deepLink",
      n.created_at as "createdAt",
      r.read_at as "readAt"
    from public.admin_notifications n
    left join public.admin_notification_reads r
      on r.notification_id = n.id
     and r.admin_id = auth.uid()
    where public.admin_can_see_notification(n.audience, n.audience_role, n.audience_admin_id)
      and (n.expires_at is null or n.expires_at > timezone('utc', now()))
      and (not coalesce(p_unread_only, false) or r.read_at is null)
      and (nullif(trim(coalesce(p_severity, '')), '') is null or n.severity = p_severity)
      and (nullif(trim(coalesce(p_type, '')), '') is null or n.type = p_type)
    order by n.created_at desc
    limit v_limit
    offset v_offset
  ) x;

  return jsonb_build_object(
    'ok', true,
    'unread', coalesce(v_unread, 0),
    'attention', coalesce(v_attention, 0),
    'groups', public.admin_notice_groups(),
    'items', v_items
  );
end;
$function$;

drop function if exists public.health_part(text);
drop function if exists public.ops_alert_note(text, text);
drop function if exists public.ops_alert_body(integer, timestamptz, timestamptz, text, text, text);
drop function if exists public.ops_alert_words(text, text);
drop function if exists public.admin_whatsapp_undelivered_rows(text, integer);
drop function if exists public.wa_failure_words(text);
drop function if exists public.wa_undelivered_reason(text, text);
drop function if exists public.schedule_runs_note();
drop function if exists public.schedule_list();
drop table if exists public.schedule_cursor;
drop table if exists public.schedule_runs;
alter table public.admin_notifications drop column if exists repeats, drop column if exists first_at;
notify pgrst, 'reload schema';
