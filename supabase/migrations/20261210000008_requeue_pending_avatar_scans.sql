-- Re-queue pending avatar scans after process-jobs gained the process_avatar handler.
-- Jobs enqueued by 00007 may have been claimed before that deploy landed.
-- Down: supabase/rollbacks/20261210000008_requeue_pending_avatar_scans.down.sql

do $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select id
      from public.profile_avatars
     where status = 'pending_scan'
  loop
    perform public.enqueue_job(jsonb_build_object(
      'type',      'process_avatar',
      'avatar_id', r.id
    ));
    n := n + 1;
  end loop;

  begin
    perform public.invoke_process_jobs_cron();
  exception when others then
    null;
  end;

  raise notice 'requeued_pending_avatar_scans=%', n;
end;
$$;
