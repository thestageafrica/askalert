-- Prompt 62: catalog restructure.
-- Adds inspection columns (used by Prompt 63), archives car hire into Auto Services,
-- and records every vendor whose services were remapped. Rows are archived, never deleted.
-- Reverse with: select public.catalog_restructure_p62_down();

do $$
declare
  constraint_name text;
begin
  for constraint_name in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'categories'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%status%'
  loop
    execute format('alter table public.categories drop constraint %I', constraint_name);
  end loop;
end $$;

alter table public.categories
  add constraint categories_status_check
  check (status in ('draft', 'pilot', 'live', 'paused', 'archived'));

alter table public.categories
  add column if not exists redirect_slug text,
  add column if not exists catalog_vendor_requirements jsonb not null default '[]'::jsonb;

do $$
declare
  constraint_name text;
begin
  for constraint_name in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'services'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%dimension%'
      and pg_get_constraintdef(con.oid) not ilike '%pieces%'
  loop
    execute format('alter table public.services drop constraint %I', constraint_name);
  end loop;
end $$;

alter table public.services
  add constraint services_dimension_check
  check (dimension in (
    'guests', 'hours', 'nights', 'units', 'guards', 'items', 'pieces', 'sqm', 'none'
  ));

alter table public.services
  add column if not exists inspection_mode text not null default 'none',
  add column if not exists inspection_type text,
  add column if not exists inspection_fee_bounds jsonb not null default '[]'::jsonb,
  add column if not exists platform_share_pct_of_inspection integer not null default 20,
  add column if not exists platform_share_min_minor integer not null default 0,
  add column if not exists credit_policy text not null default 'full_fee',
  add column if not exists credit_valid_days integer not null default 14,
  add column if not exists quote_validity_hours integer not null default 48,
  add column if not exists itemized_quote_required boolean not null default false,
  add column if not exists warranty_days integer not null default 0,
  add column if not exists milestone_template jsonb not null default '[]'::jsonb,
  add column if not exists common_jobs jsonb not null default '[]'::jsonb,
  add column if not exists handover_check boolean not null default false,
  add column if not exists security_deposit boolean not null default false;

alter table public.services drop constraint if exists services_inspection_mode_check;
alter table public.services
  add constraint services_inspection_mode_check
  check (inspection_mode in ('none', 'optional', 'required'));

alter table public.services drop constraint if exists services_inspection_type_check;
alter table public.services
  add constraint services_inspection_type_check
  check (
    inspection_type is null
    or inspection_type in (
      'home_visit', 'workshop_diagnostic', 'site_measure', 'property_viewing', 'handover_check'
    )
  );

alter table public.services drop constraint if exists services_credit_policy_check;
alter table public.services
  add constraint services_credit_policy_check
  check (credit_policy in ('full_fee', 'none'));

alter table public.services drop constraint if exists services_platform_share_check;
alter table public.services
  add constraint services_platform_share_check
  check (platform_share_pct_of_inspection between 0 and 100);

create table if not exists public.catalog_restructure_log (
  id uuid primary key default gen_random_uuid(),
  migration_key text not null,
  vendor_profile_id uuid,
  from_category_slug text not null,
  from_service_slug text not null,
  to_category_slug text not null,
  to_service_slug text not null,
  vendor_service_id uuid,
  surviving_vendor_service_id uuid,
  rate_ids uuid[] not null default '{}',
  addon_ids uuid[] not null default '{}',
  notice text not null,
  payload jsonb not null default '{}'::jsonb,
  reversed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);

alter table public.catalog_restructure_log enable row level security;

drop policy if exists catalog_restructure_log_admin_read on public.catalog_restructure_log;
create policy catalog_restructure_log_admin_read on public.catalog_restructure_log
  for select to authenticated
  using (public.is_admin());

grant select on table public.catalog_restructure_log to authenticated;
grant select, insert, update on table public.catalog_restructure_log to service_role;

-- audit_log.record_id is uuid. The original publish trigger cast the id to text.
create or replace function public.catalog_version_publish_audit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.published_at is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.published_at is not distinct from new.published_at then
    return new;
  end if;
  if to_regclass('public.audit_log') is not null then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (
      coalesce(new.published_by, 'catalog'),
      'publish',
      'catalog_versions',
      new.id,
      jsonb_build_object(
        'version_number', new.version_number,
        'change_note', new.change_note,
        'published_at', new.published_at
      )
    );
  end if;
  return new;
end;
$$;

insert into public.catalog_versions (version_number, snapshot, published_by, published_at, change_note)
select
  2,
  jsonb_build_object(
    'structure', 'p62',
    'categories', jsonb_build_array(
      'home-care', 'tailoring', 'carpentry', 'auto-services', 'car-hire'
    )
  ),
  'migration',
  timezone('utc', now()),
  'Home care repairs, tailoring, carpentry, and Auto Services merge. Car hire is archived.'
where not exists (
  select 1 from public.catalog_versions
  where version_number = 2 and archived_at is null
);

-- Do not update requests.catalog_version_id. Open requests stay on the version they were created with.

create or replace function public.catalog_restructure_p62_down()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  restored integer := 0;
  row record;
