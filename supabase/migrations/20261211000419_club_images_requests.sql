-- Pictures for the Ivy Club, in one private place: product requests, products, shipments, reviews and claims. Each is scanned and
-- drawn again (1600 px, 400 px small copy) by the photo job before anyone but its sender or staff can open it. A product request
-- can carry pictures and a link; the link is for staff only. Down: supabase/rollbacks/20261211000419_club_images_requests.down.sql

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label, app_reads, buckets) values
  ('club_image_mb', 5, 1, 20, 'club', 'mb', 'Largest Ivy Club picture', true, '{club-media}'),
  ('club_request_images', 3, 0, 10, 'club', 'count', 'Pictures on one product request', true, null),
  ('club_review_images', 3, 0, 10, 'club', 'count', 'Pictures on one member review', true, null),
  ('club_claim_images', 3, 0, 10, 'club', 'count', 'Pictures on one claim', true, null),
  ('club_product_images', 10, 1, 30, 'club', 'count', 'Pictures on one product or shipment', false, null),
  ('club_images_per_hour', 20, 1, 200, 'club', 'count', 'Pictures one member can add in an hour', false, null),
  ('club_requests_per_day', 5, 1, 50, 'club', 'count', 'Product requests one member can send in a day', false, null)
on conflict (key) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('club-media', 'club-media', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create table public.club_images (
  id uuid primary key default gen_random_uuid(),
  owner_kind text not null check (owner_kind in ('request', 'product', 'batch', 'review', 'claim')),
  owner_id uuid not null,
  uploaded_by uuid not null,
  storage_path text not null unique,
  thumb_path text,
  alt text not null default '' check (length(alt) <= 200),
  position integer not null default 0,
  is_cover boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'scanning', 'clean', 'rejected', 'not_scanned', 'review')),
  -- A code, never text from the picture.
  reason text check (reason is null or reason ~ '^[a-z_]{1,40}$'),
  created_at timestamptz not null default timezone('utc', now()),
  removed_at timestamptz,
  purged_at timestamptz
);
create index club_images_owner_idx on public.club_images (owner_kind, owner_id, position) where removed_at is null;
create index club_images_uploader_idx on public.club_images (uploaded_by, created_at desc);
alter table public.club_images enable row level security;
revoke all on public.club_images from anon, authenticated;
grant select, insert, update, delete on public.club_images to service_role;
create policy club_images_service on public.club_images to service_role using (true) with check (true);

