-- =============================================================================
-- The virus scanner can be switched off, and waiting for it is safe.
--  * Switched off: a visit photo waits for an admin to approve it before the buyer sees it.
--    Vendor documents go straight to "Not scanned. A person will check it."
--  * Switched on but not answering after the retries: the photo is "not scanned". Nobody outside
--    AskAlert sees it. Staff can scan it again.
--  * A long scan keeps hold of its queue message, so it is not run twice.
-- Down: supabase/rollbacks/20261211000043_scanner_switch_and_photo_review.down.sql
-- =============================================================================
alter table public.visit_photo_settings add column if not exists scanner_enabled boolean not null default true;

alter table public.visit_safety_checks
  add column if not exists scan_reason text,
  add column if not exists manual_review_by uuid,
  add column if not exists manual_review_at timestamptz;
alter table public.visit_safety_checks drop constraint if exists visit_safety_checks_status_check;
alter table public.visit_safety_checks add constraint visit_safety_checks_status_check
  check (status in ('pending', 'scanning', 'awaiting_review', 'not_scanned', 'sent', 'buyer_confirmed', 'buyer_rejected', 'expired'));

create or replace function public.vendor_scanner_configured()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select scanner_enabled from public.visit_photo_settings where id = 'default'), true)
     and exists (select 1 from public.app_runtime_config where key = 'vendor_scanner_url' and btrim(value) <> '');
$$;

-- A scan may wait two minutes for the scanner to wake. Its message stays hidden meanwhile.
create or replace function public.extend_askalert_job(p_msg_id bigint, p_vt_seconds integer)
returns void
language plpgsql
security definer
set search_path = public, pgmq
as $$
begin
  perform pgmq.set_vt('askalert_jobs', p_msg_id, least(greatest(p_vt_seconds, 30), 600));
end;
$$;
revoke all on function public.extend_askalert_job(bigint, integer) from public, anon, authenticated;
grant execute on function public.extend_askalert_job(bigint, integer) to service_role;

