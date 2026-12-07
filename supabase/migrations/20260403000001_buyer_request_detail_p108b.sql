-- p108b: buyer_get_request_detail RPC
-- Returns a normalised object joining request_items → catalog for real service names
-- and areas table for real area name.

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
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select catalog_p80_current_version_id() into v_cat_ver_id;

  select
    jsonb_build_object(
      'id',             r.id,
      'request_ref',    r.request_ref,
      'status',         r.status::text,
      'lifecycle',      r.lifecycle::text,
      'created_at',     r.created_at,
      'category', jsonb_build_object(
        'slug', r.category_slug,
        'name', coalesce(
          c.name,
          initcap(replace(r.category_slug, '-', ' '))
        )
      ),
      'location', jsonb_build_object(
        'area_slug', r.area_slug,
        'area_name', coalesce(
          a.name,
          initcap(replace(coalesce(r.area_slug, ''), '-', ' '))
        )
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
                  from   jsonb_array_elements(coalesce(cat_doc.value->'services', '[]'::jsonb)) s(value)
                  where  s.value->>'slug' = ri.service_slug
                  limit  1
                ),
                initcap(replace(ri.service_slug, '-', ' '))
              ),
              'quantity', ri.quantity,
              'unit',     coalesce(
                (
                  select coalesce(
                    nullif(s.value->>'dimension_label', ''),
                    s.value->>'dimension',
                    'items'
                  )
                  from   jsonb_array_elements(coalesce(cat_doc.value->'services', '[]'::jsonb)) s(value)
                  where  s.value->>'slug' = ri.service_slug
                  limit  1
                ),
                'items'
              ),
              'notes',    ri.attributes->>'notes'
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
        r.need_payload->>'notes'
      )
    )
  into v_row
  from       requests   r
  left join  categories c on c.slug = r.category_slug
  left join  areas      a on a.slug = r.area_slug
  where  r.id              = p_request_id
  and    r.buyer_user_id   = v_uid;

  if v_row is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  return v_row;
end;
$$;

grant execute on function public.buyer_get_request_detail(uuid) to authenticated;