-- Who may add, order and remove: staff for products and shipments, the member for their own request, review or claim.
create function public.club_image_owner(p_kind text, p_owner uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then return false; end if;
  return case p_kind
    when 'product' then public.has_admin_role(array['admin_super', 'admin_operations']) and exists (select 1 from public.club_products where id = p_owner)
    when 'batch' then public.has_admin_role(array['admin_super', 'admin_operations']) and exists (select 1 from public.club_batches where id = p_owner)
    when 'request' then public.club_visible(auth.uid()) and exists (select 1 from public.club_product_requests where id = p_owner and user_id = auth.uid())
    when 'claim' then public.club_visible(auth.uid()) and exists (select 1 from public.club_claims c join public.club_orders o on o.id = c.order_id
                                                                   where c.id = p_owner and c.status = 'open' and o.user_id = auth.uid())
    else false end;
end;
$$;
revoke all on function public.club_image_owner(text, uuid) from public, anon, authenticated;

create function public.club_image_start(p_kind text, p_owner uuid, p_content_type text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ext text := case p_content_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp' end;
  v_id uuid := gen_random_uuid(); v_path text; v_staff boolean := p_kind in ('product', 'batch'); v_have integer;
begin
  if not public.club_image_owner(p_kind, p_owner) then raise exception 'not_authorised' using errcode = '42501'; end if;
  if v_ext is null then raise exception 'photo_type' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('club_image:' || p_owner::text));
  if not v_staff and (select count(*) from public.club_images where uploaded_by = auth.uid() and created_at > timezone('utc', now()) - interval '1 hour')
     >= public.usage_setting('club_images_per_hour', 20) then
    raise exception 'photo_rate_limited' using errcode = 'P0001';
  end if;
  -- An upload that never finished stops counting after ten minutes.
  select count(*) into v_have from public.club_images where owner_kind = p_kind and owner_id = p_owner and removed_at is null and status <> 'rejected'
     and (status <> 'pending' or created_at > timezone('utc', now()) - interval '10 minutes');
  if v_have >= public.usage_setting(case when v_staff then 'club_product_images' else 'club_' || p_kind || '_images' end, 3) then
    raise exception 'photo_limit' using errcode = '22023';
  end if;
  v_path := p_kind || '/' || v_id::text || '.' || v_ext;
  insert into public.club_images (id, owner_kind, owner_id, uploaded_by, storage_path, position, is_cover)
  values (v_id, p_kind, p_owner, auth.uid(), v_path,
    coalesce((select max(position) + 1 from public.club_images where owner_kind = p_kind and owner_id = p_owner and removed_at is null), 0),
    not exists (select 1 from public.club_images where owner_kind = p_kind and owner_id = p_owner and removed_at is null and is_cover));
  return jsonb_build_object('image_id', v_id, 'path', v_path);
end;
$$;
revoke all on function public.club_image_start(text, uuid, text) from public, anon;
grant execute on function public.club_image_start(text, uuid, text) to authenticated;

create function public.club_image_submit(p_image uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.club_images; o storage.objects; v_scanner boolean := public.vendor_scanner_configured();
begin
  select * into i from public.club_images where id = p_image and removed_at is null for update;
  if i.id is null or auth.uid() is null or i.uploaded_by <> auth.uid() then raise exception 'not_authorised' using errcode = '42501'; end if;
  if i.status <> 'pending' then return jsonb_build_object('ok', true, 'status', i.status); end if;
  select * into o from storage.objects where bucket_id = 'club-media' and name = i.storage_path;
  if o.id is null then raise exception 'photo_missing_file' using errcode = '22023'; end if;
  if coalesce((o.metadata ->> 'size')::bigint, 0) > public.usage_setting('club_image_mb', 5)::bigint * 1048576 then
    update public.club_images set status = 'rejected', reason = 'too_large' where id = i.id;
    return jsonb_build_object('ok', false, 'status', 'rejected', 'reason', 'too_large');
  end if;
  update public.club_images set status = case when v_scanner then 'scanning' else 'not_scanned' end where id = i.id;
  if v_scanner then
    -- The job for dispute, chat and request photos also handles these.
    perform public.enqueue_job(jsonb_build_object('type', 'scan_case_photo', 'photo_id', i.id));
  end if;
  return jsonb_build_object('ok', true, 'status', case when v_scanner then 'scanning' else 'not_scanned' end);
end;
$$;
revoke all on function public.club_image_submit(uuid) from public, anon;
grant execute on function public.club_image_submit(uuid) to authenticated;

create function public.club_image_remove(p_image uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.club_images;
begin
  select * into i from public.club_images where id = p_image and removed_at is null for update;
  if i.id is null or not public.club_image_owner(i.owner_kind, i.owner_id) then raise exception 'not_authorised' using errcode = '42501'; end if;
  update public.club_images set removed_at = timezone('utc', now()), is_cover = false where id = i.id;
  if i.is_cover then
    update public.club_images set is_cover = true where id = (select id from public.club_images
      where owner_kind = i.owner_kind and owner_id = i.owner_id and removed_at is null and status <> 'rejected' order by position, created_at limit 1);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.club_image_remove(uuid) from public, anon;
grant execute on function public.club_image_remove(uuid) to authenticated;

-- Staff: the order, the cover and the alternative text of one product or shipment, saved together.
create function public.admin_arrange_club_images(p_kind text, p_owner uuid, p_images jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; v_cover uuid;
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  if p_kind not in ('product', 'batch') or jsonb_typeof(p_images) is distinct from 'array' then raise exception 'images_invalid' using errcode = '22023'; end if;
  for r in select x.value as v, x.ordinality as n from jsonb_array_elements(p_images) with ordinality x loop
    update public.club_images set position = r.n - 1, alt = left(btrim(coalesce(r.v ->> 'alt', '')), 200)
     where id = (r.v ->> 'id')::uuid and owner_kind = p_kind and owner_id = p_owner and removed_at is null;
    if not found then raise exception 'images_invalid' using errcode = '22023'; end if;
    if coalesce((r.v ->> 'cover')::boolean, false) then v_cover := (r.v ->> 'id')::uuid; end if;
  end loop;
  if v_cover is not null then
    update public.club_images set is_cover = id = v_cover where owner_kind = p_kind and owner_id = p_owner and removed_at is null;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_images_arranged', 'club_images', p_owner, jsonb_build_object('kind', p_kind, 'count', jsonb_array_length(p_images)));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_arrange_club_images(text, uuid, jsonb) from public, anon;
grant execute on function public.admin_arrange_club_images(text, uuid, jsonb) to authenticated;

-- Cover first, then the chosen order. p_all also gives the ones still being checked, for their sender and for staff.
create function public.club_images_json(p_kind text, p_owner uuid, p_all boolean default false)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'path', case when i.status <> 'rejected' then i.storage_path end, 'thumb', coalesce(i.thumb_path, case when i.status <> 'rejected' then i.storage_path end),
      'alt', i.alt, 'cover', i.is_cover, 'status', i.status, 'reason', case when p_all then i.reason end) order by i.is_cover desc, i.position, i.created_at), '[]'::jsonb)
    from public.club_images i
   where i.owner_kind = p_kind and i.owner_id = p_owner and i.removed_at is null and (i.status = 'clean' or (p_all and i.status <> 'pending'));
$$;
revoke all on function public.club_images_json(text, uuid, boolean) from public, anon, authenticated;

create function public.can_upload_club_file(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from public.club_images i
    where i.storage_path = p_name and i.status = 'pending' and i.removed_at is null and i.uploaded_by = auth.uid());
$$;
revoke all on function public.can_upload_club_file(text) from public, anon;
grant execute on function public.can_upload_club_file(text) to authenticated, service_role;

-- A product or shipment picture is for members once it is checked and the product is published. A request or claim picture is
-- for its member and staff.
create function public.club_image_visible(i public.club_images)
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or i.removed_at is not null or i.status in ('pending', 'rejected') then return false; end if;
  if i.uploaded_by = auth.uid() or public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then return true; end if;
  return i.status = 'clean' and public.club_visible(auth.uid()) and case i.owner_kind
    when 'product' then exists (select 1 from public.club_products p where p.id = i.owner_id and p.published)
    when 'batch' then exists (select 1 from public.club_batches b join public.club_products p on p.id = b.product_id where b.id = i.owner_id and p.published and b.state <> 'DRAFT')
    else false end;
end;
$$;
revoke all on function public.club_image_visible(public.club_images) from public, anon, authenticated;

create function public.can_view_club_file(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.club_images i where (i.storage_path = p_name or i.thumb_path = p_name) and public.club_image_visible(i));
$$;
revoke all on function public.can_view_club_file(text) from public, anon;
grant execute on function public.can_view_club_file(text) to authenticated, service_role;
create policy club_media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'club-media' and public.can_upload_club_file(name));
create policy club_media_select on storage.objects for select to authenticated
  using (bucket_id = 'club-media' and public.can_view_club_file(name));

