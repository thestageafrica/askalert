-- Prompt 80: catalog and geography, one source of truth.
--
-- Canonical model (decision):
--   * catalog_versions holds each published catalog as one immutable snapshot
--     ({format:'p80', categories:[...]}). Every surface reads the newest one.
--   * catalog_drafts is the working copy admins edit (one row per category).
--   * geo_versions holds each published geography snapshot
--     ({nodes, redirects, category_activation}). geo_drafts is the working copy.
--   * The older normalised tables (services, category_types, catalog_aliases and so on) are
--     not read by any code. They are left in place and no longer writable from a browser.
--   * categories (name and status) is kept in step on publish, for the tables that point at it.
--
-- Rules: admins write only through the audited functions below. Super admin and operations
-- may save and publish. Every other admin may read. Nothing is deleted: rollback publishes a
-- new version, and a removed category is archived or set back to draft.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table if not exists public.catalog_drafts (
  category_slug text primary key
    check (category_slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  doc jsonb not null check (jsonb_typeof(doc) = 'object'),
  updated_by uuid,
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.geo_drafts (
  id boolean primary key default true check (id),
  doc jsonb not null check (jsonb_typeof(doc) = 'object'),
  updated_by uuid,
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.geo_versions (
  id uuid primary key default gen_random_uuid(),
  version_number integer not null unique check (version_number > 0),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  published_by uuid,
  published_at timestamptz not null default timezone('utc', now()),
  change_note text not null check (char_length(btrim(change_note)) > 0),
  created_at timestamptz not null default timezone('utc', now())
);

-- The version each surface last said it was showing. Used by the admin Catalog health page.
create table if not exists public.catalog_surface_reports (
  surface text primary key
    check (surface in ('web', 'app', 'vendor', 'whatsapp', 'matching')),
  catalog_version integer not null default 0 check (catalog_version >= 0),
  geo_version integer not null default 0 check (geo_version >= 0),
  reported_at timestamptz not null default timezone('utc', now())
);

alter table public.catalog_drafts enable row level security;
alter table public.geo_drafts enable row level security;
alter table public.geo_versions enable row level security;
alter table public.catalog_surface_reports enable row level security;

drop policy if exists catalog_drafts_admin_read on public.catalog_drafts;
create policy catalog_drafts_admin_read on public.catalog_drafts
  for select to authenticated using (public.is_admin());
drop policy if exists catalog_drafts_service_all on public.catalog_drafts;
create policy catalog_drafts_service_all on public.catalog_drafts
  for all to service_role using (true) with check (true);

drop policy if exists geo_drafts_admin_read on public.geo_drafts;
create policy geo_drafts_admin_read on public.geo_drafts
  for select to authenticated using (public.is_admin());
drop policy if exists geo_drafts_service_all on public.geo_drafts;
create policy geo_drafts_service_all on public.geo_drafts
  for all to service_role using (true) with check (true);

drop policy if exists geo_versions_admin_read on public.geo_versions;
create policy geo_versions_admin_read on public.geo_versions
  for select to authenticated using (public.is_admin());
drop policy if exists geo_versions_service_all on public.geo_versions;
create policy geo_versions_service_all on public.geo_versions
  for all to service_role using (true) with check (true);

drop policy if exists catalog_surface_reports_admin_read on public.catalog_surface_reports;
create policy catalog_surface_reports_admin_read on public.catalog_surface_reports
  for select to authenticated using (public.is_admin());
drop policy if exists catalog_surface_reports_service_all on public.catalog_surface_reports;
create policy catalog_surface_reports_service_all on public.catalog_surface_reports
  for all to service_role using (true) with check (true);

revoke all on table public.catalog_drafts from anon, authenticated;
revoke all on table public.geo_drafts from anon, authenticated;
revoke all on table public.geo_versions from anon, authenticated;
revoke all on table public.catalog_surface_reports from anon, authenticated;
grant select on table public.catalog_drafts to authenticated;
grant select on table public.geo_drafts to authenticated;
grant select on table public.geo_versions to authenticated;
grant select on table public.catalog_surface_reports to authenticated;
grant all on table public.catalog_drafts to service_role;
grant all on table public.geo_drafts to service_role;
grant all on table public.geo_versions to service_role;
grant all on table public.catalog_surface_reports to service_role;

-- ---------------------------------------------------------------------------
-- 2. Close the browser write holes on the catalog and geography tables.
--    Writes now go only through the audited functions in this file.
-- ---------------------------------------------------------------------------
drop policy if exists categories_anon_write on public.categories;
drop policy if exists category_versions_anon_write on public.category_versions;
drop policy if exists category_attributes_anon_write on public.category_attributes;
drop policy if exists vendor_requirements_anon_write on public.vendor_requirements;
drop policy if exists category_areas_anon_write on public.category_areas;
drop policy if exists areas_anon_write on public.areas;
drop policy if exists geo_nodes_admin_write on public.geo_nodes;
drop policy if exists category_types_phase1_anon_write on public.category_types;
drop policy if exists services_phase1_anon_write on public.services;
drop policy if exists service_types_phase1_anon_write on public.service_types;
drop policy if exists catalog_attributes_phase1_anon_write on public.catalog_attributes;
drop policy if exists catalog_aliases_phase1_anon_write on public.catalog_aliases;
drop policy if exists catalog_versions_phase1_anon_write on public.catalog_versions;

-- ---------------------------------------------------------------------------
-- 3. Validation helpers (internal)
-- ---------------------------------------------------------------------------
create or replace function public.catalog_p80_validate_doc(p_doc jsonb)
returns text
language plpgsql
immutable
as $$
declare
  v_status text;
begin
  if p_doc is null or jsonb_typeof(p_doc) <> 'object' then
    return 'invalid_category';
  end if;
  if octet_length(p_doc::text) > 400000 then
    return 'category_too_large';
  end if;
  if coalesce(p_doc ->> 'category_slug', '') !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' then
    return 'invalid_slug';
  end if;
  if char_length(btrim(coalesce(p_doc ->> 'category_name', ''))) = 0 then
    return 'name_required';
  end if;
  if jsonb_typeof(p_doc -> 'types') is distinct from 'array' or jsonb_array_length(p_doc -> 'types') = 0 then
    return 'types_required';
  end if;
  if jsonb_typeof(p_doc -> 'services') is distinct from 'array' or jsonb_array_length(p_doc -> 'services') = 0 then
    return 'services_required';
  end if;
  v_status := coalesce(p_doc ->> 'status', 'live');
  if v_status not in ('draft', 'pilot', 'live', 'active', 'paused', 'archived') then
    return 'invalid_status';
  end if;
  if v_status = 'archived' and coalesce(p_doc ->> 'redirect_slug', '') !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' then
    return 'redirect_required';
  end if;
  return null;
end;
$$;

create or replace function public.catalog_p80_normalise_doc(p_doc jsonb)
returns jsonb
language sql
immutable
as $$
  select jsonb_set(
    p_doc,
    '{status}',
    to_jsonb(case coalesce(p_doc ->> 'status', 'live') when 'active' then 'live' else coalesce(p_doc ->> 'status', 'live') end)
  );
$$;

create or replace function public.geo_p80_validate_doc(p_doc jsonb)
returns text
language plpgsql
immutable
as $$
declare
  v_nodes jsonb;
  v_count integer;
  v_distinct integer;
  v_orphans integer;
  v_bad integer;
begin
  if p_doc is null or jsonb_typeof(p_doc) <> 'object' then
    return 'invalid_geography';
  end if;
  if octet_length(p_doc::text) > 1500000 then
    return 'geography_too_large';
  end if;
  v_nodes := p_doc -> 'nodes';
  if jsonb_typeof(v_nodes) is distinct from 'array' then
    return 'nodes_required';
  end if;
  v_count := jsonb_array_length(v_nodes);
  if v_count = 0 or v_count > 6000 then
    return 'nodes_count_invalid';
  end if;

  select count(*) into v_bad
  from jsonb_array_elements(v_nodes) n
  where jsonb_typeof(n) <> 'object'
     or coalesce(n ->> 'id', '') = ''
     or coalesce(n ->> 'slug', '') !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
     or char_length(btrim(coalesce(n ->> 'name', ''))) = 0
     or coalesce(n ->> 'level', '') not in ('country', 'state', 'area', 'neighbourhood')
     or coalesce(n ->> 'status', 'active') not in ('draft', 'active', 'paused', 'archived');
  if v_bad > 0 then
    return 'node_invalid';
  end if;

  select count(distinct n ->> 'slug') into v_distinct from jsonb_array_elements(v_nodes) n;
  if v_distinct <> v_count then
    return 'duplicate_slug';
  end if;
  select count(distinct n ->> 'id') into v_distinct from jsonb_array_elements(v_nodes) n;
  if v_distinct <> v_count then
    return 'duplicate_id';
  end if;

  select count(*) into v_orphans
  from jsonb_array_elements(v_nodes) n
  where nullif(n ->> 'parentId', '') is not null
    and not exists (
      select 1 from jsonb_array_elements(v_nodes) p where p ->> 'id' = n ->> 'parentId'
    );
  if v_orphans > 0 then
    return 'missing_parent';
  end if;

  if p_doc ? 'redirects' and jsonb_typeof(p_doc -> 'redirects') <> 'array' then
    return 'redirects_invalid';
  end if;
  if p_doc ? 'category_activation' and jsonb_typeof(p_doc -> 'category_activation') <> 'object' then
    return 'activation_invalid';
  end if;
  return null;
end;
$$;

revoke all on function public.catalog_p80_validate_doc(jsonb) from public, anon, authenticated;
revoke all on function public.catalog_p80_normalise_doc(jsonb) from public, anon, authenticated;
revoke all on function public.geo_p80_validate_doc(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Public reads (what every surface calls)
-- ---------------------------------------------------------------------------
create or replace function public.catalog_published_version()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(max(version_number), 0)::integer
  from public.catalog_versions
  where archived_at is null
    and published_at is not null
    and snapshot ->> 'format' = 'p80';
$$;

create or replace function public.catalog_get_version(p_version integer)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'version', v.version_number,
    'published_at', v.published_at,
    'categories', v.snapshot -> 'categories'
  )
  from public.catalog_versions v
  where v.version_number = p_version
    and v.archived_at is null
    and v.published_at is not null
    and v.snapshot ->> 'format' = 'p80';
$$;

create or replace function public.catalog_get_published()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select public.catalog_get_version(public.catalog_published_version());
$$;

create or replace function public.catalog_p80_current_version_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select v.id
  from public.catalog_versions v
  where v.archived_at is null
    and v.published_at is not null
    and v.snapshot ->> 'format' = 'p80'
  order by v.version_number desc
  limit 1;
$$;

create or replace function public.geo_published_version()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(max(version_number), 0)::integer from public.geo_versions;
$$;

create or replace function public.geo_get_version(p_version integer)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'version', v.version_number,
    'published_at', v.published_at,
    'nodes', v.snapshot -> 'nodes',
    'redirects', coalesce(v.snapshot -> 'redirects', '[]'::jsonb),
    'category_activation', coalesce(v.snapshot -> 'category_activation', '{}'::jsonb)
  )
  from public.geo_versions v
  where v.version_number = p_version;
$$;

create or replace function public.geo_get_published()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select public.geo_get_version(public.geo_published_version());
$$;

revoke all on function public.catalog_published_version() from public;
revoke all on function public.catalog_get_version(integer) from public;
revoke all on function public.catalog_get_published() from public;
revoke all on function public.catalog_p80_current_version_id() from public;
revoke all on function public.geo_published_version() from public;
revoke all on function public.geo_get_version(integer) from public;
revoke all on function public.geo_get_published() from public;
grant execute on function public.catalog_published_version() to anon, authenticated, service_role;
grant execute on function public.catalog_get_version(integer) to anon, authenticated, service_role;
grant execute on function public.catalog_get_published() to anon, authenticated, service_role;
grant execute on function public.catalog_p80_current_version_id() to authenticated, service_role;
grant execute on function public.geo_published_version() to anon, authenticated, service_role;
grant execute on function public.geo_get_version(integer) to anon, authenticated, service_role;
grant execute on function public.geo_get_published() to anon, authenticated, service_role;

-- Surfaces say which versions they are showing. Values are clamped, and only five names are allowed.
create or replace function public.report_catalog_surface(
  p_surface text,
  p_catalog_version integer,
  p_geo_version integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_surface is null or p_surface not in ('web', 'app', 'vendor', 'whatsapp', 'matching') then
    raise exception 'invalid_surface' using errcode = '22023';
  end if;
  insert into public.catalog_surface_reports (surface, catalog_version, geo_version, reported_at)
  values (
    p_surface,
    least(greatest(coalesce(p_catalog_version, 0), 0), public.catalog_published_version()),
    least(greatest(coalesce(p_geo_version, 0), 0), public.geo_published_version()),
    timezone('utc', now())
  )
  on conflict (surface) do update
  set catalog_version = excluded.catalog_version,
      geo_version = excluded.geo_version,
      reported_at = excluded.reported_at;
end;
$$;

revoke all on function public.report_catalog_surface(text, integer, integer) from public;
grant execute on function public.report_catalog_surface(text, integer, integer) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Catalog admin functions
-- ---------------------------------------------------------------------------
create or replace function public.admin_catalog_get_state()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'published_version', public.catalog_published_version(),
    'drafts', coalesce(
      (select jsonb_agg(d.doc order by d.category_slug) from public.catalog_drafts d),
      '[]'::jsonb
    ),
    'versions', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'version', v.version_number,
            'published_at', v.published_at,
            'published_by', v.published_by,
            'change_note', v.change_note,
            'category_count', jsonb_array_length(v.snapshot -> 'categories')
          )
          order by v.version_number desc
        )
        from public.catalog_versions v
        where v.archived_at is null and v.snapshot ->> 'format' = 'p80'
      ),
      '[]'::jsonb
    ),
    'gaps', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', g.id,
            'term', g.term,
            'hit_count', g.hit_count,
            'last_seen_at', g.last_seen_at,
            'suggestions', g.suggestions
          )
          order by g.hit_count desc, g.last_seen_at desc
        )
        from (select * from public.catalog_gaps order by hit_count desc, last_seen_at desc limit 100) g
      ),
      '[]'::jsonb
    )
  );
