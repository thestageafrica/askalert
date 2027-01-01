-- Rollback for 20261211000553_background_load.sql. The slower health check and cleanup come back. Rows already removed from the audit log stay removed.

create or replace function public.run_history_cleanup(p_batch integer default 5000)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_cut timestamptz := now() - interval '2 days'; v_n integer := least(greatest(coalesce(p_batch, 5000), 1), 20000); v_runs integer := 0; v_replies integer := 0; v_watch integer := 0; v_audit integer := 0;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  if to_regclass('cron.job_run_details') is not null then
    -- The oldest rows by number, found by the primary key. The date is checked on those only, so nothing scans the table.
    execute 'delete from cron.job_run_details d using (select runid from cron.job_run_details order by runid limit $1) o where d.runid = o.runid and coalesce(d.end_time, d.start_time) < $2' using v_n, v_cut;
    get diagnostics v_runs = row_count;
  end if;
  if to_regclass('net._http_response') is not null then
    execute 'delete from net._http_response r using (select ctid as at from net._http_response where created < $2 order by created limit $1) o where r.ctid = o.at' using v_n, v_cut;
    get diagnostics v_replies = row_count;
  end if;
  delete from public.watchdog_runs w using (select id from public.watchdog_runs where started_at < now() - interval '14 days' order by started_at limit v_n) o where w.id = o.id;
  get diagnostics v_watch = row_count;
  -- Only what the watchdog wrote about itself: these four actions, by the system, marked as from the watchdog.
  delete from public.audit_log a using (
    select x.id from unnest(array['watchdog_run', 'watchdog_second_wave', 'watchdog_mark_shortlist', 'watchdog_requeue_outbox']) k(action),
      lateral (select l.id from public.audit_log l where l.action = k.action and l.created_at < now() - interval '7 days' and l.actor = 'system' and l.payload ->> 'source' = 'watchdog'
                order by l.created_at limit v_n) x limit v_n) o where a.id = o.id;
  get diagnostics v_audit = row_count;
  return jsonb_build_object('runs', v_runs, 'replies', v_replies, 'watchdog_runs', v_watch, 'watchdog_audit', v_audit);
end;
$$;

select public.migration_patch('553', 'public.notification_send_test(text)', array[
  $o$  v_id uuid;
begin$o$, $n$  v_id uuid;
  v_secret text;
begin$n$,
  $o$  if public.call_edge_function('send-push', jsonb_build_object('notificationId', v_id)) is null then
    perform public.ops_alert('notification_send_test', 'not_sent');
  end if;
$o$, $n$  begin
    v_secret := current_setting('app.cron_secret', true);
    perform pg_net.http_post(
      url     := rtrim(current_setting('app.supabase_url', true), '/') || '/functions/v1/send-push',
      headers := jsonb_build_object('content-type', 'application/json', 'x-askalert-cron-secret', coalesce(v_secret, '')),
      body    := jsonb_build_object('notificationId', v_id));
  exception when others then
    perform public.ops_alert('notification_send_test', sqlstate);
  end;
$n$]);
select public.migration_patch('553', 'public.admin_list_notifications(integer,integer,boolean,text,text)', array[
  $n$jsonb_build_object('ok', true, 'check_seconds', public.usage_setting('admin_poll_seconds', 45), 'unread',$n$,
  $o$jsonb_build_object('ok', true, 'unread',$o$]);

select public.migration_patch('553', 'public.admin_get_usage_settings()', array[
  $n$'default', s.default_minor, 'low', s.low_minor,$n$,
  $o$'default', s.default_minor,$o$]);

select public.migration_patch('553', 'public.watchdog_run_detectors()', array[
  $n$          perform public.watchdog_wave_note(r.id, r.lifecycle);$n$,
  $o$          perform public.watchdog_audit(
            'watchdog_second_wave', 'requests', r.id::text,
            'auto_remedy_lifecycle_sla', jsonb_build_object('lifecycle', r.lifecycle)
          );$o$]);

select public.migration_patch('553', 'public.health_part(text)', array[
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
            or p.id in (select a.payment_id from public.payment_attempts a join told t on t.ref = a.tx_ref));$n$,
  $o$    select count(*) into n_b from public.payments p
     where p.status not in ('paid', 'refunded', 'partially_refunded', 'fee_shortfall')
       and (exists (select 1 from public.ops_payment_mismatches m where m.payment_id = p.id)
            or exists (select 1 from public.webhook_events w
                        where w.source = 'flutterwave' and w.received_at < v_now - interval '10 minutes'
                          and w.received_at > v_now - interval '14 days'
                          and w.payload->>'event' = 'charge.completed' and lower(w.payload->'data'->>'status') = 'successful'
                          and (w.payload->'data'->>'tx_ref' = p.tx_ref
                               or exists (select 1 from public.payment_attempts a where a.payment_id = p.id and a.tx_ref = w.payload->'data'->>'tx_ref'))));$o$]);

drop function public.admin_audit_noise_clean(uuid, text);
drop function public.admin_audit_noise();
drop function public.audit_noise_delete(integer);
drop function public.audit_noise_ids(integer);
drop function public.admin_reset_load_settings(text);
drop function public.watchdog_wave_note(uuid, text);
delete from public.price_changes where key in (select key from public.price_settings where grp = 'load');
delete from public.price_settings where grp = 'load';
alter table public.price_settings drop column low_minor;
drop index if exists public.webhook_events_source_idx;

notify pgrst, 'reload schema';
