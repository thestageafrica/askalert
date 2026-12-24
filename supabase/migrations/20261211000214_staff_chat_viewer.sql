-- =============================================================================
-- Staff chat viewer for the Relay pilot.
--  * admin_support and admin_super open one buyer-vendor chat, with a reason, tied to a case where one exists.
--  * Staff see the aliases and the text the participants saw. No phone, email or account id is returned.
--  * Every opening writes one row to staff_chat_views. Nothing in the app can change or delete those rows.
--  * Openings per staff member per hour are limited; only admin_super changes the limit, and that is audited.
-- Down: supabase/rollbacks/20261211000214_staff_chat_viewer.down.sql
-- =============================================================================

-- No foreign keys on purpose: the record must outlive the chat and the staff account.
create table if not exists public.staff_chat_views (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null,
  conversation_id uuid not null,
  reason_code text not null check (reason_code in ('report', 'dispute', 'moderation_flag', 'support_ticket', 'safety_check')),
  note text,
  case_id uuid,
  message_count integer not null check (message_count >= 0),
  viewed_at timestamptz not null default timezone('utc', now())
);
create index if not exists staff_chat_views_staff_idx on public.staff_chat_views (staff_id, viewed_at desc);
create index if not exists staff_chat_views_conversation_idx on public.staff_chat_views (conversation_id, viewed_at desc);
alter table public.staff_chat_views enable row level security;
revoke all on public.staff_chat_views from public, anon, authenticated, service_role;
drop policy if exists staff_chat_views_no_client on public.staff_chat_views;
create policy staff_chat_views_no_client on public.staff_chat_views for all to anon, authenticated using (false) with check (false);

create or replace function public.staff_chat_views_append_only()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'append_only' using errcode = '42501';
end;
$$;
revoke all on function public.staff_chat_views_append_only() from public, anon, authenticated;
drop trigger if exists staff_chat_views_no_change on public.staff_chat_views;
create trigger staff_chat_views_no_change before update or delete on public.staff_chat_views
  for each row execute function public.staff_chat_views_append_only();
drop trigger if exists staff_chat_views_no_truncate on public.staff_chat_views;
create trigger staff_chat_views_no_truncate before truncate on public.staff_chat_views
  for each statement execute function public.staff_chat_views_append_only();

insert into public.app_settings (key, value)
values ('staff_chat_view.limit', '{"per_hour": 30}'::jsonb)
on conflict (key) do nothing;

-- Disputes that belong to one chat: its booking's cases, and claims on the request against its vendor.
create or replace function public.conversation_dispute_cases(p_conversation_id uuid)
returns table (case_id uuid, is_open boolean)
language sql stable security definer set search_path = public as $$
  with c as (
    select c.id, c.request_id, c.booking_id,
           (select p.vendor_profile_id from public.conversation_participants p
             where p.conversation_id = c.id and p.role = 'vendor' limit 1) as vendor_id
      from public.conversations c where c.id = p_conversation_id
  ), b as (
    select c.booking_id as id from c where c.booking_id is not null
    union
    select ib.booking_id from c join public.inspection_bookings ib
      on ib.request_id = c.request_id and ib.vendor_profile_id = c.vendor_id
     where ib.booking_id is not null
    union
    select bk.id from c
      join public.quotes q on q.request_id = c.request_id
      join public.bookings bk on bk.quote_id = q.id and bk.vendor_profile_id = c.vendor_id
  )
  select cl.id, cl.status in ('open', 'under_review')
    from c join public.claims cl
      on cl.booking_id in (select id from b)
      or (cl.request_id = c.request_id and (cl.vendor_profile_id is null or cl.vendor_profile_id = c.vendor_id))
  union all
  select v.id, v.status = 'open' from public.visit_cases v where v.booking_id in (select id from b)
  union all
  select j.id, j.status = 'open' from public.job_price_cases j where j.booking_id in (select id from b)
  union all
  select a.id, a.status = 'open' from public.booking_appeals a where a.booking_id in (select id from b);
$$;
revoke all on function public.conversation_dispute_cases(uuid) from public, anon, authenticated;

-- The case a viewing is tied to. With an id: that case if it belongs to the chat. Without: the newest one.
create or replace function public.staff_chat_case(p_conversation_id uuid, p_reason text, p_case_id uuid)
returns uuid
language plpgsql stable security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if p_reason = 'report' then
    select r.id into v_id from public.conversation_abuse_reports r
     where r.conversation_id = p_conversation_id and (p_case_id is null or r.id = p_case_id)
     order by r.created_at desc limit 1;
  elsif p_reason = 'dispute' then
    select d.case_id into v_id from public.conversation_dispute_cases(p_conversation_id) d
     where p_case_id is null or d.case_id = p_case_id
     order by d.is_open desc limit 1;
  elsif p_reason = 'moderation_flag' then
    select v.message_id into v_id from public.moderation_verdicts v join public.messages m on m.id = v.message_id
     where m.conversation_id = p_conversation_id and v.category not in ('none', 'error')
       and (p_case_id is null or v.message_id = p_case_id)
     order by v.created_at desc limit 1;
  elsif p_reason = 'support_ticket' then
    select t.id into v_id from public.support_tickets t
     where t.id = p_case_id
       and t.user_id in (
         select coalesce(p.user_id, vp.user_id) from public.conversation_participants p
           left join public.vendor_profiles vp on vp.id = p.vendor_profile_id
          where p.conversation_id = p_conversation_id);
  end if;
  return v_id;
end;
$$;
revoke all on function public.staff_chat_case(uuid, text, uuid) from public, anon, authenticated;

