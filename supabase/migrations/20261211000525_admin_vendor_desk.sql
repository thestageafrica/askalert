-- The admin vendor pages: one light list with counts per status, one summary for the top of a vendor's page, the vendor's
-- latest payments, leads, requests and bookings, internal notes, and the history of staff decisions.
-- Who sees what is as before: super admin, operations and support see identity and files, read only sees the profile and the list.
-- Earnings and payouts are for finance and the super admin only.
-- Down: supabase/rollbacks/20261211000525_admin_vendor_desk.down.sql

-- Jobs of one vendor were found by reading every booking.
create index if not exists bookings_vendor_profile_idx on public.bookings (vendor_profile_id, created_at desc);

create table public.vendor_notes (
  id uuid primary key default gen_random_uuid(),
  vendor_profile_id uuid not null references public.vendor_profiles(id) on delete cascade,
  author uuid references auth.users(id) on delete set null,
  body text not null check (char_length(btrim(body)) between 2 and 1000),
  created_at timestamptz not null default timezone('utc', now())
);
create index vendor_notes_vendor_idx on public.vendor_notes (vendor_profile_id, created_at desc);
alter table public.vendor_notes enable row level security;
revoke all on public.vendor_notes from anon, authenticated;
create policy vendor_notes_service on public.vendor_notes to service_role using (true) with check (true);

-- The newest copy of each document decides: none, valid, expiring (within 30 days) or expired.
create function public.vendor_documents_state(p_vendor uuid)
returns text language sql stable security definer set search_path = public as $$
  select case when count(*) = 0 then 'none' when bool_or(expires_at <= timezone('utc', now())) then 'expired'
              when bool_or(expires_at <= timezone('utc', now()) + interval '30 days') then 'expiring' else 'valid' end
    from (select distinct on (d.kind, coalesce(d.requirement_key, ''), coalesce(d.service_ref, '')) d.expires_at from public.vendor_documents d
           where d.vendor_profile_id = p_vendor and d.status in ('uploaded', 'scanning', 'scan_not_configured', 'clean')
           order by d.kind, coalesce(d.requirement_key, ''), coalesce(d.service_ref, ''), d.created_at desc) newest;
$$;
revoke all on function public.vendor_documents_state(uuid) from public, anon, authenticated;

-- One line of the list. The caller of this has checked the role.
create function public.admin_vendor_line(v public.vendor_profiles, p_sensitive boolean)
returns jsonb language sql stable security definer set search_path = public as $$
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
$$;
revoke all on function public.admin_vendor_line(public.vendor_profiles, boolean) from public, anon, authenticated;