end;
$$;

create or replace function public.admin_catalog_save_draft(p_doc jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_error text;
  v_doc jsonb;
  v_slug text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_error := public.catalog_p80_validate_doc(p_doc);
  if v_error is not null then
    raise exception '%', v_error using errcode = '22023';
  end if;
  v_doc := public.catalog_p80_normalise_doc(p_doc);
  v_slug := v_doc ->> 'category_slug';

  insert into public.catalog_drafts (category_slug, doc, updated_by, updated_at)
  values (v_slug, v_doc, auth.uid(), timezone('utc', now()))
  on conflict (category_slug) do update
  set doc = excluded.doc, updated_by = excluded.updated_by, updated_at = excluded.updated_at;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'catalog_draft_saved', 'catalog_drafts', null,
    jsonb_build_object('category', v_slug, 'status', v_doc ->> 'status'));

  return jsonb_build_object('saved', v_slug);
end;
$$;

create or replace function public.admin_catalog_import_drafts(p_docs jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_doc jsonb;
  v_error text;
  v_count integer := 0;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if jsonb_typeof(p_docs) is distinct from 'array' or jsonb_array_length(p_docs) = 0 then
    raise exception 'categories_required' using errcode = '22023';
  end if;
  if jsonb_array_length(p_docs) > 100 then
    raise exception 'too_many_categories' using errcode = '22023';
  end if;

  for v_doc in select value from jsonb_array_elements(p_docs) loop
    v_error := public.catalog_p80_validate_doc(v_doc);
    if v_error is not null then
      raise exception '%', v_error using errcode = '22023';
    end if;
  end loop;

  for v_doc in select value from jsonb_array_elements(p_docs) loop
    v_doc := public.catalog_p80_normalise_doc(v_doc);
    insert into public.catalog_drafts (category_slug, doc, updated_by, updated_at)
    values (v_doc ->> 'category_slug', v_doc, auth.uid(), timezone('utc', now()))
    on conflict (category_slug) do update
    set doc = excluded.doc, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
    v_count := v_count + 1;
  end loop;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'catalog_drafts_imported', 'catalog_drafts', null,
    jsonb_build_object('count', v_count));

  return jsonb_build_object('imported', v_count);
