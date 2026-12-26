-- Anonymous access: a signed-out visitor reads one table (site_pages) and calls the few functions listed in
-- tools/verify/security/anon-functions.allow. Everything else is taken away, including for objects made later.
-- What was there before is kept in anon_grant_backup so the rollback can give back exactly that.

create table if not exists public.anon_grant_backup (
  kind text not null check (kind in ('relation', 'column', 'sequence', 'function', 'default')),
  object text not null,
  grantee text not null check (grantee in ('anon', 'public')),
  privilege text not null,
  primary key (kind, object, grantee, privilege)
);
alter table public.anon_grant_backup enable row level security;
drop policy if exists anon_grant_backup_nobody on public.anon_grant_backup;
create policy anon_grant_backup_nobody on public.anon_grant_backup for all using (false) with check (false);
revoke all on public.anon_grant_backup from public, anon, authenticated;

create temporary table anon_now on commit drop as
  with who as (select 0::oid as oid, 'public'::text as name union all select oid, 'anon' from pg_roles where rolname = 'anon'),
  ours as (
    select c.* from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p', 'f', 'S')
       and c.relname <> 'anon_grant_backup'
       and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
  )
  select case when c.relkind = 'S' then 'sequence' else 'relation' end as kind, c.oid::regclass::text as object, w.name as grantee, lower(x.privilege_type) as privilege
    from ours c cross join lateral aclexplode(c.relacl) x join who w on w.oid = x.grantee
  union
  select 'column', c.oid::regclass::text || ' ' || quote_ident(a.attname), w.name, lower(x.privilege_type)
    from ours c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
   cross join lateral aclexplode(a.attacl) x join who w on w.oid = x.grantee
  union
  select 'function', p.oid::regprocedure::text, w.name, 'execute'
    from pg_proc p cross join lateral aclexplode(p.proacl) x join who w on w.oid = x.grantee
   where p.oid in ('public.catalog_get_version(integer)'::regprocedure, 'public.geo_get_version(integer)'::regprocedure)
  union
  select 'default', case d.defaclobjtype when 'r' then 'tables' else 'sequences' end, w.name, lower(x.privilege_type)
    from pg_default_acl d cross join lateral aclexplode(d.defaclacl) x join who w on w.oid = x.grantee
   where d.defaclnamespace = 'public'::regnamespace and d.defaclobjtype in ('r', 'S')
     and d.defaclrole = (select oid from pg_roles where rolname = current_user);

-- Only the first run records: a second run would see the tightened state.
insert into public.anon_grant_backup (kind, object, grantee, privilege)
  select kind, object, grantee, privilege from anon_now
   where not exists (select 1 from public.anon_grant_backup);

do $$
declare r record;
begin
  for r in
    select c.oid::regclass as rel, c.relkind from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p', 'f', 'S')
       and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
  loop
    execute format('revoke all on %s %s from public, anon', case when r.relkind = 'S' then 'sequence' else 'table' end, r.rel);
  end loop;
end $$;

-- Public pages (privacy, terms, contact, page header), read before sign-in.
grant select on public.site_pages to anon;

alter default privileges in schema public revoke all on tables from public, anon;
alter default privileges in schema public revoke all on sequences from public, anon;

-- Old catalogue and area versions: nothing signed out asks for them.
revoke execute on function public.catalog_get_version(integer), public.geo_get_version(integer) from public, anon;
grant execute on function public.catalog_get_version(integer), public.geo_get_version(integer) to authenticated, service_role;
