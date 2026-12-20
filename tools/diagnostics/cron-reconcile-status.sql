-- READ-ONLY. Shows whether the payment reconcile jobs ran and whether process-jobs answered. No secret, address or
-- payload is selected: only names, times, statuses and counts. Run it in the Supabase SQL editor.

-- 1. The jobs and what they call (the command text holds no secret: it names call_edge_function and a path).
select jobid, jobname, schedule, active, command
  from cron.job
 where jobname in ('reconcile-stuck-payments', 'reconcile-processing-payments', 'askalert-process-refunds', 'askalert-process-jobs')
    or command like '%invoke_process_jobs_cron%'
 order by jobname;

-- 2. Is the one source filled in? (true / false only; the values are not shown)
select key,
       (value is not null and length(btrim(value)) > 0) as is_set
  from public.app_runtime_config
 where key in ('functions_base_url', 'functions_auth_bearer', 'functions_anon_key', 'cron_shared_secret')
 order by key;

-- 3. The last 20 runs of each reconcile job. status 'succeeded' means the SQL ran; it does not mean process-jobs answered.
select j.jobname, d.status, d.start_time, d.end_time - d.start_time as took,
       left(coalesce(d.return_message, ''), 80) as message
  from cron.job_run_details d
  join cron.job j on j.jobid = d.jobid
 where j.jobname in ('reconcile-stuck-payments', 'reconcile-processing-payments', 'askalert-process-refunds')
 order by d.start_time desc
 limit 60;

-- 4. Did the function answer? pg_net keeps the last responses: status code and time only, never the body.
select r.created, r.status_code, r.timed_out, left(coalesce(r.error_msg, ''), 80) as error
  from net._http_response r
 order by r.created desc
 limit 30;

-- 5. Payments the sweeper would look at right now (3 minutes to 24 hours old, waiting for money). Ids and status only.
select p.id as payment_id, p.purpose, p.status, p.amount_minor, p.created_at
  from public.payments p
 where p.status in ('pending', 'pending_payment', 'processing')
   and p.created_at <= now() - interval '3 minutes'
   and p.created_at >  now() - interval '24 hours'
 order by p.created_at;
