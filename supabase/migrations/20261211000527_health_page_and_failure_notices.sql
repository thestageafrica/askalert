-- The Health page and its notices.
-- 1. The page answered 500: "Scheduled jobs" read the scheduler's whole run history twice for each job, with no index to help, so it passed
--    the 8 second limit. The same check ran every 5 minutes and took 14 seconds on average. Now each check notes only the new runs.
-- 2. One area that cannot be read says so, with a code. The others still show.
-- 3. A failure notice says what failed, how often, when and why, and opens the list. Repeats become one notice.
-- 4. The list behind the bell checks once who is asking, and not once for each notice.
-- Down: supabase/rollbacks/20261211000527_health_page_and_failure_notices.down.sql

create table public.schedule_runs (
  jobname text primary key,
  last_ok_at timestamptz,
  last_status text,
  last_run_at timestamptz
);
create table public.schedule_cursor (id boolean primary key default true check (id), next_runid bigint not null default 0);
insert into public.schedule_cursor default values;
alter table public.schedule_runs enable row level security;
alter table public.schedule_cursor enable row level security;
revoke all on public.schedule_runs, public.schedule_cursor from anon, authenticated;
create policy schedule_runs_service on public.schedule_runs to service_role using (true) with check (true);
create policy schedule_cursor_service on public.schedule_cursor to service_role using (true) with check (true);

-- The jobs that are on, and how many minutes lie between their runs.
create function public.schedule_list()
returns table (jobname text, every_min integer) language plpgsql stable security definer set search_path = public as $$
begin
  if to_regclass('cron.job') is null then return; end if;
  return query execute $q$
    select j.jobname::text, case when j.schedule ~ '^\* \* ' then 1 when j.schedule ~ '^\*/\d+ \* ' then substring(j.schedule from '^\*/(\d+)')::integer when j.schedule ~ '^\d+ \* ' then 60 else 1440 end
      from cron.job j where j.jobname is not null and coalesce((to_jsonb(j) ->> 'active')::boolean, true)$q$;
end;
$$;
revoke all on function public.schedule_list() from public, anon, authenticated;

-- Notes the runs since last time. A run that has not finished is looked at again.
create function public.schedule_runs_note()
returns void language plpgsql security definer set search_path = public as $$
begin
  if to_regclass('cron.job_run_details') is null then return; end if;
  execute $q$
    with fresh as materialized (
      select d.runid, j.jobname::text as jobname, d.status, d.start_time, d.end_time
        from cron.job_run_details d join cron.job j on j.jobid = d.jobid where d.runid >= (select c.next_runid from public.schedule_cursor c)
    ), noted as (
      insert into public.schedule_runs as r (jobname, last_ok_at, last_status, last_run_at)
      select jobname, max(end_time) filter (where status = 'succeeded'), (array_agg(status order by runid desc) filter (where status in ('succeeded', 'failed')))[1], max(start_time)
        from fresh where jobname is not null group by jobname
      on conflict (jobname) do update set last_ok_at = coalesce(excluded.last_ok_at, r.last_ok_at), last_status = coalesce(excluded.last_status, r.last_status),
        last_run_at = coalesce(excluded.last_run_at, r.last_run_at)
    )
    update public.schedule_cursor c set next_runid = greatest(c.next_runid, coalesce(
      (select min(runid) from fresh where status not in ('succeeded', 'failed') and start_time > now() - interval '1 hour'), (select max(runid) + 1 from fresh), 0))$q$;
end;
$$;
revoke all on function public.schedule_runs_note() from public, anon, authenticated;

-- One area of the Health page. The caller has checked who is asking.
create function public.health_part(p_area text)
returns jsonb language plpgsql security definer set search_path = public as $function$
declare
  s public.health_settings;
  v_now timestamptz := timezone('utc', now());
  v_day timestamptz := timezone('utc', now()) - interval '24 hours';
  v_stuck timestamptz;
  v_rows jsonb := '[]'::jsonb;
  v_queue text; v_pending jsonb := '[]'::jsonb; v_dead jsonb; v_beat timestamptz;
  n_stuck bigint := 0; n_dead bigint; n_a bigint; n_b bigint; n_c bigint; n_refunds bigint;
  v_good timestamptz; v_cron jsonb := '[]'::jsonb; v_mode text;