-- The photo job's answer. A review picture with a QR code, or one nobody could check for a QR code, waits for staff.
create function public.record_club_image_check(p_id uuid, p_status text, p_qr boolean default null, p_text_flagged boolean default null)
returns text language plpgsql security definer set search_path = public as $$
declare i public.club_images; v_reason text; v_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then raise exception 'permission_denied' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('clean', 'rejected', 'not_scanned') then raise exception 'invalid_status' using errcode = '22023'; end if;
  select * into i from public.club_images where id = p_id and status in ('scanning', 'not_scanned') for update;
  if i.id is null then return 'skipped'; end if;
  v_reason := case when p_status = 'rejected' then 'unsafe_file' when p_status = 'not_scanned' then 'not_scanned'
    when i.owner_kind <> 'review' then null when p_qr then 'qr' when p_qr is null then 'qr_not_checked'
    when public.feature_on('chat_image_text_check') and p_text_flagged is distinct from false then 'text' end;
  v_status := case when p_status = 'clean' and v_reason is not null then 'review' else p_status end;
  update public.club_images set status = v_status, reason = v_reason where id = p_id;
  return v_status;
end;
$$;
revoke all on function public.record_club_image_check(uuid, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.record_club_image_check(uuid, text, boolean, boolean) to service_role;

-- The shared photo job saves a small copy through this function; it now knows club pictures too.
do $do$
declare v_def text := replace(pg_get_functiondef('public.record_photo_thumb(uuid,text)'::regprocedure), chr(13), '');
begin
  if position('  update public.message_media set thumbnail_path = p_path' in v_def) = 0 then raise exception 'record_photo_thumb did not match'; end if;
  execute replace(v_def, '  update public.message_media set thumbnail_path = p_path', $x$  update public.club_images set thumb_path = p_path
   where id = p_id and removed_at is null and p_path = regexp_replace(storage_path, '\.[a-z0-9]+$', '_small.jpg', 'i');
  if found then return true; end if;
  update public.message_media set thumbnail_path = p_path$x$);
end $do$;

-- Send one again to the scanner, or decide one that waits. A file nobody scanned cannot be approved.
create function public.admin_club_image_decide(p_image uuid, p_decision text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.club_images;
begin
  perform public.club_staff(array['admin_super', 'admin_operations']);
  select * into i from public.club_images where id = p_image and removed_at is null for update;
  if p_decision = 'rescan' and i.status = 'not_scanned' then
    if not public.vendor_scanner_configured() then raise exception 'scanner_off' using errcode = '22023'; end if;
    update public.club_images set status = 'scanning', reason = null where id = i.id;
    perform public.enqueue_job(jsonb_build_object('type', 'scan_case_photo', 'photo_id', i.id));
  elsif p_decision in ('approve', 'refuse') and i.status = 'review' then
    update public.club_images set status = case p_decision when 'approve' then 'clean' else 'rejected' end, reason = case when p_decision = 'refuse' then 'contact_details' end where id = i.id;
  else
    raise exception 'already_decided' using errcode = '22023';
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_image_decided', 'club_images', i.id, jsonb_build_object('decision', p_decision));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_club_image_decide(uuid, text) from public, anon;
grant execute on function public.admin_club_image_decide(uuid, text) to authenticated;

-- Files to delete: removed pictures, refused ones, and uploads that were never finished.
create function public.service_club_images_to_purge(p_limit integer default 40)
returns table (id uuid, storage_path text) language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then raise exception 'permission_denied' using errcode = '42501'; end if;
  update public.club_images i set removed_at = timezone('utc', now()) where i.removed_at is null
     and ((i.status = 'pending' and i.created_at < timezone('utc', now()) - interval '1 day') or (i.status = 'rejected' and i.created_at < timezone('utc', now()) - interval '7 days'));
  return query select x.id, f.path from (select * from public.club_images i where i.removed_at is not null and i.purged_at is null
      order by i.removed_at limit least(greatest(coalesce(p_limit, 40), 1), 200)) x
    cross join lateral unnest(array[x.storage_path, x.thumb_path]) as f(path) where f.path is not null;
end;
$$;
revoke all on function public.service_club_images_to_purge(integer) from public, anon, authenticated;
grant execute on function public.service_club_images_to_purge(integer) to service_role;
create function public.service_mark_club_images_purged(p_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then raise exception 'permission_denied' using errcode = '42501'; end if;
  update public.club_images set purged_at = timezone('utc', now()) where id = any(p_ids) and removed_at is not null;
end;
$$;
revoke all on function public.service_mark_club_images_purged(uuid[]) from public, anon, authenticated;
grant execute on function public.service_mark_club_images_purged(uuid[]) to service_role;

-- Product requests: a link for staff, and the id back so pictures can be added.
alter table public.club_product_requests add column link_url text
  check (link_url is null or (length(link_url) <= 500 and link_url ~* '^https://[a-z0-9.-]+\.[a-z]{2,}(:443)?([/?#][^\s<>"]*)?$'));
create function public.club_link_domain(p_url text)
returns text language sql immutable set search_path = public as $$
  select regexp_replace(lower(substring(p_url from '^[hH][tT][tT][pP][sS]://([^/:?#]+)')), '^www\.', '');
$$;
revoke all on function public.club_link_domain(text) from public, anon, authenticated;

drop function public.club_request_product(text, text, integer, integer);
create function public.club_request_product(p_name text, p_details text, p_quantity integer, p_budget_minor integer default null, p_link text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import'); v_id uuid; v_link text := nullif(btrim(coalesce(p_link, '')), '');
begin
  if (select count(*) from public.club_product_requests where user_id = v_uid and created_at > timezone('utc', now()) - interval '1 day')
     >= public.usage_setting('club_requests_per_day', 5) then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;
  begin
    insert into public.club_product_requests (user_id, name, details, quantity, budget_minor, link_url)
    values (v_uid, btrim(p_name), btrim(coalesce(p_details, '')), p_quantity, p_budget_minor, v_link) returning id into v_id;
  exception when check_violation or not_null_violation then
    raise exception '%', case when v_link is not null and v_link !~* '^https://' then 'link_invalid' else 'request_invalid' end using errcode = '22023';
  end;
  perform public.club_tell(v_uid, 'import', 'Request received', 'We will look at it and update its status here.', null);
  return jsonb_build_object('ok', true, 'request_id', v_id);
end;
$$;
revoke all on function public.club_request_product(text, text, integer, integer, text) from public, anon;
grant execute on function public.club_request_product(text, text, integer, integer, text) to authenticated, service_role;

-- A member's own requests. Even they see only the domain of the link.
create function public.club_my_requests()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := public.club_caller('import');
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'details', r.details, 'quantity', r.quantity, 'budget_minor', r.budget_minor,
      'status', r.status, 'link_domain', public.club_link_domain(r.link_url), 'images', public.club_images_json('request', r.id, true), 'created_at', r.created_at) order by r.created_at desc)
    from (select * from public.club_product_requests where user_id = v_uid order by created_at desc limit 100) r), '[]'::jsonb);
