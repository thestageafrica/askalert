-- Work photos: an approved vendor shows past work on their card. Each picture is scanned, drawn again without its hidden data (1600 px and
-- a 400 px small copy) and looked at by staff under the same rule as a chat photo before payment. Only files uploaded here can appear; a
-- face check or sign-up picture never can. Down: supabase/rollbacks/20261211000442_vendor_portfolio.down.sql

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label, app_reads, buckets) values
  ('portfolio_image_mb', 5, 1, 20, 'portfolio', 'mb', 'Largest work photo', true, '{vendor-portfolio}'),
  ('portfolio_max_images', 20, 1, 100, 'portfolio', 'count', 'Work photos one vendor can have', true, null),
  ('portfolio_per_hour', 30, 1, 200, 'portfolio', 'count', 'Work photos one vendor can add in an hour', false, null)
on conflict (key) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vendor-portfolio', 'vendor-portfolio', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create table public.vendor_portfolio (
  id uuid primary key default gen_random_uuid(),
  -- Null once the vendor profile is gone: nobody can open it, and the clean-up job deletes the file.
  vendor_profile_id uuid references public.vendor_profiles (id) on delete set null,
  uploaded_by uuid not null,
  storage_path text not null unique,
  thumb_path text,
  caption text not null default '' check (length(caption) <= 200),
  alt text not null default '' check (length(alt) <= 200),
  category_slug text,
  position integer not null default 0,
  is_cover boolean not null default false,
  hidden boolean not null default false,
  status text not null default 'pending' check (status in ('pending', 'scanning', 'clean', 'rejected', 'not_scanned', 'review')),
  -- A code, never text from the picture.
  reason text check (reason is null or reason ~ '^[a-z_]{1,40}$'),
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  removed_at timestamptz,
  removed_by_staff boolean not null default false,
  purged_at timestamptz
);
create index vendor_portfolio_vendor_idx on public.vendor_portfolio (vendor_profile_id, position) where removed_at is null;
create index vendor_portfolio_waiting_idx on public.vendor_portfolio (created_at) where status in ('review', 'not_scanned') and removed_at is null;
alter table public.vendor_portfolio enable row level security;
revoke all on public.vendor_portfolio from anon, authenticated;
grant select, insert, update, delete on public.vendor_portfolio to service_role;
create policy vendor_portfolio_service on public.vendor_portfolio to service_role using (true) with check (true);
create trigger zz_mask_contact before insert or update of caption, alt on public.vendor_portfolio
  for each row execute function public.mask_contact_columns('caption', 'alt');

-- The caller's own approved vendor profile, or an error.
create function public.portfolio_vendor()
returns public.vendor_profiles language plpgsql stable security definer set search_path = public as $$
declare vp public.vendor_profiles;
begin
  select * into vp from public.vendor_profiles where user_id::text = auth.uid()::text limit 1;
  if vp.id is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  if vp.status::text <> 'approved' then raise exception 'vendor_not_approved' using errcode = '42501'; end if;
  return vp;
end;
$$;
revoke all on function public.portfolio_vendor() from public, anon, authenticated;

create function public.portfolio_start(p_content_type text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  vp public.vendor_profiles := public.portfolio_vendor();
  v_ext text := case p_content_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp' end;
  v_id uuid := gen_random_uuid(); v_path text;
begin
  if v_ext is null then raise exception 'photo_type' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('portfolio:' || vp.id::text));
  if (select count(*) from public.vendor_portfolio where vendor_profile_id = vp.id and created_at > timezone('utc', now()) - interval '1 hour') >= public.usage_setting('portfolio_per_hour', 30) then
    raise exception 'photo_rate_limited' using errcode = 'P0001';
  end if;
  -- An upload that never finished stops counting after ten minutes.
  if (select count(*) from public.vendor_portfolio where vendor_profile_id = vp.id and removed_at is null and status <> 'rejected'
        and (status <> 'pending' or created_at > timezone('utc', now()) - interval '10 minutes')) >= public.usage_setting('portfolio_max_images', 20) then
    raise exception 'photo_limit' using errcode = '22023';
  end if;
  v_path := vp.id::text || '/' || v_id::text || '.' || v_ext;
  insert into public.vendor_portfolio (id, vendor_profile_id, uploaded_by, storage_path, position, is_cover)
  values (v_id, vp.id, auth.uid(), v_path,
    coalesce((select max(position) + 1 from public.vendor_portfolio where vendor_profile_id = vp.id and removed_at is null), 0),
    not exists (select 1 from public.vendor_portfolio where vendor_profile_id = vp.id and removed_at is null and is_cover));
  return jsonb_build_object('image_id', v_id, 'path', v_path);