begin
  select * into s from public.health_settings where id = 'default';
  v_stuck := v_now - make_interval(mins => s.stuck_job_minutes);
  if p_area = 'jobs' then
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
  elsif p_area = 'schedules' then
    -- From our own short record of runs. Reading the scheduler's history here took over 8 seconds.
    select coalesce(jsonb_agg(jsonb_build_object('name', jobname, 'last_good_at', ok_at, 'bad', coalesce(late, false)) order by jobname), '[]'::jsonb),
           count(*) filter (where late), count(*) filter (where ok_at is null and not coalesce(late, false)), min(ok_at)
      into v_cron, n_a, n_b, v_good
      from (select j.jobname, r.last_ok_at as ok_at, coalesce(r.last_status = 'failed', false) or coalesce(r.last_ok_at < v_now - make_interval(mins => j.every_min * 3 + 5), false) as late
              from public.schedule_list() j left join public.schedule_runs r on r.jobname = j.jobname) x;
    v_rows := v_rows || public.health_row('schedules', 'Scheduled jobs', n_a::integer, n_b::integer, v_good,
      n_a || ' failing or late, ' || n_b || ' not run yet', v_cron);
  elsif p_area = 'push' then
    select count(*) filter (where status = 'failed'), count(*) filter (where status in ('sent', 'failed')),
           max(updated_at) filter (where status = 'sent')
      into n_a, n_b, v_good
      from (select status, updated_at from public.push_event_deliveries where updated_at > v_day
            union all select status, updated_at from public.buyer_update_deliveries where channel = 'push' and updated_at > v_day) x;
    select count(*) into n_c from public.push_event_deliveries where status = 'queued' and coalesce(not_before, created_at) < v_stuck;
    v_rows := v_rows || public.health_sends('push', 'Push messages', n_a, n_b, n_c, v_good);
  elsif p_area = 'email' then
    select count(*) filter (where status = 'failed'), count(*) filter (where status in ('sent', 'failed')), max(at) filter (where status = 'sent')
      into n_a, n_b, v_good
      from (select status, coalesce(finished_at, created_at) as at from public.vendor_status_emails where coalesce(finished_at, created_at) > v_day
            union all select status, updated_at from public.buyer_update_deliveries where channel = 'email' and updated_at > v_day) x;
    select count(*) into n_c from public.vendor_status_emails where status = 'pending' and coalesce(not_before, created_at) < v_stuck;
    v_rows := v_rows || public.health_sends('email', 'Email', n_a, n_b, n_c, v_good);
  elsif p_area = 'whatsapp' then
    select count(*) filter (where status = 'failed'), count(*) filter (where status in ('sent', 'failed')), max(updated_at) filter (where status = 'sent')
      into n_a, n_b, v_good from public.whatsapp_outbox where updated_at > v_day and error_code is distinct from 'no_template';
    select count(*) into n_c from public.whatsapp_outbox where status in ('queued', 'sending') and coalesce(not_before, created_at) < v_stuck;
    v_rows := v_rows || public.health_sends('whatsapp', 'WhatsApp', n_a, n_b, n_c, v_good,
      (select coalesce(jsonb_agg(jsonb_build_object('name', 'templates ' || status, 'count', n) order by status), '[]'::jsonb)
         from (select status, count(*) as n from public.whatsapp_templates group by status) t));
  elsif p_area = 'whatsapp_templates' then
    select count(*) filter (where t.do_not_use is null), count(*) filter (where t.do_not_use is not null),
           coalesce(jsonb_agg(jsonb_build_object('name', t.name || ': ' || lower(l.category) || ' in Meta', 'count', 1) order by t.name), '[]'::jsonb)
      into n_a, n_b, v_dead
      from public.whatsapp_templates t cross join lateral public.wa_live_template(t.name, t.language_code) l
     where l.name is not null and l.category is distinct from t.category;
    v_rows := v_rows || public.health_row('whatsapp_templates', 'WhatsApp templates', n_a::integer, 0,
      (select max(synced_at) from public.whatsapp_live_templates),
      n_a || ' in use stopped because Meta changed the category, ' || n_b || ' already retired for that', v_dead);
  elsif p_area = 'payments' then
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
  elsif p_area = 'payouts' then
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
  elsif p_area = 'moderator' then
    v_mode := coalesce(public.moderator_configured_mode(), 'off');
    select count(*) filter (where category = 'error'), max(created_at) filter (where category <> 'error')
      into n_a, v_good from public.moderation_verdicts where created_at > v_day;
    v_rows := v_rows || public.health_row('moderator', 'Message checker',
      case when n_a >= s.failure_red_count then n_a::integer else 0 end,
      case when n_a < s.failure_red_count then n_a::integer else 0 end, v_good,
      'Mode ' || case v_mode when 'off' then 'Off' when 'shadow' then 'Test' else 'On' end || '; ' || n_a || ' errors in 24 hours');
  elsif p_area = 'auth_email' then
    select coalesce(sum(failed), 0), coalesce(sum(sent + failed), 0), max(hour) filter (where sent > 0)
      into n_a, n_b, v_good from public.ops_auth_email_hours where hour > v_day - interval '1 hour';
    v_rows := v_rows || public.health_sends('auth_email', 'Sign-in email', n_a, n_b, 0, v_good);
  end if;
  return v_rows;
