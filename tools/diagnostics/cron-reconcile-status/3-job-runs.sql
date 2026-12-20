-- READ-ONLY. The last runs of the reconcile jobs. status 'succeeded' means the SQL ran; it does not mean process-jobs answered.
select j.jobname, d.status, d.start_time, d.end_time - d.start_time as took
  from cron.job_run_details d
  join cron.job j on j.jobid = d.jobid
 where j.jobname in ('reconcile-stuck-payments', 'reconcile-processing-payments', 'askalert-process-refunds')
 order by d.start_time desc
 limit 60;
