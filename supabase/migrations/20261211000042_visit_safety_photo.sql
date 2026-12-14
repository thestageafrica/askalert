-- =============================================================================
-- Prompt 137: a fresh photo of who is coming, before every visit.
--  * Off until an admin switches it on (the vendor consent and privacy text come first).
--  * The vendor takes the photo on a live camera; the buyer sees it after the virus scan.
--  * No client reads the table or the bucket: the photo link is made by the visit-photo function.
--  * 'This is not the person' cancels, queues a full refund for approval and reports the vendor.
--  * Arriving, finishing the visit and starting or finishing the job need the photo, unless the
--    buyer goes ahead without it or an admin overrides with a reason.
--  * Photos are deleted after the retention period.
-- Down: supabase/rollbacks/20261211000042_visit_safety_photo.down.sql
-- =============================================================================
create table if not exists public.visit_photo_settings (
  id                   text primary key default 'default' check (id = 'default'),
  enabled              boolean not null default false,
  opens_hours_before   integer not null default 24 check (opens_hours_before between 1 and 168),
  min_minutes_before   integer not null default 30 check (min_minutes_before between 0 and 1440),
  validity_hours       integer not null default 12 check (validity_hours between 1 and 72),
  retake_limit         integer not null default 3 check (retake_limit between 0 and 10),
  retention_days       integer not null default 30 check (retention_days between 1 and 365),
  updated_by           uuid,
  updated_at           timestamptz not null default timezone('utc', now())
);
insert into public.visit_photo_settings (id) values ('default') on conflict (id) do nothing;
alter table public.visit_photo_settings enable row level security;
revoke all on public.visit_photo_settings from anon, authenticated;
grant select, insert, update on public.visit_photo_settings to service_role;

-- Empty means required: every service is a visit unless it is marked 'none'.
alter table public.catalog_service_rules
  add column if not exists visit_safety_check text check (visit_safety_check in ('required', 'none'));
update public.catalog_service_rules set visit_safety_check = 'none' where inspection_type = 'workshop_diagnostic';
insert into public.catalog_service_rules (category_slug, service_slug, visit_safety_check)
values ('tutors', 'online-lessons', 'none')
on conflict (category_slug, service_slug) do update set visit_safety_check = 'none';

create table if not exists public.visit_safety_checks (
  id                 uuid primary key default gen_random_uuid(),
  booking_id         uuid not null references public.bookings (id) on delete cascade,
  visit_kind         text not null check (visit_kind in ('inspection', 'service')),
  visit_at           timestamptz,
  vendor_profile_id  uuid not null,
  vendor_user_id     uuid not null,
  visitor_first_name text not null,
  is_owner           boolean not null default false,
  storage_path       text not null unique,
  captured_at        timestamptz,
  face_count_checked boolean not null default false,
  face_match_status  text not null default 'not_checked' check (face_match_status in ('matched', 'not_checked', 'not_matched')),
  status             text not null default 'pending'
                       check (status in ('pending', 'scanning', 'sent', 'buyer_confirmed', 'buyer_rejected', 'expired')),
  buyer_response_at  timestamptz,
  report_reviewed_at timestamptz,
  report_reviewed_by uuid,
  report_note        text,
  deleted_at         timestamptz,
  created_at         timestamptz not null default timezone('utc', now())
);
create index if not exists visit_safety_checks_booking_idx on public.visit_safety_checks (booking_id);
alter table public.visit_safety_checks enable row level security;
revoke all on public.visit_safety_checks from anon, authenticated;
grant select, insert, update, delete on public.visit_safety_checks to service_role;

-- A visit that may go ahead without a photo: the buyer chose to, or an admin said why.
create table if not exists public.visit_photo_exceptions (
  id         uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  visit_at   timestamptz,
  kind       text not null check (kind in ('buyer_waived', 'admin_override')),
  reason     text,
  created_by uuid not null,
  created_at timestamptz not null default timezone('utc', now())
);
alter table public.visit_photo_exceptions enable row level security;
revoke all on public.visit_photo_exceptions from anon, authenticated;
grant select, insert on public.visit_photo_exceptions to service_role;

-- Each reminder or clean-up job is queued once.
create table if not exists public.visit_photo_notices (
  booking_id uuid not null references public.bookings (id) on delete cascade,
  kind       text not null,
  visit_key  text not null,
  created_at timestamptz not null default timezone('utc', now()),
  primary key (booking_id, kind, visit_key)
);
alter table public.visit_photo_notices enable row level security;
revoke all on public.visit_photo_notices from anon, authenticated;
grant select, insert on public.visit_photo_notices to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('visit-photos', 'visit-photos', false, 2097152, array['image/jpeg'])
on conflict (id) do update set public = false;

