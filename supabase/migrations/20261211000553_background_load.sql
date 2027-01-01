-- Less work for the database while nothing happens. No check, threshold, alert, payment step or notice time is changed.
-- 1. The health check read every message from the payment provider again for each unpaid payment. It now reads them once. The answer is the same.
-- 2. The watchdog keeps one audit row for each request whose second group it asked. A later send for the same request adds to that row.
-- 3. Repeated system rows can be removed from the audit log, a batch at a time, by a super admin who sees the numbers first. Nothing a person did can go.
-- 4. Four settings under "Background jobs and load". Each starts at the value in use today.
-- 5. The nightly cleanup finds old runs by their number, and no longer reads the whole history.
-- Down: supabase/rollbacks/20261211000553_background_load.down.sql

-- ── 1. Health check ──────────────────────────────────────────────────────────

create index if not exists webhook_events_source_idx on public.webhook_events (source, received_at desc);

select public.migration_patch('553', 'public.health_part(text)', array[
  $o$    select count(*) into n_b from public.payments p
     where p.status not in ('paid', 'refunded', 'partially_refunded', 'fee_shortfall')
       and (exists (select 1 from public.ops_payment_mismatches m where m.payment_id = p.id)
            or exists (select 1 from public.webhook_events w
                        where w.source = 'flutterwave' and w.received_at < v_now - interval '10 minutes'
                          and w.received_at > v_now - interval '14 days'
                          and w.payload->>'event' = 'charge.completed' and lower(w.payload->'data'->>'status') = 'successful'
                          and (w.payload->'data'->>'tx_ref' = p.tx_ref
                               or exists (select 1 from public.payment_attempts a where a.payment_id = p.id and a.tx_ref = w.payload->'data'->>'tx_ref'))));$o$,
  $n$    -- The provider's messages are read once, and not once for each payment.
    with told as materialized (
      select distinct w.payload->'data'->>'tx_ref' as ref from public.webhook_events w
       where w.source = 'flutterwave' and w.received_at < v_now - interval '10 minutes'
         and w.received_at > v_now - interval '14 days'
         and w.payload->>'event' = 'charge.completed' and lower(w.payload->'data'->>'status') = 'successful'
         and w.payload->'data'->>'tx_ref' is not null)
    select count(*) into n_b from public.payments p
     where p.status not in ('paid', 'refunded', 'partially_refunded', 'fee_shortfall')
       and (exists (select 1 from public.ops_payment_mismatches m where m.payment_id = p.id)
            or p.tx_ref in (select t.ref from told t)
            or p.id in (select a.payment_id from public.payment_attempts a join told t on t.ref = a.tx_ref));$n$]);

-- ── 2. One audit row for each request ────────────────────────────────────────

create function public.watchdog_wave_note(p_request uuid, p_lifecycle text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.audit_log a set payload = a.payload || jsonb_build_object('sends', coalesce((a.payload ->> 'sends')::integer, 1) + 1, 'last_at', now())
   where a.id = (select f.id from public.audit_log f where f.record_id = p_request and f.action = 'watchdog_second_wave' and f.actor = 'system' order by f.created_at, f.id limit 1);
  if not found then
    perform public.watchdog_audit('watchdog_second_wave', 'requests', p_request::text, 'auto_remedy_lifecycle_sla', jsonb_build_object('lifecycle', p_lifecycle));
  end if;
end;
$$;
revoke all on function public.watchdog_wave_note(uuid, text) from public, anon, authenticated;

select public.migration_patch('553', 'public.watchdog_run_detectors()', array[
  $o$          perform public.watchdog_audit(
            'watchdog_second_wave', 'requests', r.id::text,
            'auto_remedy_lifecycle_sla', jsonb_build_object('lifecycle', r.lifecycle)
          );$o$,
  $n$          perform public.watchdog_wave_note(r.id, r.lifecycle);$n$]);

-- ── 3 and 4. Settings ────────────────────────────────────────────────────────

alter table public.price_settings add column low_minor integer;
insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label, app_reads, default_minor, low_minor, help) values
  ('admin_poll_seconds', 45, 30, 600, 'load', 'seconds', 'Admin looks for new notices every', false, 45, 120, 'Also the numbers in the menu. Nothing is read while the tab is hidden, and coming back reads at once. Live WhatsApp and the review lists keep their own faster check.'),
  ('job_history_days', 2, 2, 30, 'load', 'days', 'Runs of scheduled jobs are kept for', false, 2, 2, 'Health keeps its own note of the last run of each job. The cleanup runs every night.'),
  ('watchdog_runs_days', 14, 3, 90, 'load', 'days', 'Watchdog results are kept for', false, 14, 3, 'Health shows the newest one. Alerts already sent stay.'),
  ('audit_system_noise_days', 7, 3, 90, 'load', 'days', 'Repeated system rows stay in the audit log for', false, 7, 7, 'Only the watchdog’s “I ran” rows and repeats of its second-group row, which the system writes about itself. Nothing a person did is ever removed.');

