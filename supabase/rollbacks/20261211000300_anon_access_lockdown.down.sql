-- Gives anon back exactly what 20261211000300 took, from the record it kept.
do $$
declare r record;
begin
  if to_regclass('public.anon_grant_backup') is null then
    return;
  end if;
  for r in select * from public.anon_grant_backup loop
    if r.kind = 'default' then
      execute format('alter default privileges in schema public grant %s on %s to %s', r.privilege, r.object, r.grantee);
    elsif r.kind = 'function' then
      if to_regprocedure(r.object) is not null then
        execute format('grant execute on function %s to %s', r.object, r.grantee);
      end if;
    elsif r.kind = 'column' then
      if to_regclass(split_part(r.object, ' ', 1)) is not null then
        execute format('grant %s (%s) on table %s to %s', r.privilege, split_part(r.object, ' ', 2), split_part(r.object, ' ', 1), r.grantee);
      end if;
    elsif to_regclass(r.object) is not null then
      execute format('grant %s on %s %s to %s', r.privilege, case when r.kind = 'sequence' then 'sequence' else 'table' end, r.object, r.grantee);
    end if;
  end loop;
end $$;

drop table if exists public.anon_grant_backup;