create or replace function public.can_upload_visit_photo(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.visit_safety_checks c
                  where c.storage_path = p_name and c.status = 'pending' and c.vendor_user_id = auth.uid());
$$;
revoke all on function public.can_upload_visit_photo(text) from public, anon;
grant execute on function public.can_upload_visit_photo(text) to authenticated, service_role;
drop policy if exists visit_photos_vendor_insert on storage.objects;
create policy visit_photos_vendor_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'visit-photos' and public.can_upload_visit_photo(name));

-- Rules ------------------------------------------------------------------------------------------
create or replace function public.visit_photo_required(p_booking_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  b public.bookings;
  v_request public.requests;
begin
  if not (select enabled from public.visit_photo_settings where id = 'default') then
    return false;
  end if;
  select * into b from public.bookings where id = p_booking_id;
  if not found or b.current_stage is null or b.current_stage not in ('visit', 'service') then
    return false;
  end if;
  select r.* into v_request from public.missions m join public.requests r on r.id = m.request_id where m.id = b.mission_id;
  return coalesce((select c.visit_safety_check from public.catalog_service_rules c
                    where c.category_slug = v_request.category_slug
                      and c.service_slug = public.quote_service_slug(v_request.id, null)), 'required') = 'required';
end;
$$;
revoke all on function public.visit_photo_required(uuid) from public, anon, authenticated;
grant execute on function public.visit_photo_required(uuid) to service_role;

-- A photo (or an exception) counts for a visit within the validity hours of the one it was made for.
-- A job has no visit time, so its photo counts for that many hours after it was taken, and for good
-- once the job has started.
create or replace function public.visit_photo_ok(p_booking_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with b as (select * from public.bookings where id = p_booking_id),
       s as (select make_interval(hours => validity_hours) as valid from public.visit_photo_settings where id = 'default')
  select exists (
      select 1 from public.visit_safety_checks c, b, s
       where c.booking_id = b.id and c.status in ('scanning', 'sent', 'buyer_confirmed')
         and case when b.current_stage = 'visit'
                  then c.visit_kind = 'inspection' and b.visit_scheduled_at between c.visit_at - s.valid and c.visit_at + s.valid
                  else c.visit_kind = 'service' and (b.started_at is not null or c.captured_at > timezone('utc', now()) - s.valid) end)
    or exists (
      select 1 from public.visit_photo_exceptions e, b, s
       where e.booking_id = b.id
         and case when b.current_stage = 'visit'
                  then b.visit_scheduled_at between e.visit_at - s.valid and e.visit_at + s.valid
                  else e.visit_at is null end);
$$;
revoke all on function public.visit_photo_ok(uuid) from public, anon, authenticated;
grant execute on function public.visit_photo_ok(uuid) to service_role;

insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('visit_photo_requested', null, 'Send your visit photo', 'The buyer needs to see who is coming. Take the photo in the booking.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_photo_sent', null, 'See who is coming', 'Open the booking to check the person before they arrive.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_photo_missing_buyer', null, 'No visit photo yet', 'You can move the visit, cancel with a refund, or go ahead without the photo.', '/app/requests/', '["in_app","push"]'::jsonb, null),
  ('visit_photo_missing_vendor', null, 'Your visit photo is missing', 'You cannot check in without it. Send it now.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_photo_refused_vendor', null, 'The buyer said it is not the person', 'The booking is cancelled and our team is checking it.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null),
  ('visit_photo_retake_vendor', null, 'Take your visit photo again', 'The photo could not be accepted.', '/vendor/bookings/', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

-- Sent outside the 24-hour window once Meta approves it. A link only: the photo is never sent.
insert into public.whatsapp_templates (
  name, language_code, category, body, variable_names, buttons, example_values,
  audience, notification_event, plan_requirement, status
) values (
  'askalert_visit_photo_ready', 'en', 'UTILITY',
  'Hi {{name}}, {{vendor_first_name}} sent a photo of who is coming for {{service}}, booking {{booking_ref}}. Open the booking to check it before they arrive.',
  array['name','vendor_first_name','service','booking_ref'],
  '[{"type":"url","text":"See who is coming","url":"https://www.askalert.com/app/requests"}]'::jsonb,
  '{"name":"Ada","vendor_first_name":"Chidi","service":"AC servicing","booking_ref":"BK-936324"}'::jsonb,
  'buyer', 'visit_photo_ready', null, 'draft'
)
on conflict (name, language_code) do nothing;

create or replace function public.visit_photo_notify(p_user uuid, p_mode text, p_key text, p_booking_id uuid, p_suffix text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.notify(p_user::text, p_mode, p_key, jsonb_build_object('booking_id', p_booking_id),
    null, p_key || ':' || p_booking_id::text || ':' || p_suffix, p_booking_id::text, null);
exception when others then
  null; -- A notification problem never stops the booking.
end;
$$;
revoke all on function public.visit_photo_notify(uuid, text, text, uuid, text) from public, anon, authenticated;

-- What each side sees ----------------------------------------------------------------------------
create or replace function public.get_visit_check(p_booking_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  b       public.bookings;
  s       public.visit_photo_settings;
  c       public.visit_safety_checks;
  v_role  text;
  v_kind  text;
  v_at    timestamptz;
  v_open  boolean;
  v_ok    boolean;
  v_used  integer;
  v_now   timestamptz := timezone('utc', now());
begin
  select * into b from public.bookings where id = p_booking_id;
  v_role := case when b.buyer_user_id = v_uid then 'buyer' when b.vendor_user_id = v_uid then 'vendor'
                 when public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then 'admin' end;
  if b.id is null or v_uid is null or v_role is null then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into s from public.visit_photo_settings where id = 'default';
  v_kind := case when b.current_stage = 'service' then 'service' else 'inspection' end;
  v_at := case when b.current_stage = 'visit' then b.visit_scheduled_at end;
  v_open := b.current_stage = 'service'
            or (v_at is not null and v_now >= v_at - make_interval(hours => s.opens_hours_before));
  v_ok := public.visit_photo_ok(b.id);
  select * into c from public.visit_safety_checks x
   where x.booking_id = b.id and x.status <> 'pending'
     and (v_role <> 'buyer' or x.status in ('sent', 'buyer_confirmed', 'buyer_rejected'))
   order by x.captured_at desc nulls last limit 1;
  select count(*)::integer into v_used from public.visit_safety_checks x
   where x.booking_id = b.id and x.visit_kind = v_kind and x.status <> 'pending' and x.visit_at is not distinct from v_at;
  return jsonb_build_object(
    'required', public.visit_photo_required(b.id),
    'role', v_role,
    'visit_kind', v_kind,
    'visit_at', v_at,
    'open', coalesce(v_open, false),
    'opens_at', v_at - make_interval(hours => s.opens_hours_before),
    'satisfied', coalesce(v_ok, false),
    'captures_left', greatest(1 + s.retake_limit - v_used, 0),
    -- The buyer's choices appear once the photo is late.
    'late', not coalesce(v_ok, false) and b.started_at is null
            and (b.current_stage = 'service'
                 or (b.arrived_at is null and v_at is not null and v_now >= v_at - make_interval(mins => s.min_minutes_before))),
    'company', (select vp.display_name from public.vendor_profiles vp where vp.id = b.vendor_profile_id),
    'booking_ref', 'BK-' || upper(substr(replace(b.id::text, '-', ''), 1, 6)),
    'check', case when c.id is null then null else jsonb_build_object(
      'id', c.id, 'status', c.status, 'visitor_first_name', c.visitor_first_name, 'is_owner', c.is_owner,
      'captured_at', c.captured_at, 'visit_at', c.visit_at, 'deleted', c.deleted_at is not null,
      -- Only a comparison that ran and passed, for the owner, ever shows as a match.
      'matched', c.is_owner and c.face_match_status = 'matched') end);
end;
$$;
revoke all on function public.get_visit_check(uuid) from public, anon;
grant execute on function public.get_visit_check(uuid) to authenticated;

-- The vendor's capture ----------------------------------------------------------------------------
create or replace function public.vendor_start_visit_photo(
  p_booking_id uuid, p_first_name text, p_is_owner boolean, p_face_checked boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  b       public.bookings;
  v_state jsonb;
  v_name  text := btrim(coalesce(p_first_name, ''));
  v_id    uuid := gen_random_uuid();
  v_path  text;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or v_uid is null or b.vendor_user_id is distinct from v_uid then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if not public.visit_photo_required(b.id) then
    raise exception 'visit_photo_not_needed' using errcode = '22023';
  end if;
  v_state := public.get_visit_check(b.id);
  if not (v_state->>'open')::boolean then
    raise exception 'visit_photo_not_open' using errcode = '22023';
  end if;
  if (v_state->>'captures_left')::integer <= 0 then
    raise exception 'visit_photo_retake_limit' using errcode = '22023';
  end if;
  if char_length(v_name) not between 2 and 40 or v_name !~ '^[[:alpha:]][[:alpha:] .''-]*$' then
    raise exception 'visitor_name_invalid' using errcode = '22023';
  end if;
  v_path := b.id::text || '/' || v_id::text || '.jpg';
  delete from public.visit_safety_checks where booking_id = b.id and status = 'pending';
  insert into public.visit_safety_checks
    (id, booking_id, visit_kind, visit_at, vendor_profile_id, vendor_user_id, visitor_first_name, is_owner,
     storage_path, face_count_checked)
  values (v_id, b.id, v_state->>'visit_kind', (v_state->>'visit_at')::timestamptz, b.vendor_profile_id, v_uid, v_name,
          coalesce(p_is_owner, false), v_path, coalesce(p_face_checked, false));
  return jsonb_build_object('check_id', v_id, 'path', v_path);
end;
$$;
revoke all on function public.vendor_start_visit_photo(uuid, text, boolean, boolean) from public, anon;
grant execute on function public.vendor_start_visit_photo(uuid, text, boolean, boolean) to authenticated;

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

-- The scan job reports back.
create or replace function public.record_visit_photo_scan(p_check_id uuid, p_clean boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.visit_safety_checks;
  b public.bookings;
begin
  select * into c from public.visit_safety_checks where id = p_check_id for update;
  if not found or c.status <> 'scanning' then
    return;
  end if;
  select * into b from public.bookings where id = c.booking_id;
  if p_clean then
    update public.visit_safety_checks set status = 'sent' where id = c.id;
    perform public.booking_write_event(b.id, 'visit_photo_sent', 'vendor', null,
      jsonb_build_object('check_id', c.id), 'visit_photo_sent:' || c.id::text);
    perform public.visit_photo_notify(b.buyer_user_id, 'buyer', 'visit_photo_sent', b.id, c.id::text);
  else
    update public.visit_safety_checks set status = 'expired' where id = c.id;
    perform public.enqueue_job(jsonb_build_object('type', 'delete_visit_photo', 'check_id', c.id));
    perform public.visit_photo_notify(b.vendor_user_id, 'vendor', 'visit_photo_retake_vendor', b.id, c.id::text);
  end if;
end;
$$;
revoke all on function public.record_visit_photo_scan(uuid, boolean) from public, anon, authenticated;
grant execute on function public.record_visit_photo_scan(uuid, boolean) to service_role;

-- The path of a photo this person may look at now. A path alone opens nothing: the bucket has no
-- read policy, so only the visit-photo function (service role) can turn it into a short link.
create or replace function public.visit_photo_view(p_check_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.visit_safety_checks;
  b public.bookings;
  v_admin boolean := public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']);
begin
  select * into c from public.visit_safety_checks where id = p_check_id;
  select * into b from public.bookings where id = c.booking_id;
  if c.id is null or auth.uid() is null or c.deleted_at is not null
     or not (v_admin or (b.buyer_user_id = auth.uid() and c.status in ('sent', 'buyer_confirmed', 'buyer_rejected'))) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_admin and b.buyer_user_id is distinct from auth.uid() then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (auth.uid()::text, 'visit_photo_viewed', 'visit_safety_checks', c.id, jsonb_build_object('booking_id', c.booking_id));
  end if;
  return jsonb_build_object('path', c.storage_path);
end;
$$;
revoke all on function public.visit_photo_view(uuid) from public, anon;
grant execute on function public.visit_photo_view(uuid) to authenticated;

-- The buyer ---------------------------------------------------------------------------------------
-- Ends the booking because of the vendor. The refund waits for approval, like every refund.
create or replace function public.visit_photo_cancel(p_booking_id uuid, p_reason_code text, p_rule text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.bookings;
  p record;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  update public.payouts set frozen = true where booking_id = b.id and status = 'pending';
  perform set_config('askalert.system_refund', '1', true);
  for p in
    select py.id from public.payments py
     where (py.booking_id = b.id or (b.inspection_booking_id is not null and py.inspection_booking_id = b.inspection_booking_id))
       and py.status in ('paid', 'partially_refunded')
  loop
    begin
      perform public.refund_booking_payment(p.id, p_reason_code, 'Visit photo', null);
    exception when sqlstate '22023' then
      null; -- Nothing left to refund on this payment.
    end;
  end loop;
  perform set_config('askalert.system_refund', '', true);
  perform public.booking_advance_stage(b.id, 'cancelled', 'buyer', b.state_version, 'booking_cancelled', null,
    jsonb_build_object('rule', p_rule), p_rule || ':' || b.id::text);
  update public.payouts set frozen = true where booking_id = b.id and status = 'pending';
end;
$$;
revoke all on function public.visit_photo_cancel(uuid, text, text) from public, anon, authenticated;

create or replace function public.buyer_respond_visit_photo(p_check_id uuid, p_is_the_person boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.visit_safety_checks;
  b public.bookings;
begin
  select * into c from public.visit_safety_checks where id = p_check_id for update;
  select * into b from public.bookings where id = c.booking_id;
  if c.id is null or auth.uid() is null or b.buyer_user_id is distinct from auth.uid() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_is_the_person is null or b.current_stage not in ('visit', 'service') or c.status not in ('sent', 'buyer_confirmed') then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  update public.visit_safety_checks
     set status = case when p_is_the_person then 'buyer_confirmed' else 'buyer_rejected' end,
         buyer_response_at = timezone('utc', now())
   where id = c.id;
  if p_is_the_person then
    return jsonb_build_object('ok', true);
  end if;
  perform public.booking_write_event(b.id, 'visit_photo_refused', 'buyer', null,
    jsonb_build_object('check_id', c.id), 'visit_photo_refused:' || c.id::text);
  perform public.visit_photo_cancel(b.id, 'wrong_person', 'visit_photo_refused');
  perform public.visit_photo_notify(b.vendor_user_id, 'vendor', 'visit_photo_refused_vendor', b.id, c.id::text);
  begin
    perform public.notify_admins('system', 'A buyer says the visitor is not the person',
      'The booking is cancelled and the refund waits for approval.', 'booking', b.id::text, '/admin/disputes/',
      'visit_photo_refused:' || c.id::text, 'role', 'critical', 'admin_operations');
  exception when others then null;
  end;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.buyer_respond_visit_photo(uuid, boolean) from public, anon;
grant execute on function public.buyer_respond_visit_photo(uuid, boolean) to authenticated;

-- With the photo late: go ahead without it, or cancel. (Moving the visit uses the usual reschedule.)
create or replace function public.buyer_decide_missing_photo(p_booking_id uuid, p_choice text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.bookings;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or auth.uid() is null or b.buyer_user_id is distinct from auth.uid() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if not public.visit_photo_required(b.id) or not (public.get_visit_check(b.id)->>'late')::boolean then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  if p_choice = 'proceed' then
    insert into public.visit_photo_exceptions (booking_id, visit_at, kind, created_by)
    values (b.id, case when b.current_stage = 'visit' then b.visit_scheduled_at end, 'buyer_waived', auth.uid());
    perform public.booking_write_event(b.id, 'visit_photo_waived', 'buyer', null, '{}',
      'visit_photo_waived:' || b.id::text || ':' || coalesce(b.visit_scheduled_at::text, 'job'));
  elsif p_choice = 'cancel' then
    perform public.visit_photo_cancel(b.id, 'vendor_cancelled', 'visit_photo_missing_cancel');
  else
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.buyer_decide_missing_photo(uuid, text) from public, anon;
grant execute on function public.buyer_decide_missing_photo(uuid, text) to authenticated;

-- With the photo late, the buyer may move the visit whatever the reschedule limit and cut-off say.
create or replace function public.visit_photo_late(p_booking_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.bookings b, public.visit_photo_settings s
     where b.id = p_booking_id and s.id = 'default' and b.current_stage = 'visit' and b.arrived_at is null
       and b.visit_scheduled_at is not null
       and timezone('utc', now()) >= b.visit_scheduled_at - make_interval(mins => s.min_minutes_before))
    and public.visit_photo_required(p_booking_id) and not public.visit_photo_ok(p_booking_id);
$$;
revoke all on function public.visit_photo_late(uuid) from public, anon, authenticated;
grant execute on function public.visit_photo_late(uuid) to service_role;

do $do$
declare
  v_def text := pg_get_functiondef('public.booking_propose_visit_change(uuid, timestamptz, text)'::regprocedure);
  v_new text;
begin
  v_new := replace(v_def, 's.reschedule_limit then', 's.reschedule_limit and not (v_role = ''buyer'' and public.visit_photo_late(b.id)) then');
  v_new := replace(v_new, 'reschedule_cutoff_hours) < timezone(''utc'', now()) then', 'reschedule_cutoff_hours) < timezone(''utc'', now()) and not (v_role = ''buyer'' and public.visit_photo_late(b.id)) then');
  if v_new = v_def then raise exception 'booking_propose_visit_change not patched'; end if;
  execute v_new;
end
$do$;

-- Gates -------------------------------------------------------------------------------------------
-- Only the vendor of the booking is told a photo is missing; anyone else is refused underneath.
create or replace function public.visit_photo_gate(p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.bookings b where b.id = p_booking_id and b.vendor_user_id = auth.uid())
     and public.visit_photo_required(p_booking_id) and not public.visit_photo_ok(p_booking_id) then
    raise exception 'visit_photo_required' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.visit_photo_gate(uuid) from public, anon, authenticated;
grant execute on function public.visit_photo_gate(uuid) to service_role;

alter function public.booking_vendor_arrive(uuid, text) rename to booking_vendor_arrive_pre42;
revoke all on function public.booking_vendor_arrive_pre42(uuid, text) from public, anon, authenticated;
grant execute on function public.booking_vendor_arrive_pre42(uuid, text) to service_role;
create or replace function public.booking_vendor_arrive(p_booking_id uuid, p_code text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Already checked in: only the buyer's code is being added.
  if not exists (select 1 from public.bookings b where b.id = p_booking_id and b.arrived_at is not null) then
    perform public.visit_photo_gate(p_booking_id);
  end if;
  return public.booking_vendor_arrive_pre42(p_booking_id, p_code);
end;
$$;
revoke all on function public.booking_vendor_arrive(uuid, text) from public, anon;
grant execute on function public.booking_vendor_arrive(uuid, text) to authenticated, service_role;

alter function public.booking_vendor_mark_visit_done(uuid, integer) rename to booking_vendor_mark_visit_done_pre42;
revoke all on function public.booking_vendor_mark_visit_done_pre42(uuid, integer) from public, anon, authenticated;
grant execute on function public.booking_vendor_mark_visit_done_pre42(uuid, integer) to service_role;
create or replace function public.booking_vendor_mark_visit_done(p_booking_id uuid, p_state_version integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.bookings b where b.id = p_booking_id and b.arrived_at is not null) then
    perform public.visit_photo_gate(p_booking_id);
  end if;
  return public.booking_vendor_mark_visit_done_pre42(p_booking_id, p_state_version);
end;
$$;
revoke all on function public.booking_vendor_mark_visit_done(uuid, integer) from public, anon;
grant execute on function public.booking_vendor_mark_visit_done(uuid, integer) to authenticated, service_role;

alter function public.vendor_start_booking(uuid) rename to vendor_start_booking_pre42;
revoke all on function public.vendor_start_booking_pre42(uuid) from public, anon, authenticated;
grant execute on function public.vendor_start_booking_pre42(uuid) to service_role;
create or replace function public.vendor_start_booking(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.visit_photo_gate(p_booking_id);
  return public.vendor_start_booking_pre42(p_booking_id);
end;
$$;
revoke all on function public.vendor_start_booking(uuid) from public, anon;
grant execute on function public.vendor_start_booking(uuid) to authenticated, service_role;

alter function public.booking_vendor_mark_job_done(uuid, integer) rename to booking_vendor_mark_job_done_pre42;
revoke all on function public.booking_vendor_mark_job_done_pre42(uuid, integer) from public, anon, authenticated;
grant execute on function public.booking_vendor_mark_job_done_pre42(uuid, integer) to service_role;
create or replace function public.booking_vendor_mark_job_done(p_booking_id uuid, p_state_version integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  -- A job started with a photo may finish after the photo's validity hours.
  if not exists (select 1 from public.visit_safety_checks c
                  where c.booking_id = p_booking_id and c.visit_kind = 'service'
                    and c.status in ('scanning', 'sent', 'buyer_confirmed')) then
    perform public.visit_photo_gate(p_booking_id);
  end if;
  return public.booking_vendor_mark_job_done_pre42(p_booking_id, p_state_version);
end;
$$;
revoke all on function public.booking_vendor_mark_job_done(uuid, integer) from public, anon;
grant execute on function public.booking_vendor_mark_job_done(uuid, integer) to authenticated, service_role;

-- Reminders and clean-up -----------------------------------------------------------------------------
create or replace function public.process_visit_photo_timers()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  s     public.visit_photo_settings;
  r     record;
  v_now timestamptz := timezone('utc', now());
  v_new integer;
begin
  select * into s from public.visit_photo_settings where id = 'default';
  if s.enabled then
    for r in
      select b.id, b.buyer_user_id, b.vendor_user_id,
             coalesce(case when b.current_stage = 'visit' then b.visit_scheduled_at::text end, 'job') as visit_key,
             k.kind
        from public.bookings b
        cross join (values ('open'), ('reminder'), ('missing')) as k(kind)
       where b.current_stage in ('visit', 'service') and b.started_at is null
         and (b.current_stage = 'service' or b.arrived_at is null)
         and case
           when b.current_stage = 'service' then k.kind = 'open'
           when b.visit_scheduled_at is null or b.visit_scheduled_at < v_now then false
           when k.kind = 'open' then v_now >= b.visit_scheduled_at - make_interval(hours => s.opens_hours_before)
           when k.kind = 'reminder' then v_now >= b.visit_scheduled_at - interval '2 hours'
           else v_now >= b.visit_scheduled_at - make_interval(mins => s.min_minutes_before) end
    loop
      continue when not public.visit_photo_required(r.id) or public.visit_photo_ok(r.id);
      insert into public.visit_photo_notices (booking_id, kind, visit_key) values (r.id, r.kind, r.visit_key)
      on conflict do nothing;
      get diagnostics v_new = row_count;
      continue when v_new = 0;
      if r.kind = 'missing' then
        perform public.visit_photo_notify(r.buyer_user_id, 'buyer', 'visit_photo_missing_buyer', r.id, r.visit_key);
        perform public.visit_photo_notify(r.vendor_user_id, 'vendor', 'visit_photo_missing_vendor', r.id, r.visit_key);
      else
        perform public.visit_photo_notify(r.vendor_user_id, 'vendor', 'visit_photo_requested', r.id, r.kind || r.visit_key);
        if r.kind = 'open' then
          perform public.booking_write_event(r.id, 'visit_photo_requested', 'system', null, '{}',
            'visit_photo_requested:' || r.id::text || ':' || r.visit_key);
        end if;
      end if;
    end loop;
  end if;

  -- Deleted after the retention period, unless the booking is disputed or a report is not reviewed.
  for r in
    select c.id, c.booking_id from public.visit_safety_checks c join public.bookings b on b.id = c.booking_id
     where c.deleted_at is null
       and ((b.current_stage in ('done', 'cancelled', 'expired') and b.updated_at < v_now - make_interval(days => s.retention_days)
             and not (c.status = 'buyer_rejected' and c.report_reviewed_at is null))
         or (c.status = 'pending' and c.created_at < v_now - interval '1 day'))
  loop
    insert into public.visit_photo_notices (booking_id, kind, visit_key)
    values (r.booking_id, 'delete', r.id::text)
    on conflict do nothing;
    get diagnostics v_new = row_count;
    continue when v_new = 0;
    perform public.enqueue_job(jsonb_build_object('type', 'delete_visit_photo', 'check_id', r.id));
  end loop;
end;
$$;
revoke all on function public.process_visit_photo_timers() from public, anon, authenticated;
grant execute on function public.process_visit_photo_timers() to service_role;

alter function public.process_booking_timers() rename to process_booking_timers_pre42;
revoke all on function public.process_booking_timers_pre42() from public, anon, authenticated;
grant execute on function public.process_booking_timers_pre42() to service_role;
create or replace function public.process_booking_timers()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.process_booking_timers_pre42();
  perform public.process_visit_photo_timers();
end;
$$;
revoke all on function public.process_booking_timers() from public, anon, authenticated;
grant execute on function public.process_booking_timers() to service_role;

-- Admin -------------------------------------------------------------------------------------------
create or replace function public.admin_visit_photo_desk()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'settings', (select to_jsonb(s) - 'id' - 'updated_by' - 'updated_at' from public.visit_photo_settings s where s.id = 'default'),
    'reports', coalesce((
      select jsonb_agg(jsonb_build_object('check_id', c.id, 'booking_id', c.booking_id, 'reported_at', c.buyer_response_at,
               'visitor_first_name', c.visitor_first_name, 'is_owner', c.is_owner, 'deleted', c.deleted_at is not null,
               'vendor_name', (select vp.display_name from public.vendor_profiles vp where vp.id = c.vendor_profile_id))
             order by c.buyer_response_at)
        from public.visit_safety_checks c where c.status = 'buyer_rejected' and c.report_reviewed_at is null), '[]'::jsonb),
    'services_without', coalesce((
      select jsonb_agg(r.category_slug || '/' || r.service_slug order by r.category_slug, r.service_slug)
        from public.catalog_service_rules r where r.visit_safety_check = 'none'), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_visit_photo_desk() from public, anon;
grant execute on function public.admin_visit_photo_desk() to authenticated;

create or replace function public.admin_set_visit_photo_settings(p_settings jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  update public.visit_photo_settings set
     enabled = coalesce((p_settings->>'enabled')::boolean, enabled),
     opens_hours_before = coalesce((p_settings->>'opens_hours_before')::integer, opens_hours_before),
     min_minutes_before = coalesce((p_settings->>'min_minutes_before')::integer, min_minutes_before),
     validity_hours = coalesce((p_settings->>'validity_hours')::integer, validity_hours),
     retake_limit = coalesce((p_settings->>'retake_limit')::integer, retake_limit),
     retention_days = coalesce((p_settings->>'retention_days')::integer, retention_days),
     updated_by = auth.uid(), updated_at = timezone('utc', now())
   where id = 'default';
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'visit_photo_settings_set', 'visit_photo_settings', null, p_settings);
end;
$$;
revoke all on function public.admin_set_visit_photo_settings(jsonb) from public, anon;
grant execute on function public.admin_set_visit_photo_settings(jsonb) to authenticated;

create or replace function public.admin_set_visit_photo_rule(p_category_slug text, p_service_slug text, p_rule text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_rule is null or p_rule not in ('required', 'none') or coalesce(p_category_slug, '') = '' or coalesce(p_service_slug, '') = '' then
    raise exception 'invalid_outcome' using errcode = '22023';
  end if;
  insert into public.catalog_service_rules (category_slug, service_slug, visit_safety_check)
  values (p_category_slug, p_service_slug, p_rule)
  on conflict (category_slug, service_slug) do update set visit_safety_check = excluded.visit_safety_check;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'visit_photo_rule_set', 'catalog_service_rules', null,
          jsonb_build_object('category', p_category_slug, 'service', p_service_slug, 'rule', p_rule));
end;
$$;
revoke all on function public.admin_set_visit_photo_rule(text, text, text) from public, anon;
grant execute on function public.admin_set_visit_photo_rule(text, text, text) to authenticated;

create or replace function public.admin_override_visit_photo(p_booking_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.bookings;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 10 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select * into b from public.bookings where id = p_booking_id;
  if not found or b.current_stage not in ('visit', 'service') then
    raise exception 'wrong_stage' using errcode = '22023';
  end if;
  insert into public.visit_photo_exceptions (booking_id, visit_at, kind, reason, created_by)
  values (b.id, case when b.current_stage = 'visit' then b.visit_scheduled_at end, 'admin_override', left(btrim(p_reason), 500), auth.uid());
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'visit_photo_override', 'bookings', b.id, jsonb_build_object('reason', left(btrim(p_reason), 500)));
end;
$$;
revoke all on function public.admin_override_visit_photo(uuid, text) from public, anon;
grant execute on function public.admin_override_visit_photo(uuid, text) to authenticated;

create or replace function public.admin_review_visit_photo(p_check_id uuid, p_note text, p_strike boolean default false)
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
  update public.visit_safety_checks
     set report_reviewed_at = timezone('utc', now()), report_reviewed_by = auth.uid(), report_note = left(btrim(coalesce(p_note, '')), 500)
   where id = p_check_id and status = 'buyer_rejected' and report_reviewed_at is null
  returning * into c;
  if c.id is null then
    raise exception 'entry_not_open' using errcode = '22023';
  end if;
  if p_strike then
    perform public.booking_add_vendor_strike(c.booking_id, 'wrong_person');
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'visit_photo_report_reviewed', 'visit_safety_checks', c.id, jsonb_build_object('strike', p_strike));
end;
$$;
revoke all on function public.admin_review_visit_photo(uuid, text, boolean) from public, anon;
grant execute on function public.admin_review_visit_photo(uuid, text, boolean) to authenticated;
