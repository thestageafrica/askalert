-- Vendor identity files (ID, selfie with ID, passport photo, live face photo, guarantor ID) are deleted a set number of days
-- after the review decision, or after the upload when nobody has decided. Until now nothing deleted them: the setting
-- verification.identity_retention_days existed, but no code read it. It becomes identity_file_days, on Usage costs and limits.
-- Kept while the vendor waits for our decision, and while the vendor is suspended. The record that a file was given and
-- checked stays, without its name.
-- Down: supabase/rollbacks/20261211000408_identity_file_deletion.down.sql

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  ('identity_file_days', coalesce((select least(greatest((value ->> 'days')::integer, 1), 365) from public.app_settings
     where key = 'verification.identity_retention_days' and value ->> 'days' ~ '^[0-9]{1,4}$'), 30),
   1, 365, 'retention', 'days', 'Vendor identity files are kept after the review for')
on conflict (key) do nothing;
delete from public.app_settings where key = 'verification.identity_retention_days';

alter table public.vendor_documents add column if not exists file_deleted_at timestamptz;

-- Files to delete now. The job takes them out of storage, then calls the second function.
create function public.service_identity_files_to_delete(p_limit integer default 40)
returns table (id uuid, storage_path text) language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'permission_denied' using errcode = '42501'; end if;
  return query
    select d.id, d.storage_path from public.vendor_documents d
      join public.vendor_profiles vp on vp.id = d.vendor_profile_id
     where d.file_deleted_at is null
       and d.kind::text in ('government_id', 'selfie_with_id', 'passport_photo', 'live_face', 'guarantor_id')
       and vp.status::text not in ('pending_review', 'suspended')
       and greatest(d.created_at, d.uploaded_at, d.reviewed_at, vp.reviewed_at)
           < timezone('utc', now()) - make_interval(days => public.usage_setting('identity_file_days', 30))
     order by d.created_at limit least(greatest(p_limit, 1), 100);
end;
$$;

create function public.service_identity_files_deleted(p_ids uuid[])
returns integer language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'permission_denied' using errcode = '42501'; end if;
  update public.vendor_documents d
     set file_deleted_at = timezone('utc', now()), file_name = 'deleted', sha256 = null,
         -- An unfinished application needs the file again. An approved vendor does not.
         status = case when vp.status::text = 'approved' or d.status = 'rejected' then d.status else 'expired' end
    from public.vendor_profiles vp
   where vp.id = d.vendor_profile_id and d.id = any (p_ids) and d.file_deleted_at is null;
  get diagnostics v_count = row_count;
  if v_count > 0 then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values ('system', 'identity_files_deleted', 'vendor_documents', null, jsonb_build_object('count', v_count));
  end if;
  return v_count;
end;
$$;
revoke all on function public.service_identity_files_to_delete(integer), public.service_identity_files_deleted(uuid[]) from public, anon, authenticated;
grant execute on function public.service_identity_files_to_delete(integer), public.service_identity_files_deleted(uuid[]) to service_role;

-- A deleted file still counts for a vendor who was approved with it. In a new review it does not.
create or replace function public.vendor_usable_documents(p_vendor_profile_id uuid)
returns setof public.vendor_documents
language sql
stable
security definer
set search_path = public
as $$
  select d.*
  from public.vendor_documents d
  where d.vendor_profile_id = p_vendor_profile_id
    and d.status in ('uploaded', 'scanning', 'scan_not_configured', 'clean')
    and (d.expires_at is null or d.expires_at > timezone('utc', now()))
    and (d.file_deleted_at is null
         or exists (select 1 from public.vendor_profiles vp where vp.id = d.vendor_profile_id and vp.status::text in ('approved', 'suspended')));
$$;

do $do$
declare v text; a text;
begin
  v := replace(pg_get_functiondef('public.admin_open_vendor_document(text)'::regprocedure), chr(13), '');
  a := replace($x$  if not found then
    raise exception 'no_document' using errcode = 'P0002';
  end if;
$x$, chr(13), '');
  if position(a in v) = 0 then raise exception 'cannot patch admin_open_vendor_document(text)'; end if;
  execute replace(v, a, replace($x$  if not found then
    raise exception 'no_document' using errcode = 'P0002';
  end if;
  if v_doc.file_deleted_at is not null then
    raise exception 'file_deleted' using errcode = 'P0002';
  end if;
$x$, chr(13), ''));
  v := replace(pg_get_functiondef('public.admin_list_vendor_documents(uuid)'::regprocedure), chr(13), '');
  a := replace($x$    case
      when d.status not in ('pending_upload', 'rejected')$x$, chr(13), '');
  if position(a in v) = 0 then raise exception 'cannot patch admin_list_vendor_documents(uuid)'; end if;
  execute replace(v, a, replace($x$    case
      when d.file_deleted_at is not null then 'file_deleted'
      when d.status not in ('pending_upload', 'rejected')$x$, chr(13), ''));
  v := replace(pg_get_functiondef('public.set_verification_setting(text, jsonb)'::regprocedure), chr(13), '');
  a := replace($x$  elsif p_key = 'verification.identity_retention_days' then
    if p_value is null or jsonb_typeof(p_value -> 'days') is distinct from 'number'
       or (p_value ->> 'days')::integer < 1 or (p_value ->> 'days')::integer > 365 then
      raise exception 'invalid_value' using errcode = '22023';
    end if;
    p_value := jsonb_build_object('days', (p_value ->> 'days')::integer);
  else
    raise exception 'unknown_setting'$x$, chr(13), '');
  if position(a in v) = 0 then raise exception 'cannot patch set_verification_setting(text, jsonb)'; end if;
  execute replace(v, a, replace($x$  else
    raise exception 'unknown_setting'$x$, chr(13), ''));
end;
$do$;

notify pgrst, 'reload schema';