end;
$function$;
revoke all on function public.health_part(text) from public, anon, authenticated;

-- Every area. One that breaks, or that is not reached in 5 seconds, is shown as not read.
create or replace function public.health_rows()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_rows jsonb := '[]'::jsonb; v_code text; r record; v_start timestamptz := clock_timestamp();
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role'
     and not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  for r in select * from (values (1, 'jobs', 'Background jobs'), (2, 'schedules', 'Scheduled jobs'), (3, 'push', 'Push messages'), (4, 'email', 'Email'), (5, 'whatsapp', 'WhatsApp'),
      (6, 'whatsapp_templates', 'WhatsApp templates'), (7, 'payments', 'Payments'), (8, 'payouts', 'Payouts'), (9, 'moderator', 'Message checker'), (10, 'auth_email', 'Sign-in email')) a(n, area, label) order by n loop
    v_code := null;
    if clock_timestamp() - v_start > interval '5 seconds' then
      v_code := 'SLOW';
    else
      begin
        v_rows := v_rows || public.health_part(r.area);
      exception when others then
        v_code := sqlstate;
      end;
    end if;
    if v_code is not null then
      raise warning 'health_part % failed %', r.area, v_code;
      if coalesce(auth.role(), 'service_role') = 'service_role' then perform public.ops_alert('health_' || r.area, v_code); end if;
      v_rows := v_rows || (public.health_row(r.area, r.label, 0, 1, null, 'Could not read this part.') || jsonb_build_object('unread', true, 'code', v_code));
    end if;
  end loop;
  return v_rows;
end;
$$;

select public.migration_patch('527', 'public.health_tick()', array[
  $a$  select * into s from public.health_settings where id = 'default';$a$,
  $b$  -- One at a time: a slow check must not pile up behind another.
  if not pg_try_advisory_xact_lock(hashtext('health_tick')) then return jsonb_build_object('busy', true); end if;
  begin
    perform public.schedule_runs_note();
  exception when others then
    perform public.ops_alert('schedule_runs_note', sqlstate);
  end;
  select * into s from public.health_settings where id = 'default';$b$]);

-- WhatsApp messages that did not go: one word for the reason, and the same in plain words.
create function public.wa_undelivered_reason(p_status text, p_code text)
returns text language sql immutable set search_path = public as $$
  select case
    when p_status = 'shadow' then 'shadow_mode'
    when p_code in ('no_template', 'skipped_no_template') then 'no_template'
    when p_code in ('window_closed_service_only', '131047') then 'window_closed'
    when p_code in ('not_allowlisted', 'opted_out', 'quiet_hours_too_old', 'chat_blocked', 'staff_takeover') then p_code
    when p_code in ('blocked', 'unreachable', 'number_removed', '131026') then 'number_unavailable'
    when p_code ~* 'allowance|entitlement|plan|credit|budget|limit' then 'allowance_used'
    when p_status = 'failed' then 'send_failed'
    else 'other' end;
