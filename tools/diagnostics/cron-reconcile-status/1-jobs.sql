-- READ-ONLY. The reconcile jobs: name, schedule, whether active. (The command text is not selected.)
select jobid, jobname, schedule, active
  from cron.job
 where jobname in ('reconcile-stuck-payments', 'reconcile-processing-payments', 'askalert-process-refunds')
 order by jobname;
