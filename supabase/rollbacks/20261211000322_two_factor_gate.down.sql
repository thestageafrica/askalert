do $$
declare
  t record;
begin
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    execute 'alter role authenticator reset pgrst.db_pre_request';
  end if;
  for t in select schemaname, tablename from pg_policies where policyname = 'second_step_required' loop
    execute format('drop policy second_step_required on %I.%I', t.schemaname, t.tablename);
  end loop;
end;
$$;
drop function if exists public.account_two_factor_notice(uuid, boolean);
drop function if exists public.mfa_throttle_begin(text);
drop function if exists public.request_second_step();
drop function if exists public.second_step_ok();
drop function if exists public.second_step_passed(uuid, uuid);
drop table if exists public.mfa_session_passes;
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