end;
$$;

-- Internal: publish whatever the drafts hold right now.
create or replace function public.catalog_p80_publish(p_actor uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_categories jsonb;
  v_version integer;
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtext('askalert_catalog_publish'));

  select coalesce(jsonb_agg(d.doc order by d.category_slug), '[]'::jsonb)
    into v_categories
  from public.catalog_drafts d
  where d.doc ->> 'status' <> 'draft';

  v_count := jsonb_array_length(v_categories);
  if v_count = 0 then
    raise exception 'nothing_to_publish' using errcode = '22023';
  end if;

  select coalesce(max(version_number), 0) + 1 into v_version from public.catalog_versions;

  insert into public.catalog_versions (version_number, snapshot, published_by, published_at, change_note)
  values (
    v_version,
    jsonb_build_object('format', 'p80', 'categories', v_categories),
    p_actor::text,
    timezone('utc', now()),
    btrim(p_note)
  );

  -- Keep the older categories table (name and status) in step for the tables that point at it.
  insert into public.categories (slug, name, icon, status)
  select c ->> 'category_slug', c ->> 'category_name', 'tag', c ->> 'status'
  from jsonb_array_elements(v_categories) c
  on conflict (slug) do update
  set name = excluded.name, status = excluded.status;

  update public.categories
  set status = 'draft'
  where slug in (select category_slug from public.catalog_drafts where doc ->> 'status' = 'draft')
    and status <> 'draft';

  return jsonb_build_object('version', v_version, 'categories', v_count);