select public.migration_patch('553', 'public.admin_get_usage_settings()', array[
  $o$'default', s.default_minor,$o$, $n$'default', s.default_minor, 'low', s.low_minor,$n$]);

create function public.admin_reset_load_settings(p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  for r in select key, default_minor from public.price_settings where grp = 'load' and value_minor <> default_minor order by key loop
    perform public.admin_save_usage_setting(r.key, r.default_minor, p_reason);
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'changed', n);
end;
$$;

-- The bell tells the page how long to wait before it asks again, so this costs no extra call.
select public.migration_patch('553', 'public.admin_list_notifications(integer,integer,boolean,text,text)', array[
  $o$jsonb_build_object('ok', true, 'unread',$o$, $n$jsonb_build_object('ok', true, 'check_seconds', public.usage_setting('admin_poll_seconds', 45), 'unread',$n$]);

-- ── The repeated rows ────────────────────────────────────────────────────────

-- Which rows are noise. Both conditions name the action and the system, so a row of any other action or of a person is never in the list:
--   a second row for the same request, older than the setting. The first one of each request stays.
--   the watchdog's own "I ran" row, older than the setting.
create function public.audit_noise_ids(p_limit integer) returns table (id uuid, kind text)
language plpgsql stable security definer set search_path = public as $$
declare v_found integer;
begin
  return query
    select l.id, 'waves'::text from public.audit_log l
     where l.action = 'watchdog_second_wave' and l.actor = 'system' and l.payload ->> 'source' = 'watchdog' and l.created_at < now() - make_interval(days => public.usage_setting('audit_system_noise_days', 7))
       and exists (select 1 from public.audit_log f where f.record_id = l.record_id and f.action = 'watchdog_second_wave' and f.actor = 'system' and (f.created_at, f.id) < (l.created_at, l.id))
     order by l.created_at limit p_limit;
  get diagnostics v_found = row_count;
  return query
    select l.id, 'runs'::text from public.audit_log l
     where l.action = 'watchdog_run' and l.actor = 'system' and l.payload ->> 'source' = 'watchdog'
       and l.created_at < now() - make_interval(days => public.usage_setting('audit_system_noise_days', 7))
     order by l.created_at limit p_limit - v_found;
end;
$$;

create function public.audit_noise_delete(p_limit integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ids uuid[]; v_waves integer; v_runs integer;
begin
  if not pg_try_advisory_xact_lock(hashtext('audit_noise')) then return jsonb_build_object('waves', 0, 'runs', 0, 'busy', true); end if;
  select array_agg(x.id), count(*) filter (where x.kind = 'waves'), count(*) filter (where x.kind = 'runs') into v_ids, v_waves, v_runs
    from public.audit_noise_ids(p_limit) x;
  delete from public.audit_log a where a.id = any (v_ids) and a.actor = 'system' and a.action in ('watchdog_second_wave', 'watchdog_run');
  return jsonb_build_object('waves', v_waves, 'runs', v_runs, 'busy', false);
end;
$$;

-- The numbers, before anything is removed.
create function public.admin_audit_noise() returns jsonb
language plpgsql stable security definer set search_path = public set statement_timeout to '60s' as $$
declare v_waves bigint; v_kept bigint; v_runs bigint; v_rows bigint; v_bytes bigint := pg_total_relation_size('public.audit_log');
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  -- Each request with an old row also has an old first row, and that one stays.
  select count(*) - count(distinct l.record_id), count(distinct l.record_id) into v_waves, v_kept from public.audit_log l
   where l.action = 'watchdog_second_wave' and l.actor = 'system' and l.payload ->> 'source' = 'watchdog' and l.created_at < now() - make_interval(days => public.usage_setting('audit_system_noise_days', 7)) and l.record_id is not null;
  select count(*) into v_runs from public.audit_log l
   where l.action = 'watchdog_run' and l.actor = 'system' and l.payload ->> 'source' = 'watchdog' and l.created_at < now() - make_interval(days => public.usage_setting('audit_system_noise_days', 7));
  select count(*) into v_rows from public.audit_log;
  return jsonb_build_object('waves', v_waves, 'waves_kept', v_kept, 'runs', v_runs, 'days', public.usage_setting('audit_system_noise_days', 7), 'rows', v_rows, 'bytes', v_bytes,
    'frees', case when v_rows > 0 then ((v_waves + v_runs) * (v_bytes::numeric / v_rows))::bigint else 0 end);
end;
$$;

-- One batch for each call, so nothing is locked for long. The whole clean-up is one audit row: the first call writes it and the next ones add to it.
create function public.admin_audit_noise_clean(p_run uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public set statement_timeout to '60s' as $$
declare v jsonb; v_run uuid := p_run; v_reason text := left(btrim(coalesce(p_reason, '')), 300);
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if length(v_reason) < 10 then raise exception 'reason_required' using errcode = '22023'; end if;
  v := public.audit_noise_delete(2000);
  if (v ->> 'busy')::boolean then return v || jsonb_build_object('run', v_run, 'done', false); end if;
  update public.audit_log a set payload = a.payload || jsonb_build_object('second_wave_rows', (a.payload ->> 'second_wave_rows')::integer + (v ->> 'waves')::integer,
           'watchdog_run_rows', (a.payload ->> 'watchdog_run_rows')::integer + (v ->> 'runs')::integer, 'batches', (a.payload ->> 'batches')::integer + 1)
   where a.id = v_run and a.action = 'audit_noise_removed' and a.actor = auth.uid()::text and a.created_at > now() - interval '1 day';
  if not found then
    insert into public.audit_log (actor, action, table_name, payload) values (auth.uid()::text, 'audit_noise_removed', 'audit_log',
      jsonb_build_object('second_wave_rows', (v ->> 'waves')::integer, 'watchdog_run_rows', (v ->> 'runs')::integer, 'batches', 1, 'days', public.usage_setting('audit_system_noise_days', 7), 'reason', v_reason))
    returning id into v_run;
  end if;
  return v || jsonb_build_object('run', v_run, 'done', (v ->> 'waves')::integer + (v ->> 'runs')::integer < 2000);
end;
$$;

-- ── 5. Nightly cleanup ───────────────────────────────────────────────────────

create or replace function public.run_history_cleanup(p_batch integer default 5000)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_n integer := least(greatest(coalesce(p_batch, 5000), 1), 20000); v_runs integer := 0; v_replies integer := 0; v_watch integer := 0; v_audit integer := 0; v_ids bigint[]; v_noise jsonb;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  if to_regclass('cron.job_run_details') is not null then
    -- The oldest rows by number, through the primary key, both to find them and to delete them. The list is made first, so the table is never read whole.
    execute 'select array_agg(o.runid) from (select d.runid, coalesce(d.end_time, d.start_time) as at from cron.job_run_details d order by d.runid limit $1) o where o.at < $2'
      into v_ids using v_n, now() - make_interval(days => public.usage_setting('job_history_days', 2));
    if v_ids is not null then
      execute 'delete from cron.job_run_details where runid = any ($1)' using v_ids;
      get diagnostics v_runs = row_count;
    end if;
  end if;
  if to_regclass('net._http_response') is not null then
    execute 'delete from net._http_response r using (select ctid as at from net._http_response where created < $2 order by created limit $1) o where r.ctid = o.at' using v_n, now() - interval '2 days';
    get diagnostics v_replies = row_count;
  end if;
  delete from public.watchdog_runs w using (select id from public.watchdog_runs where started_at < now() - make_interval(days => public.usage_setting('watchdog_runs_days', 14)) order by started_at limit v_n) o where w.id = o.id;
  get diagnostics v_watch = row_count;
  -- The same rows as the button in Admin, and the two other things the watchdog notes about itself, which stay 7 days as before.
  v_noise := public.audit_noise_delete(v_n);
  delete from public.audit_log a where a.id = any (array(select l.id from public.audit_log l where l.action in ('watchdog_mark_shortlist', 'watchdog_requeue_outbox') and l.created_at < now() - interval '7 days'
    and l.actor = 'system' and l.payload ->> 'source' = 'watchdog' limit v_n));
  get diagnostics v_audit = row_count;
  return jsonb_build_object('runs', v_runs, 'replies', v_replies, 'watchdog_runs', v_watch, 'watchdog_audit', v_audit + (v_noise ->> 'waves')::integer + (v_noise ->> 'runs')::integer);
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['audit_noise_ids(integer)', 'audit_noise_delete(integer)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['admin_reset_load_settings(text)', 'admin_audit_noise()', 'admin_audit_noise_clean(uuid, text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated, service_role';
  end loop;
end;
$$;

-- ── 6. The old test notice ───────────────────────────────────────────────────

-- It named a schema that does not exist, so it never sent. It now uses the one shared caller.
-- The whole function is written again, so that this file holds none of the old text. Who may call it does not change.
create or replace function public.notification_send_test(p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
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
  if public.call_edge_function('send-push', jsonb_build_object('notificationId', v_id)) is null then
    perform public.ops_alert('notification_send_test', 'not_sent');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

notify pgrst, 'reload schema';