$$;
create function public.wa_failure_words(p_code text)
returns text language sql immutable set search_path = public as $$
  select case
    when p_code in ('no_template', 'skipped_no_template') then 'The person last wrote more than 24 hours ago, and there is no approved template for this message'
    when p_code in ('window_closed_service_only', '131047', 'window_closed') then 'The person last wrote more than 24 hours ago'
    when p_code = 'not_allowlisted' then 'The number is not on the pilot list'
    when p_code in ('blocked', 'unreachable', 'number_removed', '131026') then 'The number cannot be reached on WhatsApp'
    when p_code in ('auth_error', 'permission_error') then 'WhatsApp refused our access key'
    when p_code = 'ambiguous_timeout' then 'WhatsApp did not answer in time, so the message may still have arrived'
    when p_code in ('template_error', 'button_title_too_long') then 'WhatsApp does not accept the way this message was built'
    when p_code like 'unknown_provider_error%' then 'WhatsApp refused it with a code we do not know'
      || coalesce(' (' || substring(p_code from '^unknown_provider_error_([0-9]{1,7})$') || ')', '')
    else 'WhatsApp refused it or did not answer' end;
$$;
revoke all on function public.wa_undelivered_reason(text, text), public.wa_failure_words(text) from public, anon, authenticated;

create or replace function public.admin_whatsapp_undelivered(p_days integer default 7)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'waiting', (select count(*) from public.whatsapp_outbox where status = 'queued' and payload ? 'quietHeld'),
    'reasons', (select coalesce(jsonb_agg(jsonb_build_object('reason', reason, 'count', n) order by n desc, reason), '[]'::jsonb) from (
      select public.wa_undelivered_reason(o.status, o.error_code) as reason, count(*) as n from public.whatsapp_outbox o
       where o.status in ('failed', 'skipped', 'shadow') and o.updated_at > timezone('utc', now()) - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 30))
       group by 1) y));
end;
$$;

-- The messages behind one of those counts, newest first. No text and no phone number: the chat has both, with its own rules.
create function public.admin_whatsapp_undelivered_rows(p_reason text, p_days integer default 7)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'at', x.updated_at, 'code', left(x.error_code, 80), 'why', case when x.status = 'failed' then public.wa_failure_words(x.error_code) end,
            'template', x.template_name, 'tries', x.attempt_count, 'thread_id', x.thread_id) order by x.updated_at desc), '[]'::jsonb)
    from (select o.* from public.whatsapp_outbox o
           where o.status in ('failed', 'skipped', 'shadow') and o.updated_at > timezone('utc', now()) - make_interval(days => least(greatest(coalesce(p_days, 7), 1), 30))
             and public.wa_undelivered_reason(o.status, o.error_code) = p_reason order by o.updated_at desc limit 50) x);
end;
$$;
revoke all on function public.admin_whatsapp_undelivered_rows(text, integer) from public, anon;
grant execute on function public.admin_whatsapp_undelivered_rows(text, integer) to authenticated, service_role;

-- Failure notices. One stays open for each part and code: a repeat adds to its count and moves it to the top.
alter table public.admin_notifications add column repeats integer not null default 1, add column first_at timestamptz;