end;
$$;

create or replace function public.admin_catalog_publish(p_change_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_change_note, ''))) = 0 then
    raise exception 'change_note_required' using errcode = '22023';
  end if;
  v_result := public.catalog_p80_publish(auth.uid(), p_change_note);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'catalog_published', 'catalog_versions', null,
    v_result || jsonb_build_object('change_note', btrim(p_change_note)));
  return v_result;
end;
$$;

-- Rollback publishes the old snapshot again as a new version. Nothing is deleted.
create or replace function public.admin_catalog_rollback(p_version integer, p_change_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_snapshot jsonb;
  v_doc jsonb;
  v_slugs text[];
  v_result jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  select snapshot into v_snapshot
  from public.catalog_versions
  where version_number = p_version
    and archived_at is null
    and published_at is not null
    and snapshot ->> 'format' = 'p80';
  if v_snapshot is null then
    raise exception 'version_not_found' using errcode = '22023';
  end if;

  select array_agg(c ->> 'category_slug') into v_slugs
  from jsonb_array_elements(v_snapshot -> 'categories') c;

  for v_doc in select value from jsonb_array_elements(v_snapshot -> 'categories') loop
    insert into public.catalog_drafts (category_slug, doc, updated_by, updated_at)
    values (v_doc ->> 'category_slug', v_doc, auth.uid(), timezone('utc', now()))
    on conflict (category_slug) do update
    set doc = excluded.doc, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  end loop;

  -- Categories that were added after that version go back to draft. They are kept, not deleted.
  update public.catalog_drafts
  set doc = jsonb_set(doc, '{status}', '"draft"'),
      updated_by = auth.uid(),
      updated_at = timezone('utc', now())
  where category_slug <> all (v_slugs)
    and doc ->> 'status' <> 'draft';

  v_result := public.catalog_p80_publish(
    auth.uid(),
    coalesce(nullif(btrim(coalesce(p_change_note, '')), ''), 'Rolled back to version ' || p_version)
  );
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'catalog_rolled_back', 'catalog_versions', null,
    v_result || jsonb_build_object('restored_from', p_version));
  return v_result || jsonb_build_object('restored_from', p_version);