-- 'scanning', 'awaiting_review' or 'not_scanned' when a photo for the coming visit or job is held back.
create or replace function public.visit_photo_waiting(p_booking_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select c.status from public.visit_safety_checks c join public.bookings b on b.id = c.booking_id
   where b.id = p_booking_id and c.status in ('scanning', 'awaiting_review', 'not_scanned')
     and case when b.current_stage = 'visit'
              then c.visit_kind = 'inspection' and c.visit_at is not distinct from b.visit_scheduled_at
              else c.visit_kind = 'service' end
   order by c.captured_at desc limit 1;
$$;
revoke all on function public.visit_photo_waiting(uuid) from public, anon, authenticated;
grant execute on function public.visit_photo_waiting(uuid) to service_role;

create or replace function public.visit_photo_ask_staff(p_check_id uuid, p_booking_id uuid, p_title text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.notify_admins('system', p_title, 'The buyer cannot see it until it is dealt with.', 'booking',
    p_booking_id::text, '/admin/visit-photos/', 'visit_photo_waiting:' || p_check_id::text, 'role', 'warn', 'admin_operations');
exception when others then
  null; -- A notification problem never stops the vendor's upload.
end;
$$;
revoke all on function public.visit_photo_ask_staff(uuid, uuid, text) from public, anon, authenticated;

create or replace function public.vendor_submit_visit_photo(p_check_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.visit_safety_checks;
  v_scanner boolean;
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
  select scanner_enabled into v_scanner from public.visit_photo_settings where id = 'default';
  update public.visit_safety_checks set status = 'expired'
   where booking_id = c.booking_id and visit_kind = c.visit_kind and id <> c.id
     and status in ('scanning', 'awaiting_review', 'not_scanned', 'sent', 'buyer_confirmed');
  -- The time is the server's, never the phone's.
  update public.visit_safety_checks
     set status = case when v_scanner then 'scanning' else 'awaiting_review' end, captured_at = timezone('utc', now())
   where id = c.id;
  if v_scanner then
    perform public.enqueue_job(jsonb_build_object('type', 'scan_visit_photo', 'check_id', c.id));
  else
    perform public.visit_photo_ask_staff(c.id, c.booking_id, 'A visit photo is waiting for approval');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.vendor_submit_visit_photo(uuid) from public, anon;
grant execute on function public.vendor_submit_visit_photo(uuid) to authenticated;

-- The scan job gave up. The file is shown to nobody outside AskAlert.
create or replace function public.record_visit_photo_not_scanned(p_check_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.visit_safety_checks;
begin
  update public.visit_safety_checks set status = 'not_scanned', scan_reason = left(coalesce(p_reason, ''), 60)
   where id = p_check_id and status = 'scanning'
  returning * into c;
  if c.id is not null then
    perform public.visit_photo_ask_staff(c.id, c.booking_id, 'A visit photo could not be scanned');
  end if;
end;
$$;
revoke all on function public.record_visit_photo_not_scanned(uuid, text) from public, anon, authenticated;
grant execute on function public.record_visit_photo_not_scanned(uuid, text) to service_role;

-- Approval by a person, only while the scanner is switched off.
create or replace function public.admin_decide_visit_photo(p_check_id uuid, p_approve boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.visit_safety_checks;
  b public.bookings;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into c from public.visit_safety_checks where id = p_check_id for update;
  if c.id is null or c.status <> 'awaiting_review' or p_approve is null then
    raise exception 'entry_not_open' using errcode = '22023';
  end if;
  if (select scanner_enabled from public.visit_photo_settings where id = 'default') then
    raise exception 'scanner_is_on' using errcode = '22023';
  end if;
  select * into b from public.bookings where id = c.booking_id;
  update public.visit_safety_checks
     set status = case when p_approve then 'sent' else 'expired' end,
         manual_review_by = auth.uid(), manual_review_at = timezone('utc', now())
   where id = c.id;
  if p_approve then
    perform public.booking_write_event(b.id, 'visit_photo_sent', 'vendor', null,
      jsonb_build_object('check_id', c.id, 'review', 'admin'), 'visit_photo_sent:' || c.id::text);
    perform public.visit_photo_notify(b.buyer_user_id, 'buyer', 'visit_photo_sent', b.id, c.id::text);
  else
    perform public.enqueue_job(jsonb_build_object('type', 'delete_visit_photo', 'check_id', c.id));
    perform public.visit_photo_notify(b.vendor_user_id, 'vendor', 'visit_photo_retake_vendor', b.id, c.id::text);
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, case when p_approve then 'visit_photo_approved' else 'visit_photo_refused_by_staff' end,
          'visit_safety_checks', c.id, jsonb_build_object('booking_id', c.booking_id));
end;
$$;
revoke all on function public.admin_decide_visit_photo(uuid, boolean) from public, anon;
grant execute on function public.admin_decide_visit_photo(uuid, boolean) to authenticated;

create or replace function public.admin_rescan_visit_photo(p_check_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.visit_safety_checks;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if not (select scanner_enabled from public.visit_photo_settings where id = 'default') then
    raise exception 'scanner_is_off' using errcode = '22023';
  end if;
  update public.visit_safety_checks set status = 'scanning', scan_reason = null
   where id = p_check_id and status = 'not_scanned'
  returning * into c;
  if c.id is null then
    raise exception 'entry_not_open' using errcode = '22023';
  end if;
  perform public.enqueue_job(jsonb_build_object('type', 'scan_visit_photo', 'check_id', c.id));
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'visit_photo_rescan', 'visit_safety_checks', c.id, jsonb_build_object('booking_id', c.booking_id));
end;
$$;
revoke all on function public.admin_rescan_visit_photo(uuid) from public, anon;
grant execute on function public.admin_rescan_visit_photo(uuid) to authenticated;

alter function public.get_visit_check(uuid) rename to get_visit_check_pre43;
revoke all on function public.get_visit_check_pre43(uuid) from public, anon, authenticated;
grant execute on function public.get_visit_check_pre43(uuid) to service_role;
create or replace function public.get_visit_check(p_booking_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v jsonb := public.get_visit_check_pre43(p_booking_id); -- checks who is asking
  b public.bookings;
  v_unscanned integer;
begin
  select * into b from public.bookings where id = p_booking_id;
  -- A photo the scanner never looked at does not use up one of the vendor's retakes.
  select count(*)::integer into v_unscanned from public.visit_safety_checks x
   where x.booking_id = b.id and x.visit_kind = v->>'visit_kind' and x.scan_reason is not null
     and x.visit_at is not distinct from (case when b.current_stage = 'visit' then b.visit_scheduled_at end);
  return v || jsonb_build_object(
    'waiting', case when (v->>'satisfied')::boolean then case when public.visit_photo_waiting(b.id) = 'scanning' then 'scanning' end
                    else public.visit_photo_waiting(b.id) end,
    'captures_left', (v->>'captures_left')::integer + v_unscanned);
end;
$$;
revoke all on function public.get_visit_check(uuid) from public, anon;
grant execute on function public.get_visit_check(uuid) to authenticated;

alter function public.admin_visit_photo_desk() rename to admin_visit_photo_desk_pre43;
revoke all on function public.admin_visit_photo_desk_pre43() from public, anon, authenticated;
grant execute on function public.admin_visit_photo_desk_pre43() to service_role;
create or replace function public.admin_visit_photo_desk()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb := public.admin_visit_photo_desk_pre43(); -- checks the role
begin
  return v || jsonb_build_object('waiting', coalesce((
    select jsonb_agg(jsonb_build_object('check_id', c.id, 'booking_id', c.booking_id, 'status', c.status,
             'sent_at', c.captured_at, 'visit_at', c.visit_at, 'visitor_first_name', c.visitor_first_name,
             'is_owner', c.is_owner,
             'vendor_name', (select vp.display_name from public.vendor_profiles vp where vp.id = c.vendor_profile_id))
           order by c.visit_at nulls first, c.captured_at)
      from public.visit_safety_checks c join public.bookings b on b.id = c.booking_id
     where c.status in ('awaiting_review', 'not_scanned') and c.deleted_at is null
       and b.current_stage in ('visit', 'service')), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_visit_photo_desk() from public, anon;
grant execute on function public.admin_visit_photo_desk() to authenticated;

alter function public.admin_set_visit_photo_settings(jsonb) rename to admin_set_visit_photo_settings_pre43;
revoke all on function public.admin_set_visit_photo_settings_pre43(jsonb) from public, anon, authenticated;
grant execute on function public.admin_set_visit_photo_settings_pre43(jsonb) to service_role;
create or replace function public.admin_set_visit_photo_settings(p_settings jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old boolean;
  v_new boolean := (p_settings->>'scanner_enabled')::boolean;
  c record;
begin
  perform public.admin_set_visit_photo_settings_pre43(p_settings); -- super admin only; audited
  select scanner_enabled into v_old from public.visit_photo_settings where id = 'default';
  if v_new is null or v_new = v_old then
    return;
  end if;
  update public.visit_photo_settings set scanner_enabled = v_new where id = 'default';
  if v_new then
    -- Back on: everything still waiting goes through the scanner.
    for c in update public.visit_safety_checks set status = 'scanning', scan_reason = null
              where status in ('awaiting_review', 'not_scanned') and deleted_at is null returning id loop
      perform public.enqueue_job(jsonb_build_object('type', 'scan_visit_photo', 'check_id', c.id));
    end loop;
  else
    -- Off: nothing will scan them, so a person decides.
    for c in update public.visit_safety_checks set status = 'awaiting_review'
              where status in ('scanning', 'not_scanned') returning id, booking_id loop
      perform public.visit_photo_ask_staff(c.id, c.booking_id, 'A visit photo is waiting for approval');
    end loop;
  end if;
end;
$$;
revoke all on function public.admin_set_visit_photo_settings(jsonb) from public, anon;
grant execute on function public.admin_set_visit_photo_settings(jsonb) to authenticated;

-- Reminders do not ask the vendor for a photo already sent; "not the person" opens the new admin page.
do $do$
declare
  v_def text := pg_get_functiondef('public.process_visit_photo_timers()'::regprocedure);
  v_new text;
begin
  v_new := replace(v_def, 'or public.visit_photo_ok(r.id);',
    'or public.visit_photo_ok(r.id) or (r.kind <> ''missing'' and public.visit_photo_waiting(r.id) is not null);');
  v_new := replace(v_new,
    'perform public.visit_photo_notify(r.vendor_user_id, ''vendor'', ''visit_photo_missing_vendor'', r.id, r.visit_key);',
    'if public.visit_photo_waiting(r.id) is null then perform public.visit_photo_notify(r.vendor_user_id, ''vendor'', ''visit_photo_missing_vendor'', r.id, r.visit_key); end if;');
  if v_new = v_def or position('if public.visit_photo_waiting' in v_new) = 0 then
    raise exception 'process_visit_photo_timers not patched';
  end if;
  execute v_new;

  v_def := pg_get_functiondef('public.buyer_respond_visit_photo(uuid, boolean)'::regprocedure);
  v_new := replace(v_def, '/admin/disputes/', '/admin/visit-photos/');
  if v_new = v_def then raise exception 'buyer_respond_visit_photo not patched'; end if;
  execute v_new;
end
$do$;
