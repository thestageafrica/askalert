-- Some limits moved from function secrets to Admin settings (migration 400). A secret that is still set does nothing, which is
-- easy to miss. The job runner says which of those names are still set, never their values, and Admin shows a warning.
-- Down: supabase/rollbacks/20261211000409_retired_secrets.down.sql

create table public.ops_retired_secrets (
  name text primary key check (name in (
    'WHATSAPP_STT_DAILY_CAP', 'WHATSAPP_MEDIA_RETENTION_DAYS', 'WHATSAPP_MEDIA_MAX_IMAGE_BYTES', 'WHATSAPP_MEDIA_MAX_AUDIO_BYTES',
    'WHATSAPP_MEDIA_MAX_DOCUMENT_BYTES', 'WHATSAPP_MEDIA_MAX_VIDEO_BYTES', 'WHATSAPP_MEDIA_MAX_PHOTOS', 'WHATSAPP_MEDIA_PER_HOUR')),
  first_seen_at timestamptz not null default timezone('utc', now())
);
alter table public.ops_retired_secrets enable row level security;
revoke all on public.ops_retired_secrets from anon, authenticated;
grant select on public.ops_retired_secrets to authenticated;
create policy ops_retired_secrets_super_read on public.ops_retired_secrets for select to authenticated
  using (public.has_admin_role(array['admin_super']));

create function public.service_report_retired_secrets(p_names text[])
returns integer language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'permission_denied' using errcode = '42501'; end if;
  delete from public.ops_retired_secrets where name <> all (coalesce(p_names, '{}'));
  insert into public.ops_retired_secrets (name) select distinct unnest(p_names) on conflict (name) do nothing;
  return (select count(*)::integer from public.ops_retired_secrets);
end;
$$;
revoke all on function public.service_report_retired_secrets(text[]) from public, anon, authenticated;
grant execute on function public.service_report_retired_secrets(text[]) to service_role;

notify pgrst, 'reload schema';