end;
$$;

-- A gap is a search nobody could match. An admin adds an alias, then clears the gap.
create or replace function public.admin_catalog_resolve_gap(p_gap_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_term text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  delete from public.catalog_gaps where id = p_gap_id returning term into v_term;
  if v_term is not null then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'catalog_gap_resolved', 'catalog_gaps', p_gap_id,
      jsonb_build_object('term', v_term));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Geography admin functions
-- ---------------------------------------------------------------------------
create or replace function public.admin_geo_get_state()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'published_version', public.geo_published_version(),
    'draft', (select g.doc from public.geo_drafts g where g.id),
    'versions', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'version', v.version_number,
            'published_at', v.published_at,
            'published_by', v.published_by,
            'change_note', v.change_note,
            'node_count', jsonb_array_length(v.snapshot -> 'nodes')
          )
          order by v.version_number desc
        )
        from public.geo_versions v
      ),
      '[]'::jsonb
    )
  );
end;
$$;

create or replace function public.admin_geo_save_draft(p_doc jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_error text;
  v_doc jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  v_error := public.geo_p80_validate_doc(p_doc);
  if v_error is not null then
    raise exception '%', v_error using errcode = '22023';
  end if;
  v_doc := jsonb_build_object(
    'nodes', p_doc -> 'nodes',
    'redirects', coalesce(p_doc -> 'redirects', '[]'::jsonb),
    'category_activation', coalesce(p_doc -> 'category_activation', '{}'::jsonb)
  );

  insert into public.geo_drafts (id, doc, updated_by, updated_at)
  values (true, v_doc, auth.uid(), timezone('utc', now()))
  on conflict (id) do update
  set doc = excluded.doc, updated_by = excluded.updated_by, updated_at = excluded.updated_at;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'geo_draft_saved', 'geo_drafts', null,
    jsonb_build_object('node_count', jsonb_array_length(v_doc -> 'nodes')));

  return jsonb_build_object('saved', true, 'node_count', jsonb_array_length(v_doc -> 'nodes'));
