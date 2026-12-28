-- Undoes 20261211000408_identity_file_deletion.sql. Files already deleted do not come back, and the record of when is lost.
insert into public.app_settings (key, value)
select 'verification.identity_retention_days', jsonb_build_object('days', value_minor) from public.price_settings where key = 'identity_file_days'
on conflict (key) do nothing;

do $do$
declare v text; a text;
begin
  v := replace(pg_get_functiondef('public.admin_open_vendor_document(text)'::regprocedure), chr(13), '');
  a := replace($x$  if not found then
    raise exception 'no_document' using errcode = 'P0002';
  end if;
  if v_doc.file_deleted_at is not null then
    raise exception 'file_deleted' using errcode = 'P0002';
  end if;
$x$, chr(13), '');
  if position(a in v) = 0 then raise exception 'cannot patch admin_open_vendor_document(text)'; end if;
  execute replace(v, a, replace($x$  if not found then
    raise exception 'no_document' using errcode = 'P0002';
  end if;
$x$, chr(13), ''));
  v := replace(pg_get_functiondef('public.admin_list_vendor_documents(uuid)'::regprocedure), chr(13), '');
  a := replace($x$    case
      when d.file_deleted_at is not null then 'file_deleted'
      when d.status not in ('pending_upload', 'rejected')$x$, chr(13), '');
  if position(a in v) = 0 then raise exception 'cannot patch admin_list_vendor_documents(uuid)'; end if;
  execute replace(v, a, replace($x$    case
      when d.status not in ('pending_upload', 'rejected')$x$, chr(13), ''));
  v := replace(pg_get_functiondef('public.set_verification_setting(text, jsonb)'::regprocedure), chr(13), '');
  a := replace($x$  else
    raise exception 'unknown_setting'$x$, chr(13), '');
  if position(a in v) = 0 then raise exception 'cannot patch set_verification_setting(text, jsonb)'; end if;
  execute replace(v, a, replace($x$  elsif p_key = 'verification.identity_retention_days' then
    if p_value is null or jsonb_typeof(p_value -> 'days') is distinct from 'number'
       or (p_value ->> 'days')::integer < 1 or (p_value ->> 'days')::integer > 365 then
      raise exception 'invalid_value' using errcode = '22023';
    end if;
    p_value := jsonb_build_object('days', (p_value ->> 'days')::integer);
  else
    raise exception 'unknown_setting'$x$, chr(13), ''));
end;
$do$;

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
    and (d.expires_at is null or d.expires_at > timezone('utc', now()));
$$;

drop function public.service_identity_files_deleted(uuid[]);
drop function public.service_identity_files_to_delete(integer);
alter table public.vendor_documents drop column file_deleted_at;
delete from public.price_settings where key = 'identity_file_days';
notify pgrst, 'reload schema';