begin
  for row in
    select *
    from public.catalog_restructure_log
    where migration_key = 'p62' and reversed_at is null
    order by created_at desc
  loop
    if row.payload->>'action' = 'merge' and row.vendor_service_id is not null then
      update public.vendor_rates
      set vendor_service_id = row.vendor_service_id
      where id = any(row.rate_ids);
      update public.vendor_addons
      set vendor_service_id = row.vendor_service_id
      where id = any(row.addon_ids);
      update public.vendor_services
      set status = coalesce(row.payload->>'previous_status', 'active'),
          archived_at = null
      where id = row.vendor_service_id;
    elsif row.payload->>'action' = 'retarget' and row.vendor_service_id is not null then
      update public.vendor_services
      set service_id = (row.payload->>'old_service_id')::uuid
      where id = row.vendor_service_id
        and row.payload->>'old_service_id' is not null;
    end if;
    update public.catalog_restructure_log
    set reversed_at = timezone('utc', now())
    where id = row.id;
    restored := restored + 1;
  end loop;

  update public.categories
  set status = 'draft', redirect_slug = null
  where slug in ('car-hire', 'car-hire-with-driver')
    and status = 'archived';

  return restored;
end;
$$;

-- Archive the old car-hire category when it exists. Aliases stay so old text still resolves in the app.
update public.categories
set status = 'archived',
    redirect_slug = 'auto-services'
where slug in ('car-hire', 'car-hire-with-driver')
  and status <> 'archived';

comment on function public.catalog_restructure_p62_down() is
  'Reverses Prompt 62 vendor service remaps recorded in catalog_restructure_log. Does not delete catalog rows.';

create or replace function public.catalog_restructure_p62_up()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  rule record;
  source_service uuid;
  target_service uuid;
  vendor_row record;
  survivor uuid;
  rate_ids uuid[];
  addon_ids uuid[];
  moved integer := 0;
  notice text;
begin
  for rule in
    select *
    from (
      values
        ('car-hire', 'hourly-with-driver', 'auto-services', 'car-rental-with-driver'),
        ('car-hire', 'daily-with-driver', 'auto-services', 'car-rental-with-driver'),
        ('car-hire', 'airport-transfer', 'auto-services', 'airport-transfer'),
        ('car-hire', 'wedding-car', 'auto-services', 'car-rental-with-driver'),
        ('car-hire-with-driver', 'hourly-with-driver', 'auto-services', 'car-rental-with-driver'),
        ('car-hire-with-driver', 'daily-with-driver', 'auto-services', 'car-rental-with-driver'),
        ('car-hire-with-driver', 'airport-transfer', 'auto-services', 'airport-transfer'),
        ('car-hire-with-driver', 'wedding-car', 'auto-services', 'car-rental-with-driver'),
        ('auto-services', 'mechanic', 'auto-services', 'engine-and-mechanical-repair'),
        ('auto-services', 'car-wash', 'auto-services', 'car-wash-and-detailing')
    ) as map(from_category, from_service, to_category, to_service)
  loop
    select s.id into source_service
    from public.services s
    join public.categories c on c.id = s.category_id
    where c.slug = rule.from_category and s.slug = rule.from_service
    limit 1;

    select s.id into target_service
    from public.services s
    join public.categories c on c.id = s.category_id
    where c.slug = rule.to_category and s.slug = rule.to_service
    limit 1;

    if source_service is null or target_service is null or source_service = target_service then
      continue;
    end if;

    for vendor_row in
      select *
      from public.vendor_services
      where service_id = source_service and status <> 'archived' and archived_at is null
    loop
      select id into survivor
      from public.vendor_services
      where vendor_profile_id = vendor_row.vendor_profile_id
        and service_id = target_service
        and status <> 'archived'
        and id <> vendor_row.id
      limit 1;

      select coalesce(array_agg(id), '{}') into rate_ids
      from public.vendor_rates
      where vendor_service_id = vendor_row.id and archived_at is null;

      select coalesce(array_agg(id), '{}') into addon_ids
      from public.vendor_addons
      where vendor_service_id = vendor_row.id and archived_at is null;

      notice := format(
        'AskAlert updated the catalog. %s is now %s under Auto Services. Your prices are unchanged. Open My Services to review.',
        rule.from_service,
        rule.to_service
      );

      if survivor is null then
        update public.vendor_services
        set service_id = target_service
        where id = vendor_row.id;

        insert into public.catalog_restructure_log (
          migration_key, vendor_profile_id, from_category_slug, from_service_slug,
          to_category_slug, to_service_slug, vendor_service_id, surviving_vendor_service_id,
          rate_ids, addon_ids, notice, payload
        ) values (
          'p62', vendor_row.vendor_profile_id, rule.from_category, rule.from_service,
          rule.to_category, rule.to_service, vendor_row.id, vendor_row.id,
          rate_ids, addon_ids, notice,
          jsonb_build_object(
            'action', 'retarget',
            'old_service_id', source_service,
            'new_service_id', target_service,
            'previous_status', vendor_row.status
          )
        );
      else
        update public.vendor_rates
        set vendor_service_id = survivor
        where vendor_service_id = vendor_row.id;
        update public.vendor_addons
        set vendor_service_id = survivor
        where vendor_service_id = vendor_row.id;
        update public.vendor_services
        set status = 'archived', archived_at = timezone('utc', now())
        where id = vendor_row.id;

        insert into public.catalog_restructure_log (
          migration_key, vendor_profile_id, from_category_slug, from_service_slug,
          to_category_slug, to_service_slug, vendor_service_id, surviving_vendor_service_id,
          rate_ids, addon_ids, notice, payload
        ) values (
          'p62', vendor_row.vendor_profile_id, rule.from_category, rule.from_service,
          rule.to_category, rule.to_service, vendor_row.id, survivor,
          rate_ids, addon_ids, notice,
          jsonb_build_object(
            'action', 'merge',
            'old_service_id', source_service,
            'new_service_id', target_service,
            'previous_status', vendor_row.status
          )
        );
      end if;

      moved := moved + 1;
    end loop;
  end loop;

  return moved;
end;
$$;

select public.catalog_restructure_p62_up();