create or replace function public.admin_open_conversation(
  p_conversation_id uuid,
  p_reason_code text,
  p_note text default null,
  p_case_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_note text;
  v_case uuid;
  v_ref text;
  v_buyer text;
  v_vendor text;
  v_rows jsonb;
  v_limit int;
  v_view uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_reason_code is null or p_reason_code not in ('report', 'dispute', 'moderation_flag', 'support_ticket', 'safety_check') then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  -- A safety check has no case behind it, so it needs the note.
  v_note := public.admin_reason_clean(p_note, p_reason_code = 'safety_check');

  select r.request_ref into v_ref
    from public.conversations c left join public.requests r on r.id = c.request_id
   where c.id = p_conversation_id and c.kind = 'buyer_vendor';
  if not found then
    raise exception 'conversation_not_found' using errcode = 'P0002';
  end if;
  if p_reason_code <> 'safety_check' then
    v_case := public.staff_chat_case(p_conversation_id, p_reason_code, p_case_id);
    if v_case is null then
      raise exception 'case_not_found' using errcode = 'P0002';
    end if;
  end if;

  -- One at a time per staff member, so parallel calls cannot pass the limit.
  perform pg_advisory_xact_lock(hashtextextended('staff_chat_view:' || v_uid::text, 0));
  select coalesce((value->>'per_hour')::int, 30) into v_limit from public.app_settings where key = 'staff_chat_view.limit';
  if (select count(*) from public.staff_chat_views
       where staff_id = v_uid and viewed_at > timezone('utc', now()) - interval '1 hour') >= coalesce(v_limit, 30) then
    raise exception 'rate_limited' using errcode = '54000';
  end if;

  -- The same aliases each side sees for the other.
  select case when nullif(btrim(p.display_name), '') is null then 'Buyer'
              else 'Buyer · ' || left(split_part(public.mask_contact_text(p.display_name), ' ', 1), 24) end
    into v_buyer
    from public.conversation_participants cp join public.profiles p on p.id = cp.user_id
   where cp.conversation_id = p_conversation_id and cp.role = 'buyer' limit 1;
  select public.mask_contact_text(coalesce(
           nullif(split_part(coalesce(vp.display_name, ''), ' ', 1), ''), nullif(vp.business_name, ''), 'Vendor'))
    into v_vendor
    from public.conversation_participants cp join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
   where cp.conversation_id = p_conversation_id and cp.role = 'vendor' limit 1;

  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.seq), '[]'::jsonb) into v_rows
    from (
      select m.id, m.seq, m.sender_role as role,
             public.mask_contact_text(
               case when m.status in ('under_review', 'review_blocked')
                    then coalesce((select mr.held_body from public.moderation_reviews mr where mr.message_id = m.id), '')
                    else coalesce(m.body, '') end) as body,
             m.status, m.filtered, m.created_at as at,
             m.status in ('under_review', 'review_blocked') as not_delivered,
             v.category as flag, k.mark,
             public.chat_message_photos(m.id) as photos
        from public.messages m
        left join public.moderation_verdicts v on v.message_id = m.id and v.category not in ('none', 'error')
        left join public.moderation_verdict_marks k on k.message_id = m.id
       where m.conversation_id = p_conversation_id
       order by m.seq desc
       limit 500
    ) x;

  insert into public.staff_chat_views (staff_id, conversation_id, reason_code, note, case_id, message_count)
  values (v_uid, p_conversation_id, p_reason_code, v_note, v_case, jsonb_array_length(v_rows))
  returning id into v_view;

  return jsonb_build_object(
    'view_id', v_view, 'conversation_id', p_conversation_id, 'request_ref', v_ref,
    'buyer_label', coalesce(v_buyer, 'Buyer'), 'vendor_label', coalesce(v_vendor, 'Vendor'), 'messages', v_rows);
end;
$$;
revoke all on function public.admin_open_conversation(uuid, text, text, uuid) from public, anon;
grant execute on function public.admin_open_conversation(uuid, text, text, uuid) to authenticated;

create or replace function public.admin_list_chat_views(p_staff_id uuid default null, p_conversation_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'per_hour', (select (value->>'per_hour')::int from public.app_settings where key = 'staff_chat_view.limit'),
    'views', coalesce((
      select jsonb_agg(row_to_json(t)::jsonb order by t.viewed_at desc)
        from (select s.id, s.staff_id, coalesce(nullif(btrim(p.display_name), ''), 'Staff') as staff_name,
                     s.conversation_id, s.reason_code, s.note, s.case_id, s.message_count, s.viewed_at
                from public.staff_chat_views s left join public.profiles p on p.id = s.staff_id
               where (p_staff_id is null or s.staff_id = p_staff_id)
                 and (p_conversation_id is null or s.conversation_id = p_conversation_id)
               order by s.viewed_at desc limit 200) t), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_list_chat_views(uuid, uuid) from public, anon;
grant execute on function public.admin_list_chat_views(uuid, uuid) to authenticated;

create or replace function public.admin_set_chat_view_limit(p_per_hour integer, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_per_hour is null or p_per_hour < 1 or p_per_hour > 500 then
    raise exception 'limit_out_of_range' using errcode = '22023';
  end if;
  v_reason := public.admin_reason_clean(p_reason, true);
  update public.app_settings set value = jsonb_build_object('per_hour', p_per_hour) where key = 'staff_chat_view.limit';
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'staff_chat_view_limit', 'app_settings', null,
          jsonb_build_object('per_hour', p_per_hour, 'reason', v_reason));
  return jsonb_build_object('ok', true, 'per_hour', p_per_hour);
end;
$$;
revoke all on function public.admin_set_chat_view_limit(integer, text) from public, anon;
grant execute on function public.admin_set_chat_view_limit(integer, text) to authenticated;