end;
$$;
revoke all on function public.club_my_requests() from public, anon;
grant execute on function public.club_my_requests() to authenticated;

create or replace function public.admin_club_requests(p_id uuid default null, p_status text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.club_product_requests;
begin
  perform public.club_staff(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  if p_id is not null then
    perform public.club_staff(array['admin_super', 'admin_operations']);
    if p_status is null or p_status not in ('new', 'reviewing', 'planned', 'declined') then raise exception 'status_invalid' using errcode = '22023'; end if;
    select * into r from public.club_product_requests where id = p_id for update;
    if r.id is null then raise exception 'request_not_found' using errcode = '22023'; end if;
    if r.status <> p_status then
      update public.club_product_requests set status = p_status where id = p_id;
      insert into public.audit_log (actor, action, table_name, record_id, payload)
      values (auth.uid()::text, 'club_request_status', 'club_product_requests', p_id, jsonb_build_object('status', p_status));
      perform public.club_tell(r.user_id, 'import', 'Your product request', case p_status when 'planned' then 'We plan to bring in a product you asked for.'
        when 'declined' then 'We cannot bring in a product you asked for.' else 'We are looking at a product you asked for.' end, 'club.req:' || p_id::text || ':' || p_status);
    end if;
  end if;
  perform public.staff_read_record('club_product_requests', null);
  -- The member's budget is not sent: it is theirs alone.
  return coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'name', q.name, 'details', q.details, 'quantity', q.quantity, 'status', q.status,
      'link_url', q.link_url, 'link_domain', public.club_link_domain(q.link_url), 'images', public.club_images_json('request', q.id, true), 'created_at', q.created_at) order by q.created_at desc)
    from (select * from public.club_product_requests order by created_at desc limit 200) q), '[]'::jsonb);
end;
$$;

notify pgrst, 'reload schema';
