-- Takes migration 512 off. The request counts and the place ids vendors picked are deleted with their tables.
create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('512-down', p_sig, p_pairs);
$$;
select pg_temp.patch('public.admin_get_prospect(uuid)', array[
  $a$'google_place_id', p.google_place_id, 'place_outcome', p.place_outcome,$a$, $b$'google_place_id', p.google_place_id,$b$]);
drop function if exists public.admin_places_usage(), public.admin_save_found_place(text, text, text, text, text), public.places_check_input(uuid, uuid), public.places_vendor_pick(uuid, text),
  public.places_reserve(text, uuid), public.places_may(text);
alter table public.prospects drop column if exists place_outcome;
drop table if exists public.vendor_places, public.places_person_usage, public.places_usage;
delete from public.price_changes where key like 'places\_%';
delete from public.price_settings where grp = 'places';
delete from public.feature_switches where key in ('places_autocomplete_enabled', 'places_check_enabled', 'places_research_enabled');
notify pgrst, 'reload schema';