end;
$$;

create or replace function public.geo_p80_publish(p_actor uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_doc jsonb;
  v_version integer;
begin
  perform pg_advisory_xact_lock(hashtext('askalert_geo_publish'));
  select doc into v_doc from public.geo_drafts where id;
  if v_doc is null then
    raise exception 'nothing_to_publish' using errcode = '22023';
  end if;
  select coalesce(max(version_number), 0) + 1 into v_version from public.geo_versions;
  insert into public.geo_versions (version_number, snapshot, published_by, change_note)
  values (v_version, v_doc, p_actor, btrim(p_note));
  return jsonb_build_object('version', v_version, 'nodes', jsonb_array_length(v_doc -> 'nodes'));
end;
$$;

create or replace function public.admin_geo_publish(p_change_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_change_note, ''))) = 0 then
    raise exception 'change_note_required' using errcode = '22023';
  end if;
  v_result := public.geo_p80_publish(auth.uid(), p_change_note);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'geo_published', 'geo_versions', null,
    v_result || jsonb_build_object('change_note', btrim(p_change_note)));
  return v_result;
end;
$$;

create or replace function public.admin_geo_rollback(p_version integer, p_change_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_snapshot jsonb;
  v_result jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select snapshot into v_snapshot from public.geo_versions where version_number = p_version;
  if v_snapshot is null then
    raise exception 'version_not_found' using errcode = '22023';
  end if;

  insert into public.geo_drafts (id, doc, updated_by, updated_at)
  values (true, v_snapshot, auth.uid(), timezone('utc', now()))
  on conflict (id) do update
  set doc = excluded.doc, updated_by = excluded.updated_by, updated_at = excluded.updated_at;

  v_result := public.geo_p80_publish(
    auth.uid(),
    coalesce(nullif(btrim(coalesce(p_change_note, '')), ''), 'Rolled back to version ' || p_version)
  );
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'geo_rolled_back', 'geo_versions', null,
    v_result || jsonb_build_object('restored_from', p_version));
  return v_result || jsonb_build_object('restored_from', p_version);
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Catalog health (admin)
-- ---------------------------------------------------------------------------
create or replace function public.admin_catalog_health()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_catalog integer := public.catalog_published_version();
  v_geo integer := public.geo_published_version();
  v_gate constant integer := 15;