end;
$$;
revoke all on function public.portfolio_start(text) from public, anon;
grant execute on function public.portfolio_start(text) to authenticated;

create function public.portfolio_submit(p_image uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.vendor_portfolio; o storage.objects; v_scanner boolean := public.vendor_scanner_configured();
begin
  select * into i from public.vendor_portfolio where id = p_image and removed_at is null for update;
  if auth.uid() is null or i.id is null or i.uploaded_by <> auth.uid() then raise exception 'not_authorised' using errcode = '42501'; end if;
  if i.status <> 'pending' then return jsonb_build_object('ok', true, 'status', i.status); end if;
  select * into o from storage.objects where bucket_id = 'vendor-portfolio' and name = i.storage_path;
  if o.id is null then raise exception 'photo_missing_file' using errcode = '22023'; end if;
  if coalesce((o.metadata ->> 'size')::bigint, 0) > public.usage_setting('portfolio_image_mb', 5)::bigint * 1048576 then
    update public.vendor_portfolio set status = 'rejected', reason = 'too_large' where id = i.id;
    return jsonb_build_object('ok', false, 'status', 'rejected', 'reason', 'too_large');
  end if;
  update public.vendor_portfolio set status = case when v_scanner then 'scanning' else 'not_scanned' end where id = i.id;
  if v_scanner then perform public.enqueue_job(jsonb_build_object('type', 'scan_case_photo', 'photo_id', i.id)); end if;
  return jsonb_build_object('ok', true, 'status', case when v_scanner then 'scanning' else 'not_scanned' end);
end;
$$;
revoke all on function public.portfolio_submit(uuid) from public, anon;
grant execute on function public.portfolio_submit(uuid) to authenticated;

create function public.portfolio_drop(p_image uuid, p_staff boolean)
returns void language plpgsql security definer set search_path = public as $$
declare i public.vendor_portfolio;
begin
  update public.vendor_portfolio set removed_at = timezone('utc', now()), removed_by_staff = p_staff, is_cover = false where id = p_image and removed_at is null returning * into i;
  if not exists (select 1 from public.vendor_portfolio where vendor_profile_id = i.vendor_profile_id and removed_at is null and is_cover) then
    update public.vendor_portfolio set is_cover = true where id = (select id from public.vendor_portfolio
      where vendor_profile_id = i.vendor_profile_id and removed_at is null and status <> 'rejected' order by position, created_at limit 1);
  end if;
end;
$$;
revoke all on function public.portfolio_drop(uuid, boolean) from public, anon, authenticated;

create function public.portfolio_remove(p_image uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not exists (select 1 from public.vendor_portfolio i join public.vendor_profiles vp on vp.id = i.vendor_profile_id
       where i.id = p_image and i.removed_at is null and vp.user_id::text = auth.uid()::text) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  perform public.portfolio_drop(p_image, false);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.portfolio_remove(uuid) from public, anon;
grant execute on function public.portfolio_remove(uuid) to authenticated;

-- The order, cover, words, category and show or hide of the vendor's photos, saved together.
create function public.portfolio_save(p_images jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare vp public.vendor_profiles := public.portfolio_vendor(); r record; v_cover uuid; v_cat text;
begin
  if jsonb_typeof(p_images) is distinct from 'array' or jsonb_array_length(p_images) > 200 then raise exception 'images_invalid' using errcode = '22023'; end if;
  for r in select x.value as v, x.ordinality as n from jsonb_array_elements(p_images) with ordinality x loop
    v_cat := nullif(btrim(coalesce(r.v ->> 'category', '')), '');
    if v_cat is not null and not (v_cat = any (vp.category_slugs)) then raise exception 'category_invalid' using errcode = '22023'; end if;
    update public.vendor_portfolio set position = r.n - 1, caption = left(btrim(coalesce(r.v ->> 'caption', '')), 120), alt = left(btrim(coalesce(r.v ->> 'alt', '')), 120),
        category_slug = v_cat, hidden = coalesce((r.v ->> 'hidden')::boolean, false)
     where id = (r.v ->> 'id')::uuid and vendor_profile_id = vp.id and removed_at is null;
    if not found then raise exception 'images_invalid' using errcode = '22023'; end if;
    if coalesce((r.v ->> 'cover')::boolean, false) then v_cover := (r.v ->> 'id')::uuid; end if;
  end loop;
  if v_cover is not null then
    update public.vendor_portfolio set is_cover = id = v_cover where vendor_profile_id = vp.id and removed_at is null;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.portfolio_save(jsonb) from public, anon;
grant execute on function public.portfolio_save(jsonb) to authenticated;

create function public.portfolio_mine()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare vp public.vendor_profiles;
begin
  select * into vp from public.vendor_profiles where user_id::text = auth.uid()::text limit 1;
  if vp.id is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  return jsonb_build_object('approved', vp.status::text = 'approved', 'max', public.usage_setting('portfolio_max_images', 20), 'categories', to_jsonb(vp.category_slugs),
    'images', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'path', case when i.status <> 'rejected' then i.storage_path end,
        'thumb', case when i.status <> 'rejected' then coalesce(i.thumb_path, i.storage_path) end, 'caption', i.caption, 'alt', i.alt, 'category', i.category_slug,
        'cover', i.is_cover, 'hidden', i.hidden, 'status', i.status, 'reason', i.reason) order by i.position, i.created_at)
      from public.vendor_portfolio i where i.vendor_profile_id = vp.id and i.removed_at is null and i.status <> 'pending'), '[]'::jsonb));
