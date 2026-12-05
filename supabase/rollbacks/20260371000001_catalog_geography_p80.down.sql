-- Rollback for 20260371000001_catalog_geography_p80.sql
--
-- Puts the database back as it was before Prompt 80:
--   * the p80 functions and tables are removed (drafts and geo versions are lost),
--   * catalog_versions rows written by Prompt 80 are archived, not deleted,
--   * buyer_create_request no longer sets requests.catalog_version_id,
--   * the browser write policies on the catalog and geography tables are put back.
--     WARNING: those policies let any browser write to the tables. Only run this rollback
--     if you must, and re-apply the migration as soon as you can.

-- Hide the p80 snapshots. They stay in the table for the record.
update public.catalog_versions
set archived_at = timezone('utc', now())
where snapshot ->> 'format' = 'p80' and archived_at is null;

-- Functions
drop function if exists public.admin_catalog_health();
drop function if exists public.admin_geo_rollback(integer, text);
drop function if exists public.admin_geo_publish(text);
drop function if exists public.geo_p80_publish(uuid, text);
drop function if exists public.admin_geo_save_draft(jsonb);
drop function if exists public.admin_geo_get_state();
drop function if exists public.admin_catalog_resolve_gap(uuid);
drop function if exists public.admin_catalog_rollback(integer, text);
drop function if exists public.admin_catalog_publish(text);
drop function if exists public.catalog_p80_publish(uuid, text);
drop function if exists public.admin_catalog_import_drafts(jsonb);
drop function if exists public.admin_catalog_save_draft(jsonb);
drop function if exists public.admin_catalog_get_state();
drop function if exists public.report_catalog_surface(text, integer, integer);
drop function if exists public.geo_get_published();
drop function if exists public.geo_get_version(integer);
drop function if exists public.geo_published_version();
drop function if exists public.catalog_get_published();
drop function if exists public.catalog_get_version(integer);
drop function if exists public.catalog_published_version();
drop function if exists public.geo_p80_validate_doc(jsonb);
drop function if exists public.catalog_p80_normalise_doc(jsonb);
drop function if exists public.catalog_p80_validate_doc(jsonb);

-- buyer_create_request: the Prompt 64 version, then drop the helper it used.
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
    request_ref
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
    v_ref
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

drop function if exists public.catalog_p80_current_version_id();

-- Tables
drop table if exists public.catalog_surface_reports;
drop table if exists public.geo_versions;
drop table if exists public.geo_drafts;
drop table if exists public.catalog_drafts;

-- Browser write policies, as they were.
create policy categories_anon_write on public.categories
  for all to anon, authenticated using (true) with check (true);
create policy category_versions_anon_write on public.category_versions
  for all to anon, authenticated using (true) with check (true);
create policy category_attributes_anon_write on public.category_attributes
  for all to anon, authenticated using (true) with check (true);
create policy vendor_requirements_anon_write on public.vendor_requirements
  for all to anon, authenticated using (true) with check (true);
create policy category_areas_anon_write on public.category_areas
  for all to anon, authenticated using (true) with check (true);
create policy areas_anon_write on public.areas
  for all to anon, authenticated using (true) with check (true);
create policy geo_nodes_admin_write on public.geo_nodes
  for all to anon, authenticated using (true) with check (true);
create policy category_types_phase1_anon_write on public.category_types
  for all to anon using (true) with check (true);
create policy services_phase1_anon_write on public.services
  for all to anon using (true) with check (true);
create policy service_types_phase1_anon_write on public.service_types
  for all to anon using (true) with check (true);
create policy catalog_attributes_phase1_anon_write on public.catalog_attributes
  for all to anon using (true) with check (true);
create policy catalog_aliases_phase1_anon_write on public.catalog_aliases
  for all to anon using (true) with check (true);
create policy catalog_versions_phase1_anon_write on public.catalog_versions
  for all to anon using (true) with check (true);

-- Quote and booking pinning
drop trigger if exists catalog_p80_pin_booking on public.bookings;
drop trigger if exists catalog_p80_pin_offer on public.offers;
drop function if exists public.catalog_p80_pin_booking();
drop function if exists public.catalog_p80_pin_offer();
drop index if exists public.bookings_catalog_version_id_idx;
alter table public.bookings drop column if exists catalog_version_id;