begin
  if not public.is_admin() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'catalog_version', v_catalog,
    'geo_version', v_geo,
    'readiness_gate', v_gate,
    'surfaces', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'surface', r.surface,
            'catalog_version', r.catalog_version,
            'geo_version', r.geo_version,
            'reported_at', r.reported_at,
            'catalog_match', r.catalog_version = v_catalog,
            'geo_match', r.geo_version = v_geo
          )
          order by r.surface
        )
        from public.catalog_surface_reports r
      ),
      '[]'::jsonb
    ),
    'gap_count', (select count(*) from public.catalog_gaps),
    'live_categories', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'slug', c ->> 'category_slug',
            'name', c ->> 'category_name',
            'approved_vendors', (
              select count(*) from public.vendor_profiles vp
              where vp.status = 'approved' and (c ->> 'category_slug') = any (vp.category_slugs)
            ),
            'ready', (
              select count(*) from public.vendor_profiles vp
              where vp.status = 'approved' and (c ->> 'category_slug') = any (vp.category_slugs)
            ) >= v_gate
          )
          order by c ->> 'category_slug'
        )
        from public.catalog_versions v,
             jsonb_array_elements(v.snapshot -> 'categories') c
        where v.version_number = v_catalog
          and v.snapshot ->> 'format' = 'p80'
          and c ->> 'status' = 'live'
      ),
      '[]'::jsonb
    )
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Grants for the admin functions
-- ---------------------------------------------------------------------------
revoke all on function public.admin_catalog_get_state() from public, anon;
revoke all on function public.admin_catalog_save_draft(jsonb) from public, anon;
revoke all on function public.admin_catalog_import_drafts(jsonb) from public, anon;
revoke all on function public.catalog_p80_publish(uuid, text) from public, anon, authenticated;
revoke all on function public.admin_catalog_publish(text) from public, anon;
revoke all on function public.admin_catalog_rollback(integer, text) from public, anon;
revoke all on function public.admin_catalog_resolve_gap(uuid) from public, anon;
revoke all on function public.admin_geo_get_state() from public, anon;
revoke all on function public.admin_geo_save_draft(jsonb) from public, anon;
revoke all on function public.geo_p80_publish(uuid, text) from public, anon, authenticated;
revoke all on function public.admin_geo_publish(text) from public, anon;
revoke all on function public.admin_geo_rollback(integer, text) from public, anon;
revoke all on function public.admin_catalog_health() from public, anon;