create function public.ops_alert_words(p_queue text, p_code text)
returns table (title text, why text, link text) language plpgsql stable security definer set search_path = public as $$
declare v_part text;
begin
  if p_queue = 'whatsapp_outbox' and p_code = 'send_failed' then
    return query select 'WhatsApp messages were not sent'::text,
      public.wa_failure_words((select o.error_code from public.whatsapp_outbox o where o.status = 'failed' order by o.updated_at desc limit 1)), '/health/?tab=whatsapp&reason=send_failed'::text;
    return;
  end if;
  v_part := case
    when p_queue ~ '^(health_|schedule_)' then 'The health check'
    when p_queue in ('whatsapp_outbox', 'booking_wa', 'booking_wa_queue') then 'WhatsApp messages'
    when p_queue in ('vendor_wa_alerts', 'vendor_alerts') then 'WhatsApp alerts to vendors'
    when p_queue ~ 'push' then 'Push messages'
    when p_queue ~ 'email' then 'Emails'
    when p_queue = 'buyer_update_deliveries' then 'Updates to buyers'
    when p_queue ~ '^payout' then 'Payouts to vendors'
    when p_queue ~ '^(payment|refund)' then 'Payments'
    when p_queue ~ '^bank_' then 'Vendor bank accounts'
    when p_queue ~ '^webhook_' then 'Messages from another service'
    when p_queue ~ 'jobs$' then 'Background jobs' else 'A background task' end;
  return query select v_part || ' had a problem',
    case when p_code ~ '(send_failed|not_sent|push_error|http_)' then 'A message could not be handed over'
         when p_code in ('claim_failed', 'drain_error') then 'The sender stopped part way. It tries again each minute'
         when p_code in ('job_gave_up', 'dead_letter_failed') then 'A job failed several times and was given up'
         when p_code = '57014' or p_code = 'SLOW' then 'It took too long and was stopped'
         when p_code ~ '^[0-9A-Z]{5}$' then 'The database refused a step' else 'A step did not finish as it should' end,
    case when p_queue ~ '^payout' then '/payouts/' when p_queue ~ '^(payment|refund)' then '/payments/' else '/health/' end;
end;
$$;
revoke all on function public.ops_alert_words(text, text) from public, anon, authenticated;

