-- Down for 20261211000043_scanner_switch_and_photo_review. Photos waiting for a person are closed.
do $do$
declare
  v_def text := pg_get_functiondef('public.process_visit_photo_timers()'::regprocedure);
begin
  v_def := replace(v_def, ' or (r.kind <> ''missing'' and public.visit_photo_waiting(r.id) is not null);', ';');
  v_def := replace(v_def, 'if public.visit_photo_waiting(r.id) is null then perform', 'perform');
  v_def := replace(v_def, 'r.id, r.visit_key); end if;', 'r.id, r.visit_key);');
  execute v_def;
  execute replace(pg_get_functiondef('public.buyer_respond_visit_photo(uuid, boolean)'::regprocedure),
    '/admin/visit-photos/', '/admin/disputes/');
end
$do$;

drop function if exists public.admin_set_visit_photo_settings(jsonb);
alter function public.admin_set_visit_photo_settings_pre43(jsonb) rename to admin_set_visit_photo_settings;
grant execute on function public.admin_set_visit_photo_settings(jsonb) to authenticated;

drop function if exists public.admin_visit_photo_desk();
alter function public.admin_visit_photo_desk_pre43() rename to admin_visit_photo_desk;
grant execute on function public.admin_visit_photo_desk() to authenticated;

drop function if exists public.get_visit_check(uuid);
alter function public.get_visit_check_pre43(uuid) rename to get_visit_check;
grant execute on function public.get_visit_check(uuid) to authenticated;

create or replace function public.vendor_submit_visit_photo(p_check_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.visit_safety_checks;
begin
  select * into c from public.visit_safety_checks where id = p_check_id for update;
  if not found or auth.uid() is null or c.vendor_user_id is distinct from auth.uid() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if c.status <> 'pending' then
    return jsonb_build_object('ok', true, 'idempotent', true);
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'visit-photos' and o.name = c.storage_path) then
    raise exception 'visit_photo_missing_file' using errcode = '22023';
  end if;
  update public.visit_safety_checks set status = 'expired'
   where booking_id = c.booking_id and visit_kind = c.visit_kind and id <> c.id and status in ('scanning', 'sent', 'buyer_confirmed');
  -- The time is the server's, never the phone's.
  update public.visit_safety_checks set status = 'scanning', captured_at = timezone('utc', now()) where id = c.id;
  perform public.enqueue_job(jsonb_build_object('type', 'scan_visit_photo', 'check_id', c.id));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.vendor_submit_visit_photo(uuid) from public, anon;
grant execute on function public.vendor_submit_visit_photo(uuid) to authenticated;

create or replace function public.vendor_scanner_configured()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.app_runtime_config
    where key = 'vendor_scanner_url' and btrim(value) <> ''
  );
$$;

drop function if exists public.admin_rescan_visit_photo(uuid);
drop function if exists public.admin_decide_visit_photo(uuid, boolean);
drop function if exists public.record_visit_photo_not_scanned(uuid, text);
drop function if exists public.visit_photo_ask_staff(uuid, uuid, text);
drop function if exists public.visit_photo_waiting(uuid);
drop function if exists public.extend_askalert_job(bigint, integer);

update public.visit_safety_checks set status = 'expired' where status in ('awaiting_review', 'not_scanned');
alter table public.visit_safety_checks drop constraint if exists visit_safety_checks_status_check;
alter table public.visit_safety_checks add constraint visit_safety_checks_status_check
  check (status in ('pending', 'scanning', 'sent', 'buyer_confirmed', 'buyer_rejected', 'expired'));
alter table public.visit_safety_checks
  drop column if exists scan_reason,
  drop column if exists manual_review_by,
  drop column if exists manual_review_at;
alter table public.visit_photo_settings drop column if exists scanner_enabled;