grant execute on function public.admin_catalog_get_state() to authenticated;
grant execute on function public.admin_catalog_save_draft(jsonb) to authenticated;
grant execute on function public.admin_catalog_import_drafts(jsonb) to authenticated;
grant execute on function public.admin_catalog_publish(text) to authenticated;
grant execute on function public.admin_catalog_rollback(integer, text) to authenticated;
grant execute on function public.admin_catalog_resolve_gap(uuid) to authenticated;
grant execute on function public.admin_geo_get_state() to authenticated;
grant execute on function public.admin_geo_save_draft(jsonb) to authenticated;
grant execute on function public.admin_geo_publish(text) to authenticated;
grant execute on function public.admin_geo_rollback(integer, text) to authenticated;
grant execute on function public.admin_catalog_health() to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Pin the catalog version on new requests.
--    Same function as Prompt 64, plus requests.catalog_version_id.
-- ---------------------------------------------------------------------------
create or replace function public.buyer_create_request(
  p_category_slug text,
  p_area_slug text,
  p_need_payload jsonb default '{}'::jsonb,
  p_budget_min_minor integer default null,
  p_budget_max_minor integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_ref text;
  v_request_id uuid;
  v_mission_id uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_category_slug, ''))) = 0 then
    raise exception 'category_required' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_area_slug, ''))) = 0 then
    raise exception 'area_required' using errcode = '22023';
  end if;

  v_ref := 'ASK-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.requests (
    buyer_user_id,
    category_slug,
    area_slug,
    need_payload,
    budget_min_minor,
    budget_max_minor,
    currency,
    status,
    request_source,
    request_ref,
    catalog_version_id
  )
  values (
    v_uid,
    btrim(p_category_slug),
    btrim(p_area_slug),
    coalesce(p_need_payload, '{}'::jsonb),
    p_budget_min_minor,
    p_budget_max_minor,
    'NGN',
    'active',
    'web',
    v_ref,
    public.catalog_p80_current_version_id()
  )
  returning id into v_request_id;

  insert into public.missions (request_id, status, expires_at)
  values (v_request_id, 'SEARCHING', timezone('utc', now()) + interval '48 hours')
  returning id into v_mission_id;

  return jsonb_build_object(
    'request_id', v_request_id,
    'mission_id', v_mission_id,
    'request_ref', v_ref
  );
end;
$$;

revoke all on function public.buyer_create_request(text, text, jsonb, integer, integer) from public, anon;
grant execute on function public.buyer_create_request(text, text, jsonb, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Quotes (offers) and bookings keep the catalog version their request was made on.
--     Nothing in the catalog ever rewrites them, so they keep working after a rollback.
-- ---------------------------------------------------------------------------
alter table public.bookings
  add column if not exists catalog_version_id uuid references public.catalog_versions (id) on delete set null;

create index if not exists bookings_catalog_version_id_idx on public.bookings (catalog_version_id);

create or replace function public.catalog_p80_pin_offer()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.catalog_version_id is null then
    select r.catalog_version_id
      into new.catalog_version_id
    from public.missions m
    join public.requests r on r.id = m.request_id
    where m.id = new.mission_id;
  end if;
  return new;
end;
$$;

create or replace function public.catalog_p80_pin_booking()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.catalog_version_id is null then
    select o.catalog_version_id
      into new.catalog_version_id
    from public.offers o
    where o.id = new.offer_id;
  end if;
  return new;
end;
$$;

revoke all on function public.catalog_p80_pin_offer() from public, anon, authenticated;
revoke all on function public.catalog_p80_pin_booking() from public, anon, authenticated;

drop trigger if exists catalog_p80_pin_offer on public.offers;
create trigger catalog_p80_pin_offer
  before insert on public.offers
  for each row execute function public.catalog_p80_pin_offer();

drop trigger if exists catalog_p80_pin_booking on public.bookings;
create trigger catalog_p80_pin_booking
  before insert on public.bookings
  for each row execute function public.catalog_p80_pin_booking();