-- The list, a page at a time, with the number in each status under the same search and filters.
create function public.admin_vendor_desk(p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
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
$$;

-- The top of one vendor's page, and the number on each tab.
create function public.admin_vendor_summary(p_vendor uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.vendor_profiles; v_card jsonb; v_out jsonb;
  v_sensitive boolean := public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']);
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'permission_denied' using errcode = '42501'; end if;
  select * into v from public.vendor_profiles where id = p_vendor;
  if v.id is null then raise exception 'no_profile' using errcode = 'P0002'; end if;
  v_card := public.vendor_card(v.id);
  v_out := public.admin_vendor_line(v, v_sensitive) || jsonb_build_object(
    'joined_at', v.created_at, 'tiers', to_jsonb(v.verification_tiers), 'reply_minutes', v_card -> 'reply_minutes',
    'quotes', (select count(distinct q.request_id)::int from public.quotes q where q.vendor_profile_id = v.id and q.status <> 'draft'),
    'quotes_won', (select count(distinct q.request_id)::int from public.quotes q where q.vendor_profile_id = v.id and q.status = 'accepted'),
    'counts', jsonb_build_object(
      'files', case when v_sensitive then (select count(*)::int from public.vendor_documents d where d.vendor_profile_id = v.id and d.status <> 'pending_upload') end,
      'photos', case when v_sensitive then (select count(*)::int from public.vendor_portfolio i where i.vendor_profile_id = v.id and i.removed_at is null and i.status not in ('pending', 'rejected')) end,
      'notes', case when v_sensitive then (select count(*)::int from public.vendor_notes n where n.vendor_profile_id = v.id) end,
      'payments', (select count(*)::int from public.payments p where p.vendor_profile_id = v.id),
      'leads', (select count(*)::int from public.vendor_leads l where l.vendor_profile_id = v.id),
      'requests', (select count(distinct q.request_id)::int from public.quotes q where q.vendor_profile_id = v.id and q.status <> 'draft'),
      'bookings', (select count(*)::int from public.bookings b where b.vendor_profile_id = v.id)));
  if public.has_admin_role(array['admin_super', 'admin_finance']) then
    v_out := v_out || jsonb_build_object('money', (select jsonb_build_object(
      'paid_out_minor', coalesce(sum(o.amount_minor) filter (where o.status = 'paid'), 0),
      'to_pay_minor', coalesce(sum(o.amount_minor) filter (where o.status in ('pending', 'processing', 'failed')), 0),
      'frozen', count(*) filter (where o.frozen and o.status <> 'paid'))
      from public.payouts o where o.vendor_profile_id = v.id));
  end if;
  return v_out;
end;
$$;

-- What a vendor was part of. Leads: every request sent to them. Requests: the ones they gave a price for.
create function public.admin_vendor_records(p_vendor uuid, p_kind text, p_limit integer default 5, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_limit int := greatest(1, least(coalesce(p_limit, 5), 50)); v_offset int := greatest(0, coalesce(p_offset, 0)); v_rows jsonb; v_total int;
begin
  if auth.uid() is null or not (public.is_admin() or (p_kind = 'payments' and public.has_admin_role(array['admin_finance']))) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_kind = 'payments' then
    select count(*) into v_total from public.payments where vendor_profile_id = p_vendor;
    select jsonb_agg(jsonb_build_object('id', x.id, 'code', coalesce(x.pay_number, public.admin_short_code(x.id)), 'title', x.purpose, 'status', x.status, 'at', x.created_at,
             'amount_minor', x.amount_minor + coalesce(x.processing_fee_minor, 0)) order by x.created_at desc) into v_rows
      from (select * from public.payments where vendor_profile_id = p_vendor order by created_at desc limit v_limit offset v_offset) x;
  elsif p_kind = 'leads' then
    select count(*) into v_total from public.vendor_leads where vendor_profile_id = p_vendor;
    select jsonb_agg(jsonb_build_object('id', r.id, 'code', public.request_reference(r.id, r.request_ref), 'title', coalesce(c.name, r.category_slug), 'status', x.status, 'at', x.created_at) order by x.created_at desc) into v_rows
      from (select * from public.vendor_leads where vendor_profile_id = p_vendor order by created_at desc limit v_limit offset v_offset) x
      join public.requests r on r.id = x.request_id left join public.categories c on c.slug = r.category_slug;
  elsif p_kind = 'requests' then
    select count(distinct request_id) into v_total from public.quotes where vendor_profile_id = p_vendor and status <> 'draft';
    select jsonb_agg(jsonb_build_object('id', r.id, 'code', public.request_reference(r.id, r.request_ref), 'title', coalesce(c.name, r.category_slug), 'status', r.lifecycle, 'at', x.at) order by x.at desc) into v_rows
      from (select request_id, max(created_at) as at from public.quotes where vendor_profile_id = p_vendor and status <> 'draft' group by request_id order by 2 desc limit v_limit offset v_offset) x
      join public.requests r on r.id = x.request_id left join public.categories c on c.slug = r.category_slug;
  elsif p_kind = 'bookings' then
    select count(*) into v_total from public.bookings where vendor_profile_id = p_vendor;
    select jsonb_agg(jsonb_build_object('id', x.id, 'code', coalesce(x.public_code, public.admin_short_code(x.id)), 'title', coalesce(c.name, r.category_slug, 'Booking'), 'status', coalesce(x.current_stage, x.status::text), 'at', x.created_at, 'amount_minor', x.total_minor) order by x.created_at desc) into v_rows
      from (select * from public.bookings where vendor_profile_id = p_vendor order by created_at desc limit v_limit offset v_offset) x
      left join public.missions m on m.id = x.mission_id left join public.requests r on r.id = m.request_id left join public.categories c on c.slug = r.category_slug;
  else
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  return jsonb_build_object('total', v_total, 'rows', coalesce(v_rows, '[]'::jsonb),
    'vendor', (select coalesce(nullif(btrim(business_name), ''), display_name) from public.vendor_profiles where id = p_vendor));
end;
$$;

-- Notes staff keep about a vendor, newest first, and what staff did to the profile. The vendor never sees either.
create function public.admin_vendor_notes(p_vendor uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  return jsonb_build_object(
    'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'at', n.created_at, 'by', public.admin_person_name(n.author)) order by n.created_at desc)
       from (select * from public.vendor_notes where vendor_profile_id = p_vendor order by created_at desc limit 100) n), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('action', a.action, 'at', a.created_at,
         'by', case when a.actor ~ '^[0-9a-f]{8}-[0-9a-f-]{27}$' then public.admin_person_name(a.actor::uuid) else 'AskAlert' end) order by a.created_at desc)
       from (select action, created_at, actor from public.audit_log where record_id = p_vendor and action <> 'staff_read' order by created_at desc limit 50) a), '[]'::jsonb));
end;
$$;

create function public.admin_add_vendor_note(p_vendor uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_body text := btrim(coalesce(p_body, '')); v_id uuid;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if char_length(v_body) not between 2 and 1000 then raise exception 'note_invalid' using errcode = '22023'; end if;
  if not exists (select 1 from public.vendor_profiles where id = p_vendor) then raise exception 'no_profile' using errcode = 'P0002'; end if;
  insert into public.vendor_notes (vendor_profile_id, author, body) values (p_vendor, auth.uid(), v_body) returning id into v_id;
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'vendor_note_added', 'vendor_notes', p_vendor, jsonb_build_object('note_id', v_id));
  return jsonb_build_object('id', v_id);
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['admin_vendor_desk(jsonb)', 'admin_vendor_summary(uuid)', 'admin_vendor_records(uuid, text, integer, integer)', 'admin_vendor_notes(uuid)', 'admin_add_vendor_note(uuid, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