end;
$$;
revoke all on function public.portfolio_mine() from public, anon;
grant execute on function public.portfolio_mine() to authenticated;

-- True for a photo any signed-in buyer may open.
create function public.portfolio_public(i public.vendor_portfolio)
returns boolean language sql stable security definer set search_path = public as $$
  select i.status = 'clean' and not i.hidden and i.removed_at is null
     and exists (select 1 from public.vendor_profiles vp where vp.id = i.vendor_profile_id and vp.status::text = 'approved');
$$;
revoke all on function public.portfolio_public(public.vendor_portfolio) from public, anon, authenticated;

create function public.vendor_portfolio_page(p_vendor uuid, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  return jsonb_build_object('total', (select count(*)::int from public.vendor_portfolio i where i.vendor_profile_id = p_vendor and public.portfolio_public(i)),
    'images', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'path', i.storage_path, 'thumb', coalesce(i.thumb_path, i.storage_path), 'caption', i.caption, 'alt', i.alt,
        'category', i.category_slug) order by i.is_cover desc, i.position, i.created_at)
      from (select i.* from public.vendor_portfolio i where i.vendor_profile_id = p_vendor and public.portfolio_public(i)
             order by i.is_cover desc, i.position, i.created_at offset greatest(coalesce(p_offset, 0), 0) limit 12) i), '[]'::jsonb));
end;
$$;
revoke all on function public.vendor_portfolio_page(uuid, integer) from public, anon;
grant execute on function public.vendor_portfolio_page(uuid, integer) to authenticated;

create function public.can_upload_portfolio_file(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from public.vendor_portfolio i
    where i.storage_path = p_name and i.status = 'pending' and i.removed_at is null and i.uploaded_by = auth.uid());