-- Writes or adds to the notice. True when it is a new one.
create function public.ops_alert_note(p_queue text, p_code text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_queue text := left(regexp_replace(coalesce(p_queue, ''), '[^a-z0-9_]', '', 'gi'), 60);
  v_code text := left(regexp_replace(coalesce(p_code, ''), '[^a-z0-9_]', '', 'gi'), 80);
  v_key text := 'job-alert:' || v_queue || ':' || v_code || ':';
  v_now timestamptz := timezone('utc', now()); w record; v public.admin_notifications; v_id uuid;
begin
  if v_queue = '' or v_code = '' then return false; end if;
  select * into w from public.ops_alert_words(v_queue, v_code);
  select n.* into v from public.admin_notifications n where n.entity_type = 'queue' and n.entity_id = v_queue and starts_with(n.dedupe_key, v_key) and n.created_at > v_now - interval '7 days'
   order by n.created_at desc limit 1 for update;
  if v.id is null then
    insert into public.admin_notifications (type, severity, title, body, entity_type, entity_id, deep_link, dedupe_key, audience, first_at)
    values ('system', 'critical', w.title, public.ops_alert_body(1, v_now, v_now, w.why, v_queue, v_code), 'queue', v_queue, w.link, v_key || to_char(v_now, 'YYYYMMDDHH24'), 'all', v_now)
    on conflict (dedupe_key) do nothing returning id into v_id;
    return v_id is not null;
  end if;
  update public.admin_notifications n set repeats = v.repeats + 1, first_at = coalesce(v.first_at, v.created_at), created_at = v_now, title = w.title, deep_link = w.link,
         body = public.ops_alert_body(v.repeats + 1, coalesce(v.first_at, v.created_at), v_now, w.why, v_queue, v_code) where n.id = v.id;
  -- Someone who read it is told again, but not more than once an hour.
  if v.created_at < v_now - interval '1 hour' then delete from public.admin_notification_reads where notification_id = v.id; end if;
  return false;
end;
$$;
create function public.ops_alert_body(p_n integer, p_first timestamptz, p_last timestamptz, p_why text, p_queue text, p_code text)
returns text language sql stable set search_path = public as $$
  select case when p_n = 1 then 'Once, ' || to_char(p_last at time zone 'Africa/Lagos', 'FMDD Mon HH24:MI')
              else p_n || ' times. First ' || to_char(p_first at time zone 'Africa/Lagos', 'FMDD Mon HH24:MI') || ', last ' || to_char(p_last at time zone 'Africa/Lagos', 'FMDD Mon HH24:MI') end
         || '. Likely reason: ' || p_why || '. Code: ' || p_queue || '/' || p_code || '.';
$$;
revoke all on function public.ops_alert_note(text, text), public.ops_alert_body(integer, timestamptz, timestamptz, text, text, text) from public, anon, authenticated;

create or replace function public.ops_alert(p_queue text, p_code text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.ops_alert_note(p_queue, p_code);
exception when others then
  raise warning 'ops_alert failed %', sqlstate;
end;
$$;
create or replace function public.ops_raise_job_alert(p_queue text, p_code text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  return public.ops_alert_note(p_queue, p_code);
end;
$$;

-- The bell. Who is asking is looked up once; it was looked up three times for every notice.
create or replace function public.admin_list_notifications(p_limit integer default 20, p_offset integer default 0, p_unread_only boolean default false, p_severity text default null, p_type text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_desk boolean := public.is_admin(); v_roles text[]; v_r jsonb;
begin
  if not (v_desk or public.has_admin_role(array['admin_finance'])) then
    raise exception 'not_admin';
  end if;
  select coalesce(array_agg(u.role), '{}') into v_roles from public.user_roles u where u.user_id = v_uid and u.status = 'active';
  with mine as materialized (
    select n.*, r.read_at, case when r.read_at is null then public.notice_kind(n.type, n.title) end as kind
      from public.admin_notifications n left join public.admin_notification_reads r on r.notification_id = n.id and r.admin_id = v_uid
     where (n.audience = 'all' and v_desk or n.audience = 'role' and n.audience_role = any (v_roles) or n.audience = 'admin' and n.audience_admin_id = v_uid)
       and (n.expires_at is null or n.expires_at > timezone('utc', now()))
  ), grouped as (
    select distinct on (k.kind) k.*, count(*) over (partition by k.kind) as n, max(case k.severity when 'critical' then 2 when 'warn' then 1 else 0 end) over (partition by k.kind) as worst
      from mine k where k.read_at is null order by k.kind, k.created_at desc, k.id
  )
  select jsonb_build_object('ok', true, 'unread', (select count(*)::int from mine where read_at is null),
    'attention', case when v_desk then public.admin_desk_attention_count() else 0 end,
    'groups', (select coalesce(jsonb_agg(jsonb_build_object('kind', g.kind, 'count', g.n, 'id', g.id, 'type', g.type, 'severity', case g.worst when 2 then 'critical' when 1 then 'warn' else 'info' end, 'title', g.title,
        'body', g.body, 'entityType', g.entity_type, 'entityId', g.entity_id, 'deepLink', g.deep_link, 'createdAt', g.created_at, 'readAt', null) order by g.created_at desc, g.id), '[]'::jsonb) from grouped g),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'type', x.type, 'severity', x.severity, 'title', x.title, 'body', x.body, 'entityType', x.entity_type, 'entityId', x.entity_id,
        'deepLink', x.deep_link, 'createdAt', x.created_at, 'readAt', x.read_at) order by x.created_at desc), '[]'::jsonb)
      from (select * from mine m where (not coalesce(p_unread_only, false) or m.read_at is null) and (nullif(trim(coalesce(p_severity, '')), '') is null or m.severity = p_severity)
              and (nullif(trim(coalesce(p_type, '')), '') is null or m.type = p_type)
             order by m.created_at desc limit least(greatest(coalesce(p_limit, 20), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) x)) into v_r;
  return v_r;
end;
$$;

-- The first note reads the history once. From then on only new runs.
select public.schedule_runs_note();

do $$ begin
  -- Stopped after 30 seconds, whatever happens.
  perform cron.schedule('askalert-health-tick', '*/5 * * * *', $job$set statement_timeout = '30s'; select public.health_tick();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end $$;

notify pgrst, 'reload schema';
