-- p108d: backfill request_items from need_payload + extend buyer_get_request_detail
-- with type display name and server-generated title.

-- ---------------------------------------------------------------------------
-- 1. Backfill request_items for all requests that have none but need_payload
--    contains items (covers WhatsApp requests created before migration p81).
-- ---------------------------------------------------------------------------
do $$
declare
  v_count integer;
begin
  with source as (
    select
      r.id                                                      as request_id,
      e.value->>'serviceSlug'                                   as service_slug,
      greatest(1, least(1000, coalesce((e.value->>'quantity')::integer, 1))) as quantity,
      coalesce(e.value->'attributes', '{}'::jsonb)              as attributes,
      (e.ord - 1)::integer                                      as sort_order
    from public.requests r
    cross join lateral jsonb_array_elements(
      case
        when jsonb_typeof(r.need_payload->'structured'->'items') = 'array'
          then r.need_payload->'structured'->'items'
        when jsonb_typeof(r.need_payload->'items') = 'array'
          then r.need_payload->'items'
        else '[]'::jsonb
      end
    ) with ordinality as e(value, ord)
    where not exists (
      select 1 from public.request_items ri where ri.request_id = r.id
    )
    and e.value->>'serviceSlug' is not null
    and e.value->>'serviceSlug' <> ''
  ),
  inserted as (
    insert into public.request_items (request_id, service_slug, quantity, attributes, sort_order)
    select request_id, service_slug, quantity, attributes, sort_order
    from source
    on conflict do nothing
    returning request_id
  )
  select count(*) into v_count from inserted;

  raise notice 'p108d: backfilled request_items for % requests from need_payload', v_count;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Updated buyer_get_request_detail: add type {slug,name}, server-generated
--    title, and fall back to slug-to-title for type when catalog absent.
-- ---------------------------------------------------------------------------
create or replace function public.buyer_get_request_detail(p_request_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid        uuid := auth.uid();
  v_cat_ver_id uuid;
  v_row        jsonb;
  v_services   jsonb;
  v_type_slug  text;
  v_type_name  text;
  v_title      text;
  v_svc_count  integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select catalog_p80_current_version_id() into v_cat_ver_id;

  -- Build services array and derive type info in one pass over requests + catalog.
  -- NOTE: INTO v_type_slug, v_row maps column-1 → type slug, column-2 → full object.
  select
    coalesce(
      r.need_payload->'structured'->>'typeSlug',
      r.need_payload->>'typeSlug'
    ),
    jsonb_build_object(
      'id',             r.id,
      'request_ref',    r.request_ref,
      'status',         r.status::text,
      'lifecycle',      r.lifecycle::text,
      'created_at',     r.created_at,
      'category', jsonb_build_object(
        'slug', r.category_slug,
        'name', coalesce(c.name, initcap(replace(r.category_slug, '-', ' ')))
      ),
      'location', jsonb_build_object(
        'area_slug', r.area_slug,
        'area_name', coalesce(a.name, initcap(replace(coalesce(r.area_slug,''), '-', ' ')))
      ),
      'budget_min_minor', r.budget_min_minor,
      'budget_max_minor', r.budget_max_minor,
      'currency',         coalesce(r.currency, 'NGN'),
      'services', coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'slug',     ri.service_slug,
              'name',     coalesce(
                (
                  select s.value->>'name'
                  from   jsonb_array_elements(coalesce(cat_doc.value->'services','[]'::jsonb)) s(value)
                  where  s.value->>'slug' = ri.service_slug
                  limit  1
                ),
                initcap(replace(ri.service_slug, '-', ' '))
              ),
              'quantity', ri.quantity,
              'unit',     coalesce(
                (
                  select coalesce(
                    nullif(s.value->>'dimension_label',''),
                    s.value->>'dimension',
                    'items'
                  )
                  from   jsonb_array_elements(coalesce(cat_doc.value->'services','[]'::jsonb)) s(value)
                  where  s.value->>'slug' = ri.service_slug
                  limit  1
                ),
                'items'
              ),
              'notes', ri.attributes->>'notes'
            )
            order by ri.sort_order, ri.created_at
          )
          from request_items ri,
               lateral (
                 select e.value
                 from   catalog_versions cv
                 cross  join lateral jsonb_array_elements(
                          coalesce(cv.snapshot->'categories', '[]'::jsonb)
                        ) e(value)
                 where  cv.id = v_cat_ver_id
                 and    e.value->>'category_slug' = r.category_slug
                 limit  1
               ) as cat_doc(value)
          where ri.request_id = r.id
        ),
        '[]'::jsonb
      ),
      'start_date', coalesce(
        r.need_payload->'structured'->>'startDate',
        r.need_payload->>'startDate'
      ),
      'start_time', coalesce(
        r.need_payload->'structured'->>'startTime',
        r.need_payload->>'startTime'
      ),
      'notes', coalesce(
        r.need_payload->'answers'->>'notes',
        r.need_payload->'structured'->>'notes',
        r.need_payload->>'notes'
      )
    )
  into v_type_slug, v_row
  from       requests   r
  left join  categories c on c.slug = r.category_slug
  left join  areas      a on a.slug = r.area_slug
  where  r.id              = p_request_id
  and    r.buyer_user_id   = v_uid;

  if v_row is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  -- Resolve type display name from catalog snapshot.
  if v_type_slug is not null and v_type_slug <> '' then
    select t.value->>'name'
    into   v_type_name
    from   catalog_versions cv
    cross  join lateral jsonb_array_elements(coalesce(cv.snapshot->'categories','[]'::jsonb)) cat(value)
    cross  join lateral jsonb_array_elements(coalesce(cat.value->'types','[]'::jsonb)) t(value)
    where  cv.id = v_cat_ver_id
    and    cat.value->>'category_slug' = v_row->'category'->>'slug'
    and    t.value->>'slug' = v_type_slug
    limit  1;

    v_row := jsonb_set(v_row, '{type}', jsonb_build_object(
      'slug', v_type_slug,
      'name', coalesce(v_type_name, initcap(replace(v_type_slug, '-', ' ')))
    ));
  end if;

  -- Generate server-side title from resolved service names.
  v_services  := coalesce(v_row->'services', '[]'::jsonb);
  v_svc_count := jsonb_array_length(v_services);

  v_title := case
    when v_svc_count = 0 then 'Service not specified'
    when v_svc_count = 1 then
      (v_services->0->>'name') ||
      case
        when (v_services->0->>'quantity')::integer > 1
          then ', ' || (v_services->0->>'quantity') || ' ' ||
               coalesce(nullif(v_services->0->>'unit','items'), 'items')
        else ''
      end
    else
      (v_services->0->>'name') || ' and ' || (v_svc_count - 1)::text || ' more'
  end;

  v_row := v_row || jsonb_build_object('title', v_title);

  return v_row;
end;
$$;

grant execute on function public.buyer_get_request_detail(uuid) to authenticated;