$$;
create function public.can_view_portfolio_file(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (select 1 from public.vendor_portfolio i
    where (i.storage_path = p_name or i.thumb_path = p_name) and i.removed_at is null and i.status not in ('pending', 'rejected')
      and (public.portfolio_public(i) or i.uploaded_by = auth.uid() or public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support'])));
$$;
revoke all on function public.can_upload_portfolio_file(text) from public, anon;
revoke all on function public.can_view_portfolio_file(text) from public, anon;
grant execute on function public.can_upload_portfolio_file(text) to authenticated, service_role;
grant execute on function public.can_view_portfolio_file(text) to authenticated, service_role;
create policy vendor_portfolio_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'vendor-portfolio' and public.can_upload_portfolio_file(name));
create policy vendor_portfolio_select on storage.objects for select to authenticated
  using (bucket_id = 'vendor-portfolio' and public.can_view_portfolio_file(name));

-- The photo job's answer. Buyers who have not paid can see these, so the before-payment photo rule applies in full.
create function public.record_portfolio_check(p_id uuid, p_status text, p_qr boolean default null, p_text_flagged boolean default null)
returns text language plpgsql security definer set search_path = public as $$
declare i public.vendor_portfolio; v_reason text; v_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then raise exception 'permission_denied' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('clean', 'rejected', 'not_scanned') then raise exception 'invalid_status' using errcode = '22023'; end if;
  select * into i from public.vendor_portfolio where id = p_id and status in ('scanning', 'not_scanned') for update;
  if i.id is null then return 'skipped'; end if;
  v_reason := case p_status when 'rejected' then 'unsafe_file' when 'not_scanned' then 'not_scanned' else public.photo_review_reason(p_qr, p_text_flagged, false) end;
  v_status := case when p_status = 'clean' and v_reason is not null then 'review' else p_status end;
  update public.vendor_portfolio set status = v_status, reason = v_reason where id = i.id;
  return v_status;
end;
$$;
revoke all on function public.record_portfolio_check(uuid, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.record_portfolio_check(uuid, text, boolean, boolean) to service_role;

create function public.portfolio_decide(p_id uuid, p_decision text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.vendor_portfolio;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  select * into i from public.vendor_portfolio where id = p_id and status in ('review', 'not_scanned') and removed_at is null for update;
  if i.id is null then raise exception 'already_decided' using errcode = '22023'; end if;
  if p_decision = 'rescan' then
    update public.vendor_portfolio set status = 'scanning', reason = null where id = i.id;
    perform public.enqueue_job(jsonb_build_object('type', 'scan_case_photo', 'photo_id', i.id));
  elsif p_decision = 'approve' then
    -- Nothing the virus scanner has not passed is shown, whoever approves it.
    if i.status <> 'review' then raise exception 'not_scanned' using errcode = '22023'; end if;
    update public.vendor_portfolio set status = 'clean', reason = null where id = i.id;
  elsif p_decision = 'refuse' then
    if p_reason is null or p_reason not in ('contact_details', 'not_clear', 'chat_rules') then raise exception 'reason_required' using errcode = '22023'; end if;
    update public.vendor_portfolio set status = 'rejected', reason = p_reason, is_cover = false where id = i.id;
  else
    raise exception 'invalid_decision' using errcode = '22023';
  end if;
  update public.vendor_portfolio set reviewed_by = auth.uid(), reviewed_at = timezone('utc', now()) where id = i.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'portfolio_photo_' || p_decision, 'vendor_portfolio', i.id, jsonb_strip_nulls(jsonb_build_object('was', i.reason, 'reason', p_reason)));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.portfolio_decide(uuid, text, text) from public, anon, authenticated;

-- Staff: every photo of one vendor, and taking one down with a reason.
create function public.admin_vendor_portfolio(p_vendor uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'path', i.storage_path, 'thumb', coalesce(i.thumb_path, i.storage_path), 'caption', i.caption, 'alt', i.alt, 'status', i.status,
      'reason', i.reason, 'hidden', i.hidden, 'at', i.created_at) order by i.position, i.created_at)
    from public.vendor_portfolio i where i.vendor_profile_id = p_vendor and i.removed_at is null and i.status not in ('pending', 'rejected')), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_vendor_portfolio(uuid) from public, anon;
grant execute on function public.admin_vendor_portfolio(uuid) to authenticated;

create function public.admin_portfolio_remove(p_image uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_reason text := btrim(coalesce(p_reason, ''));
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if length(v_reason) not between 5 and 500 then raise exception 'reason_required' using errcode = '22023'; end if;
  if not exists (select 1 from public.vendor_portfolio where id = p_image and removed_at is null) then raise exception 'photo_not_found' using errcode = '22023'; end if;
  perform public.portfolio_drop(p_image, true);
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'portfolio_photo_removed', 'vendor_portfolio', p_image, jsonb_build_object('reason', v_reason));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_portfolio_remove(uuid, text) from public, anon;
grant execute on function public.admin_portfolio_remove(uuid, text) to authenticated;

-- Work photos join the staff "Media being checked" list and are decided there; the photo job can save their small copy.
do $do$
declare v_def text;
begin
  v_def := replace(pg_get_functiondef('public.admin_media_queue()'::regprocedure), chr(13), '');
  if position('    order by 1 limit 100) q)' in v_def) = 0 then raise exception 'admin_media_queue did not match'; end if;
  execute replace(v_def, '    order by 1 limit 100) q)', $x$    union all
    select i.created_at, jsonb_build_object('id', i.id, 'kind', 'image', 'status', i.status, 'reason', i.reason, 'from', 'vendor', 'place', 'portfolio',
        'source', 'in_app', 'seconds', null, 'at', i.created_at, 'thumb', coalesce(i.thumb_path, i.storage_path))
      from public.vendor_portfolio i where i.status in ('review', 'not_scanned') and i.removed_at is null
    order by 1 limit 100) q)$x$);
  v_def := replace(pg_get_functiondef('public.admin_media_decide(uuid,text,text,text)'::regprocedure), chr(13), '');
  if position('  if a.id is null then return public.request_photo_decide' in v_def) = 0 then raise exception 'admin_media_decide did not match'; end if;
  execute replace(v_def, '  if a.id is null then return public.request_photo_decide', $x$  if a.id is null and exists (select 1 from public.vendor_portfolio where id = p_id) then return public.portfolio_decide(p_id, p_decision, p_reason); end if;
  if a.id is null then return public.request_photo_decide$x$);
  v_def := replace(pg_get_functiondef('public.admin_open_media_original(uuid,text)'::regprocedure), chr(13), '');
  if position('  if a.id is null then return public.request_photo_open(p_id, v_reason); end if;' in v_def) = 0 then raise exception 'admin_open_media_original did not match'; end if;
  execute replace(replace(v_def, 'a public.chat_attachments;', 'a public.chat_attachments; v_path text;'), '  if a.id is null then return public.request_photo_open(p_id, v_reason); end if;', $x$  if a.id is null then
    select i.storage_path into v_path from public.vendor_portfolio i where i.id = p_id and i.removed_at is null and i.status not in ('pending', 'rejected');
    if v_path is null then return public.request_photo_open(p_id, v_reason); end if;
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'portfolio_photo_opened', 'vendor_portfolio', p_id, jsonb_build_object('reason', v_reason));
    return jsonb_build_object('ok', true, 'path', v_path, 'bucket', 'vendor-portfolio');
  end if;$x$);
  v_def := replace(pg_get_functiondef('public.record_photo_thumb(uuid,text)'::regprocedure), chr(13), '');
  if position('  update public.message_media set thumbnail_path = p_path' in v_def) = 0 then raise exception 'record_photo_thumb did not match'; end if;
  execute replace(v_def, '  update public.message_media set thumbnail_path = p_path', $x$  update public.vendor_portfolio set thumb_path = p_path
   where id = p_id and removed_at is null and p_path = regexp_replace(storage_path, '\.[a-z0-9]+$', '_small.jpg', 'i');
  if found then return true; end if;
  update public.message_media set thumbnail_path = p_path$x$);
