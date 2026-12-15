-- =============================================================================
-- Beauty at home gets Barbing / Haircut: the service itself (published to the live catalog without
-- publishing anyone's unfinished drafts), its rules row (no inspection, like the other beauty
-- services) and its search words. Vendors see it in their service list and can price it; buyers can
-- pick it under Everyday, Bridal and Photoshoot; WhatsApp matches haircut, barber and barbing.
-- Down: supabase/rollbacks/20261211000055_barbing_service.down.sql
-- =============================================================================
insert into public.catalog_service_rules (category_slug, service_slug, inspection_type, regulated, required_documents)
values ('beauty-at-home', 'barbing', null, false, '[]'::jsonb)
on conflict (category_slug, service_slug) do nothing;

do $$
declare
  v_svc  jsonb := $svc${"slug":"barbing","name":"Barbing / Haircut","pricing_model":"flat","dimension":"items","default_bands":[{"dimMin":1,"dimMax":1,"basis":"total","priceMinor":500000,"currency":"NGN"}],"packages":[],"status":"active","sort":6,"allow_custom_bands":false,"requires_inspection":false,"default_lead_time_hours":6,"regulated":false,"required_documents":[],"aliases":[{"alias":"haircut","language":"en"},{"alias":"hair cut","language":"en"},{"alias":"barber","language":"en"},{"alias":"barbing","language":"pcm"},{"alias":"shape up","language":"en"},{"alias":"low cut","language":"en"}],"type_slugs":["bridal","everyday","photoshoot"],"attributes":[]}$svc$::jsonb;
  v_last public.catalog_versions;
  v_cat  jsonb;
  v_doc  jsonb;
begin
  select * into v_last from public.catalog_versions
   where snapshot->>'format' = 'p80' and published_at is not null and archived_at is null
   order by version_number desc limit 1;
  if not found then
    return;
  end if;
  select c into v_cat from jsonb_array_elements(v_last.snapshot->'categories') c
   where c->>'category_slug' = 'beauty-at-home';
  if v_cat is null or exists (select 1 from jsonb_array_elements(v_cat->'services') s where s->>'slug' = 'barbing') then
    return;
  end if;
  v_doc := public.catalog_p80_normalise_doc(
    jsonb_set(v_cat, '{services}', coalesce(v_cat->'services', '[]'::jsonb) || jsonb_build_array(v_svc)));
  if public.catalog_p80_validate_doc(v_doc) is not null then
    raise exception 'barbing service is not valid: %', public.catalog_p80_validate_doc(v_doc);
  end if;
  insert into public.catalog_drafts (category_slug, doc, updated_at)
  values ('beauty-at-home', v_doc, timezone('utc', now()))
  on conflict (category_slug) do update set doc = excluded.doc, updated_at = excluded.updated_at;
  insert into public.catalog_versions (version_number, snapshot, published_by, published_at, change_note)
  values ((select max(version_number) + 1 from public.catalog_versions),
          jsonb_set(v_last.snapshot, '{categories}', (
            select jsonb_agg(case when c->>'category_slug' = 'beauty-at-home' then v_doc else c end)
              from jsonb_array_elements(v_last.snapshot->'categories') c)),
          'migration', timezone('utc', now()), 'Add Barbing / Haircut');
end $$;
