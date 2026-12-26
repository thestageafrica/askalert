-- =============================================================================
-- Migration 293: one Health page that says whether AskAlert is working, admin alerts when it is not, and the database
-- half of the silent-failure fixes (docs/SILENT_FAILURES.md). Counts, codes and times only: nothing here holds a
-- name, a number, a payload or message text.
-- Down: supabase/rollbacks/20261211000293_health_and_silent_failures.down.sql
-- =============================================================================

create table if not exists public.ops_heartbeats (
  name text primary key check (name ~ '^[a-z0-9_-]{1,40}$'),
  last_ok_at timestamptz not null default timezone('utc', now())
);
create table if not exists public.ops_auth_email_hours (
  hour timestamptz primary key,
  sent integer not null default 0,
  failed integer not null default 0
);
-- A successful charge we were told about and did not apply.
create table if not exists public.ops_payment_mismatches (
  payment_id uuid primary key references public.payments (id) on delete cascade,
  reason text not null,
  first_at timestamptz not null default timezone('utc', now()),
  last_at timestamptz not null default timezone('utc', now())
);
create table if not exists public.health_settings (
  id text primary key default 'default' check (id = 'default'),
  red_alert_minutes integer not null default 30 check (red_alert_minutes between 5 and 1440),
  pending_payment_minutes integer not null default 60 check (pending_payment_minutes between 5 and 10080),
  webhook_grace_minutes integer not null default 30 check (webhook_grace_minutes between 5 and 1440),
  stuck_job_minutes integer not null default 15 check (stuck_job_minutes between 2 and 1440),
  payout_unpaid_days integer not null default 3 check (payout_unpaid_days between 1 and 60),
  payout_settlement_days integer not null default 3 check (payout_settlement_days between 1 and 60),
  failure_red_count integer not null default 5 check (failure_red_count between 1 and 10000),
  failure_red_pct integer not null default 20 check (failure_red_pct between 1 and 100)
);
insert into public.health_settings (id) values ('default') on conflict do nothing;
create table if not exists public.health_states (
  area text primary key,
  state text not null check (state in ('green', 'amber', 'red')),
  red_since timestamptz,
  alerted_at timestamptz,
  last_good_at timestamptz
);

do $do$
declare
  t text;