end $do$;

-- Asking to delete the account takes the work photos down at once; the clean-up job then deletes the files.
create function public.portfolio_account_deleted()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.vendor_portfolio i set removed_at = timezone('utc', now()), is_cover = false
    from public.vendor_profiles vp where vp.id = i.vendor_profile_id and vp.user_id::text = new.id::text and i.removed_at is null;
  return new;
end;
$$;
revoke all on function public.portfolio_account_deleted() from public, anon, authenticated;
create trigger profiles_portfolio_deleted after update of deletion_requested_at, deleted_at on public.profiles
  for each row when (new.deletion_requested_at is not null or new.deleted_at is not null) execute function public.portfolio_account_deleted();

-- Files to delete: removed photos, refused ones after a week, uploads that never finished, and those of a profile that is gone.
create function public.service_portfolio_to_purge(p_limit integer default 40)
returns table (id uuid, storage_path text) language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then raise exception 'permission_denied' using errcode = '42501'; end if;
  update public.vendor_portfolio i set removed_at = timezone('utc', now()) where i.removed_at is null and (i.vendor_profile_id is null
     or (i.status = 'pending' and i.created_at < timezone('utc', now()) - interval '1 day') or (i.status = 'rejected' and i.created_at < timezone('utc', now()) - interval '7 days'));
  return query select x.id, f.path from (select * from public.vendor_portfolio i where i.removed_at is not null and i.purged_at is null
      order by i.removed_at limit least(greatest(coalesce(p_limit, 40), 1), 200)) x
    cross join lateral unnest(array[x.storage_path, x.thumb_path]) as f(path) where f.path is not null;
end;
$$;
create function public.service_mark_portfolio_purged(p_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then raise exception 'permission_denied' using errcode = '42501'; end if;
  update public.vendor_portfolio set purged_at = timezone('utc', now()) where id = any (p_ids) and removed_at is not null;
end;
$$;
revoke all on function public.service_portfolio_to_purge(integer) from public, anon, authenticated;
revoke all on function public.service_mark_portfolio_purged(uuid[]) from public, anon, authenticated;
grant execute on function public.service_portfolio_to_purge(integer) to service_role;
grant execute on function public.service_mark_portfolio_purged(uuid[]) to service_role;
