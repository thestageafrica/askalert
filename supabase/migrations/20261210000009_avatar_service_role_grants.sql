-- Fix process-avatar 404 not_found: profile_avatars had RLS but no service_role
-- GRANT, so the edge-function client could not read or update rows (same class
-- of bug as payments in 20261208000003).
-- Down: supabase/rollbacks/20261210000009_avatar_service_role_grants.down.sql

grant select, insert, update on public.profile_avatars to service_role;

-- Re-queue rows still waiting so the next process-jobs tick can finish them.
do $$
declare
  r record;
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
  end loop;

  begin
    perform public.invoke_process_jobs_cron();
  exception when others then
    null;
  end;
end;
$$;
