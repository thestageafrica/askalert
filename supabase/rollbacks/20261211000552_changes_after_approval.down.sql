-- Rolls back 552. It also removes the list of changes vendors made after approval, who reviewed them, and which buyers were told that Export is open: turn export_open_buyer_notice off first and do not send again after a second apply.
drop trigger zz_vendor_change_note on public.vendor_profiles;
drop trigger vendor_profiles_area_limit on public.vendor_profiles;
CREATE OR REPLACE FUNCTION public.admin_vendor_line(v vendor_profiles, p_sensitive boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'id', v.id, 'user_id', v.user_id, 'name', coalesce(nullif(btrim(v.business_name), ''), v.display_name), 'person', v.display_name, 'code', v.public_code,
    'user_code', (select p.user_code from public.profiles p where p.id = v.user_id),
    'entity_type', v.entity_type, 'status', v.status, 'categories', to_jsonb(v.category_slugs), 'areas', to_jsonb(v.area_slugs),
    'avatar_url', (select a.approved_url from public.profile_avatars a where a.user_id = v.user_id and a.mode = 'vendor' and a.status = 'approved' order by coalesce(a.reviewed_at, a.updated_at) desc limit 1),
    'submitted_at', v.submitted_at,
    'waiting_since', case v.status::text when 'pending_review' then coalesce(v.review_requested_at, v.submitted_at) when 'needs_info' then v.reviewed_at end,
    'documents', case when p_sensitive then public.vendor_documents_state(v.id) end,
    'documents_missing', case when p_sensitive and v.status::text in ('pending_review', 'needs_info') then (select count(*)::int from unnest(public.vendor_requirements_met(v.id)) m where m like 'doc:%') end,
    'identity', case when p_sensitive then v.identity_check_status end,
    'checks_done', case when p_sensitive then (select count(*)::int from public.vendor_review_checks c where c.vendor_profile_id = v.id and c.check_key = any (r.keys)) end,
    'checks_needed', case when p_sensitive then cardinality(r.keys) end,
    'plan', public.person_plan(v.user_id, 'vendor') ->> 'name',
    'rating', public.vendor_rating(v.id),
    'jobs', (select count(*)::int from public.bookings b where b.vendor_profile_id = v.id and b.status = 'completed'),
    'last_active_at', greatest((select u.last_sign_in_at from auth.users u where u.id = v.user_id), (select max(d.last_used_at) from public.account_devices d where d.user_id = v.user_id)))
  from (select case when p_sensitive then public.vendor_review_required_checks(v.id) else '{}'::text[] end as keys) r;
$function$;

CREATE OR REPLACE FUNCTION public.admin_vendor_desk(p_filters jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_sensitive boolean := public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']);
  v_status text := coalesce(nullif(f ->> 'status', ''), 'all');
  v_sort text := coalesce(nullif(f ->> 'sort', ''), 'waiting');
  v_q text := nullif(left(btrim(coalesce(f ->> 'search', '')), 60), '');
  v_like text; v_key text;
  v_limit int := greatest(1, least(coalesce((f ->> 'limit')::int, 25), 50));
  v_offset int := greatest(0, coalesce((f ->> 'offset')::int, 0));
  v_waiting int := (nullif(f ->> 'waiting_days', ''))::int;
  v_ids uuid[]; v_counts jsonb;
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'permission_denied' using errcode = '42501'; end if;
  perform public.staff_read_record('vendor_list', null);
  v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_key := nullif(public.person_code_key(v_q), '');

  with hit as (
    select v.id, v.status::text as status, v.updated_at, v.submitted_at, coalesce(nullif(btrim(v.business_name), ''), v.display_name) as name,
           case v.status::text when 'pending_review' then coalesce(v.review_requested_at, v.submitted_at) when 'needs_info' then v.reviewed_at end as since
      from public.vendor_profiles v
     where v.status::text <> 'draft'
       and (nullif(f ->> 'type', '') is null or v.entity_type::text = f ->> 'type')
       and (nullif(f ->> 'category', '') is null or f ->> 'category' = any (v.category_slugs))
       and (nullif(f ->> 'area', '') is null or exists (select 1 from unnest(v.area_slugs) s where regexp_replace(s, '^.*:', '') = regexp_replace(f ->> 'area', '^.*:', '')))
       and (not v_sensitive or nullif(f ->> 'identity', '') is null or v.identity_check_status = f ->> 'identity')
       and (not v_sensitive or nullif(f ->> 'documents', '') is null or public.vendor_documents_state(v.id) = f ->> 'documents')
       and (v_q is null or v.business_name ilike v_like or v.display_name ilike v_like
            or (length(v_key) >= 4 and (public.person_code_key(v.public_code) like '%' || v_key || '%'
                or exists (select 1 from public.profiles p where p.id = v.user_id and public.person_code_key(p.user_code) like '%' || v_key || '%'))))
  ), kept as (
    select * from hit where v_waiting is null or since <= timezone('utc', now()) - make_interval(days => v_waiting)
  ), page as (
    select id, row_number() over (order by
        case when v_sort = 'waiting' then case status when 'pending_review' then 0 when 'needs_info' then 1 else 2 end end,
        case when v_sort = 'waiting' then since end asc nulls last,
        case when v_sort = 'name' then lower(name) end,
        case when v_sort = 'newest' then submitted_at end desc nulls last,
        updated_at desc, id) as n
      from kept where v_status = 'all' or status = v_status
  )
  select (select array_agg(id order by n) from page where n > v_offset and n <= v_offset + v_limit),
         (select jsonb_build_object('all', count(*), 'pending_review', count(*) filter (where status = 'pending_review'), 'needs_info', count(*) filter (where status = 'needs_info'),
             'approved', count(*) filter (where status = 'approved'), 'rejected', count(*) filter (where status = 'rejected'), 'suspended', count(*) filter (where status = 'suspended')) from kept)
    into v_ids, v_counts;

  return jsonb_build_object('counts', v_counts, 'total', coalesce((v_counts ->> v_status)::int, 0), 'can_see_sensitive', v_sensitive,
    'rows', coalesce((select jsonb_agg(public.admin_vendor_line(v, v_sensitive) order by i.n) from unnest(v_ids) with ordinality i(id, n) join public.vendor_profiles v on v.id = i.id), '[]'::jsonb));
end;
$function$;

drop function public.vendor_profile_change_note();
drop function public.vendor_area_limit();
drop function public.admin_vendor_changes(uuid);
drop function public.admin_review_vendor_change(uuid,timestamptz);
drop function public.admin_export_open_buyer_notice(integer);
drop function public.club_export_buyers_to_tell();
drop table public.vendor_profile_changes;
drop table public.club_export_buyer_notices;
delete from public.price_changes where key = 'vendor_max_service_areas';
delete from public.price_settings where key = 'vendor_max_service_areas';
delete from public.feature_switches where key = 'export_open_buyer_notice';
update public.club_settings set intro = 'Verified ' || intro where side = 'export' and intro like 'Nigerian suppliers and producers will list goods in bulk,%';
notify pgrst, 'reload schema';