begin
  foreach t in array array['ops_heartbeats', 'ops_auth_email_hours', 'ops_payment_mismatches', 'health_settings', 'health_states'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_read', t);
    execute format($p$create policy %I on public.%I for select to authenticated
      using (public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']))$p$, t || '_admin_read', t);
  end loop;
end $do$;

-- One alert per queue and code per hour, from inside the database. It never fails its caller. ---------------
create or replace function public.ops_alert(p_queue text, p_code text)
returns void
language plpgsql security definer set search_path = public
as $$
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
$$;
revoke all on function public.ops_alert(text, text) from public, anon, authenticated;
grant execute on function public.ops_alert(text, text) to service_role;

create or replace function public.service_heartbeat(p_name text)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only' using errcode = '42501';
  end if;
  insert into public.ops_heartbeats (name, last_ok_at) values (p_name, timezone('utc', now()))
  on conflict (name) do update set last_ok_at = excluded.last_ok_at;
end;
$$;

create or replace function public.service_record_auth_email(p_ok boolean)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only' using errcode = '42501';
  end if;
  insert into public.ops_auth_email_hours as h (hour, sent, failed)
  values (date_trunc('hour', timezone('utc', now())), (p_ok)::integer, (not p_ok)::integer)
  on conflict (hour) do update set sent = h.sent + excluded.sent, failed = h.failed + excluded.failed;
end;
$$;

create or replace function public.service_record_payment_mismatch(p_tx_ref text, p_reason text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
  v_reason text := left(regexp_replace(coalesce(p_reason, 'refused'), '[^a-z0-9_]', '', 'gi'), 60);
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only' using errcode = '42501';
  end if;
  select coalesce((select p.id from public.payments p where p.tx_ref = p_tx_ref limit 1),
                  (select a.payment_id from public.payment_attempts a where a.tx_ref = p_tx_ref limit 1)) into v_id;
  if v_id is not null then
    insert into public.ops_payment_mismatches (payment_id, reason) values (v_id, v_reason)
    on conflict (payment_id) do update set reason = excluded.reason, last_at = timezone('utc', now());
  end if;
  perform public.ops_alert('payments', case when v_id is null then 'charge_for_unknown_payment' else v_reason end);
end;
$$;

revoke all on function public.service_heartbeat(text) from public, anon, authenticated;
revoke all on function public.service_record_auth_email(boolean) from public, anon, authenticated;
revoke all on function public.service_record_payment_mismatch(text, text) from public, anon, authenticated;
grant execute on function public.service_heartbeat(text) to service_role;
grant execute on function public.service_record_auth_email(boolean) to service_role;
grant execute on function public.service_record_payment_mismatch(text, text) to service_role;

-- A message that has used up its retries is said out loud. --------------------------------------------------
create or replace function public.ops_alert_final_failure()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform public.ops_alert(tg_table_name, tg_argv[0]);
  return new;
end;
$$;
revoke all on function public.ops_alert_final_failure() from public, anon, authenticated;

do $do$
declare
  t text;
begin
  foreach t in array array['vendor_status_emails', 'buyer_update_deliveries', 'push_event_deliveries', 'whatsapp_outbox', 'vendor_wa_alerts', 'booking_wa_queue'] loop
    execute format('drop trigger if exists ops_alert_failed on public.%I', t);
    execute format($t$create trigger ops_alert_failed after update of status on public.%I for each row
      when (new.status = 'failed' and old.status is distinct from 'failed') execute function public.ops_alert_final_failure('send_failed')$t$, t);
  end loop;
end $do$;
drop trigger if exists ops_alert_not_queued on public.push_event_deliveries;
create trigger ops_alert_not_queued after insert on public.push_event_deliveries for each row
  when (new.reason = 'enqueue_failed') execute function public.ops_alert_final_failure('enqueue_failed');
drop trigger if exists ops_alert_desk_email on public.desk_escalation_emails;
create trigger ops_alert_desk_email after update of status on public.desk_escalation_emails for each row
  when (new.status = 'skipped' and old.status is distinct from 'skipped') execute function public.ops_alert_final_failure('not_sent');

-- "exception when others then null" now raises an alert first, in every function that had it for money, notices or
-- chat. The excluded ones only fall back to a default value or hand the refusal back to their caller.
do $do$
declare
  f record;
  v_def text;
begin
  for f in
    select p.oid, p.proname from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prolang = (select oid from pg_language where lanname = 'plpgsql')
       and p.prosrc ~* 'exception\s+when others then\s+(null;|return null;)'
       and p.proname not in ('ops_alert', 'booking_next_action_key', 'inspection_booking_take_offer_time',
                             'create_booking_payment', 'create_payment_invoice')
  loop
    v_def := pg_get_functiondef(f.oid);
    v_def := regexp_replace(v_def, '(exception\s+when others then\s+)null;',
      '\1perform public.ops_alert(''' || f.proname || ''', sqlstate);', 'gi');
    v_def := regexp_replace(v_def, '(exception\s+when others then\s+)(return null;)',
      '\1perform public.ops_alert(''' || f.proname || ''', sqlstate); \2', 'gi');
    execute v_def;
  end loop;
end $do$;

-- The database's own job worker (used when the queue claim fails) deleted payment webhooks without handling them,
-- and counted attempts from a number that never moved.
create or replace function public.process_askalert_job_batch(p_batch_size integer default 10, p_max_attempts integer default 5)
returns jsonb
language plpgsql security definer set search_path = public, pgmq
as $$
declare
  processed integer := 0;
  dead_lettered integer := 0;
  skipped_whatsapp integer := 0;
  r record;
  attempts integer;
  job_type text;
  job_source text;
  job_result jsonb;
begin
  begin
    for r in select * from pgmq.read('askalert_jobs', 30, p_batch_size) loop
      attempts := greatest(coalesce((r.message ->> 'attempts')::integer, 0) + 1, coalesce(r.read_ct, 0));
      job_type := coalesce(r.message ->> 'type', '');
      job_source := coalesce(r.message ->> 'source', '');
      begin
        if job_type = 'webhook_event' and job_source in ('whatsapp', 'flutterwave') then
          -- Only the Edge Function can handle these. The queue shows them again.
          skipped_whatsapp := skipped_whatsapp + 1;
        elsif job_type = 'webhook_event' then
          perform pgmq.delete('askalert_jobs', r.msg_id);
          processed := processed + 1;
        elsif job_type in ('mission_tick', 'mission_nudge', 'mission_expire') then
          job_result := public.process_mission_job(r.message);
          if coalesce(job_result ->> 'ok', 'true') = 'true' then
            perform pgmq.delete('askalert_jobs', r.msg_id);
            processed := processed + 1;
          else
            raise exception 'mission_job_failed';
          end if;
        else
          raise exception 'unknown_job_type';
        end if;
      exception
        when others then
          if attempts >= p_max_attempts then
            insert into public.job_dead_letters (queue_name, job_id, payload, error_code, attempts)
            values ('askalert_jobs', r.msg_id, r.message, left(sqlerrm, 120), attempts);
            perform pgmq.delete('askalert_jobs', r.msg_id);
            perform public.ops_alert('askalert_jobs', 'job_gave_up');
            dead_lettered := dead_lettered + 1;
          end if;
      end;
    end loop;
  exception
    when undefined_function then
      perform public.ops_alert('askalert_jobs', 'queue_unavailable');
      return jsonb_build_object('processed', 0, 'dead_lettered', 0, 'skipped_whatsapp', 0, 'warning', 'pgmq_unavailable');
  end;
  return jsonb_build_object('processed', processed, 'dead_lettered', dead_lettered, 'skipped_whatsapp', skipped_whatsapp);
end;
$$;
revoke all on function public.process_askalert_job_batch(integer, integer) from public, anon, authenticated;
grant execute on function public.process_askalert_job_batch(integer, integer) to service_role;

-- What each area looks like now. Internal: no grants. --------------------------------------------------------
create or replace function public.health_row(p_area text, p_label text, p_red integer, p_amber integer, p_good timestamptz,
  p_summary text, p_details jsonb default '[]'::jsonb)
returns jsonb
language sql immutable set search_path = public
as $$
  select jsonb_build_object('area', p_area, 'label', p_label,
    'state', case when p_red > 0 then 'red' when p_amber > 0 then 'amber' else 'green' end,
    'problems', greatest(p_red, 0) + greatest(p_amber, 0), 'last_good_at', p_good, 'summary', p_summary, 'details', p_details);
$$;

create or replace function public.health_sends(p_area text, p_label text, p_failed bigint, p_total bigint, p_stuck bigint,
  p_good timestamptz, p_details jsonb default '[]'::jsonb)
returns jsonb
language plpgsql stable set search_path = public
as $$
declare
  s public.health_settings;
  v_pct integer := case when p_total > 0 then round(p_failed * 100.0 / p_total) else 0 end;
  v_red boolean;
begin
  select * into s from public.health_settings where id = 'default';
  v_red := (p_failed >= s.failure_red_count and v_pct >= s.failure_red_pct) or p_stuck > 0;
  return public.health_row(p_area, p_label,
    case when v_red then (p_failed + p_stuck)::integer else 0 end,
    case when v_red then 0 else p_failed::integer end,
    p_good,
    p_failed || ' failed of ' || p_total || ' in 24 hours (' || v_pct || '%)'
      || case when p_stuck > 0 then '; ' || p_stuck || ' stuck waiting' else '' end,
    p_details);
end;
$$;

create or replace function public.health_rows()
returns jsonb
language plpgsql security definer set search_path = public
as $$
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
    into n_a, n_b, v_good from public.whatsapp_outbox where updated_at > v_day;
  select count(*) into n_c from public.whatsapp_outbox where status in ('queued', 'sending') and coalesce(not_before, created_at) < v_stuck;
  v_rows := v_rows || public.health_sends('whatsapp', 'WhatsApp', n_a, n_b, n_c, v_good,
    (select coalesce(jsonb_agg(jsonb_build_object('name', 'templates ' || status, 'count', n) order by status), '[]'::jsonb)
       from (select status, count(*) as n from public.whatsapp_templates group by status) t));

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
$$;
revoke all on function public.health_row(text, text, integer, integer, timestamptz, text, jsonb) from public, anon, authenticated;
revoke all on function public.health_sends(text, text, bigint, bigint, bigint, timestamptz, jsonb) from public, anon, authenticated;
revoke all on function public.health_rows() from public, anon, authenticated;

-- Every five minutes: remember each state, give up on queue rows nobody will take again, and tell admins about a
-- red state that has lasted.
create or replace function public.health_tick()
returns jsonb
language plpgsql security definer set search_path = public
as $$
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
$$;
revoke all on function public.health_tick() from public, anon, authenticated;
grant execute on function public.health_tick() to service_role;

-- The waiting admin emails included only chat alerts.
do $do$
declare
  v_def text := pg_get_functiondef('public.desk_pending_escalation_emails()'::regprocedure);
  v_new text := replace(v_def, 'join public.threads th on', 'left join public.threads th on');
begin
  if v_new = v_def then raise exception 'desk_pending_escalation_emails did not match'; end if;
  execute v_new;
end $do$;

do $do$
begin
  perform cron.schedule('askalert-health-tick', '*/5 * * * *', $job$select public.health_tick();$job$);
exception when others then
  raise notice 'pg_cron schedule skipped: %', sqlerrm;
end $do$;

-- The page. -----------------------------------------------------------------------------------------------
create or replace function public.admin_health_overview()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  v_rows := public.health_rows();
  return jsonb_build_object(
    'checked_at', timezone('utc', now()),
    'rows', (select jsonb_agg(x.r || jsonb_build_object(
                      'last_good_at', coalesce((x.r->>'last_good_at')::timestamptz, h.last_good_at),
                      'red_since', case when x.r->>'state' = 'red' then h.red_since end) order by x.n)
               from jsonb_array_elements(v_rows) with ordinality as x(r, n)
               left join public.health_states h on h.area = x.r->>'area'),
    'settings', (select to_jsonb(t) - 'id' from public.health_settings t where id = 'default'),
    'can_edit', public.has_admin_role(array['admin_super']));
end;
$$;
revoke all on function public.admin_health_overview() from public, anon;
grant execute on function public.admin_health_overview() to authenticated, service_role;

create or replace function public.admin_set_health_settings(p_settings jsonb, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_old public.health_settings;
  v_new public.health_settings;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'super_admin_required' using errcode = '42501';
  end if;
  if char_length(v_reason) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into v_old from public.health_settings where id = 'default' for update;
  v_new := jsonb_populate_record(v_old, coalesce(p_settings, '{}'::jsonb) - 'id');
  -- The table checks the bounds.
  update public.health_settings set
    red_alert_minutes = v_new.red_alert_minutes, pending_payment_minutes = v_new.pending_payment_minutes,
    webhook_grace_minutes = v_new.webhook_grace_minutes, stuck_job_minutes = v_new.stuck_job_minutes,
    payout_unpaid_days = v_new.payout_unpaid_days, payout_settlement_days = v_new.payout_settlement_days,
    failure_red_count = v_new.failure_red_count, failure_red_pct = v_new.failure_red_pct
   where id = 'default';
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'health_thresholds_changed', 'health_settings', null,
          jsonb_build_object('before', to_jsonb(v_old) - 'id', 'after', to_jsonb(v_new) - 'id', 'reason', left(v_reason, 300)));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_set_health_settings(jsonb, text) from public, anon;
grant execute on function public.admin_set_health_settings(jsonb, text) to authenticated, service_role;
