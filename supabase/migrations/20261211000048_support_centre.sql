-- =============================================================================
-- Prompt 135: the Dispute/Support page (buyer and vendor) and the vendor Earnings list.
--  * One form: a dispute about a request (buyer) or a lead or booking (vendor), or general support.
--    A dispute on a live booking goes through booking_dispute, so payouts freeze as before. On a
--    finished booking it freezes what has not been paid yet.
--  * Replies: the two sides of a booking and AskAlert on a dispute; the sender and AskAlert on
--    support. A case with no booking is seen only by whoever opened it and by AskAlert.
--  * Photos: a private bucket, scanned like other uploads, seen only by the sender and AskAlert.
--  * vendor_list_earnings: every payout with the job it came from.
-- Down: supabase/rollbacks/20261211000048_support_centre.down.sql
-- =============================================================================

alter table public.support_tickets
  add column if not exists mode text not null default 'buyer' check (mode in ('buyer', 'vendor')),
  add column if not exists request_id uuid references public.requests (id) on delete set null;

alter table public.claims add column if not exists subject text;

create table if not exists public.case_messages (
  id             uuid primary key default gen_random_uuid(),
  claim_id       uuid references public.claims (id) on delete cascade,
  ticket_id      uuid references public.support_tickets (id) on delete cascade,
  author_user_id uuid not null,
  author_role    text not null check (author_role in ('buyer', 'vendor', 'admin')),
  body           text not null check (char_length(btrim(body)) between 2 and 2000),
  created_at     timestamptz not null default timezone('utc', now()),
  check (num_nonnulls(claim_id, ticket_id) = 1)
);
create index if not exists case_messages_claim_idx on public.case_messages (claim_id, created_at);
create index if not exists case_messages_ticket_idx on public.case_messages (ticket_id, created_at);
alter table public.case_messages enable row level security;
revoke all on public.case_messages from anon, authenticated;
grant select, insert, delete on public.case_messages to service_role;

-- What one side writes to the other carries no contact details. AskAlert's own replies are left as typed.
drop trigger if exists zz_mask_contact on public.case_messages;
create trigger zz_mask_contact before insert or update of body on public.case_messages
  for each row when (new.author_role <> 'admin' and new.claim_id is not null)
  execute function public.mask_contact_columns('body');
drop trigger if exists zz_mask_contact_subject on public.claims;
create trigger zz_mask_contact_subject before insert or update of subject on public.claims
  for each row execute function public.mask_contact_columns('subject');

create table if not exists public.case_attachments (
  id               uuid primary key default gen_random_uuid(),
  claim_id         uuid references public.claims (id) on delete cascade,
  ticket_id        uuid references public.support_tickets (id) on delete cascade,
  uploader_user_id uuid not null,
  storage_path     text not null unique,
  status           text not null default 'pending'
                     check (status in ('pending', 'scanning', 'clean', 'rejected', 'not_scanned')),
  created_at       timestamptz not null default timezone('utc', now()),
  check (num_nonnulls(claim_id, ticket_id) = 1)
);
create index if not exists case_attachments_claim_idx on public.case_attachments (claim_id);
create index if not exists case_attachments_ticket_idx on public.case_attachments (ticket_id);
alter table public.case_attachments enable row level security;
revoke all on public.case_attachments from anon, authenticated;
grant select, insert, update, delete on public.case_attachments to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('case-evidence', 'case-evidence', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false;

create or replace function public.can_upload_case_file(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.case_attachments a
                  where a.storage_path = p_name and a.status = 'pending' and a.uploader_user_id = auth.uid());
$$;
revoke all on function public.can_upload_case_file(text) from public, anon;
grant execute on function public.can_upload_case_file(text) to authenticated, service_role;

-- A refused file is shown to nobody. One that could not be scanned is for staff and its sender only.
create or replace function public.can_view_case_file(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.case_attachments a
                  where a.storage_path = p_name and a.status in ('clean', 'not_scanned')
                    and (a.uploader_user_id = auth.uid()
                         or public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support'])));
$$;
revoke all on function public.can_view_case_file(text) from public, anon;
grant execute on function public.can_view_case_file(text) to authenticated, service_role;

drop policy if exists case_evidence_insert on storage.objects;
create policy case_evidence_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'case-evidence' and public.can_upload_case_file(name));
drop policy if exists case_evidence_select on storage.objects;
create policy case_evidence_select on storage.objects for select to authenticated
  using (bucket_id = 'case-evidence' and public.can_view_case_file(name));

-- A case with no booking belongs to its opener; the other side never sees it.
drop policy if exists claims_participant_select on public.claims;
create policy claims_participant_select on public.claims
  for select to authenticated
  using (
    public.is_admin()
    or (buyer_user_id = auth.uid() and (booking_id is not null or opened_by_role is distinct from 'vendor'))
    or ((booking_id is not null or opened_by_role = 'vendor') and exists (
      select 1 from public.vendor_profiles vp
       where vp.id = claims.vendor_profile_id and vp.user_id = auth.uid()))
  );

create or replace function public.buyer_list_claims()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', c.id, 'request_id', c.request_id, 'booking_id', c.booking_id, 'kind', c.kind,
        'status', c.status, 'summary', c.summary, 'resolution_note', c.resolution_note,
        'created_at', c.created_at) order by c.created_at desc)
    from public.claims c
   where c.buyer_user_id = v_uid and (c.booking_id is not null or c.opened_by_role is distinct from 'vendor')), '[]'::jsonb);
end;
$$;
revoke all on function public.buyer_list_claims() from public, anon;
grant execute on function public.buyer_list_claims() to authenticated;

insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('support_case_reply', null, 'New reply', 'There is a new reply on your dispute or support message.',
   '/app/disputes/', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

create or replace function public.case_notify(p_user uuid, p_mode text, p_case uuid, p_suffix text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_user is null then
    return;
  end if;
  perform public.notify(p_user::text, p_mode, 'support_case_reply', jsonb_build_object('case_id', p_case),
    case when p_mode = 'vendor' then '/vendor/disputes/?case=' else '/app/disputes/?case=' end || p_case::text,
    'case_reply:' || p_suffix, p_case::text, null);
exception when others then
  null; -- A notification problem never stops the reply.
end;
$$;
revoke all on function public.case_notify(uuid, text, uuid, text) from public, anon, authenticated;

create or replace function public.case_notify_staff(p_case uuid, p_title text, p_suffix text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.notify_admins('system', p_title, 'Open Dispute/Support to read it.', 'claim', p_case::text,
    '/admin/disputes/?case=' || p_case::text, 'case_staff:' || p_suffix, 'role', 'info', 'admin_operations');
exception when others then
  null;
end;
$$;
revoke all on function public.case_notify_staff(uuid, text, text) from public, anon, authenticated;

-- The requests a buyer, or the leads and bookings a vendor, can raise a case about.
create or replace function public.support_options(p_mode text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_mode = 'buyer' then
    return coalesce((
      select jsonb_agg(jsonb_build_object(
          'request_id', r.id, 'ref', r.request_ref,
          'title', coalesce(nullif(btrim(r.need_payload->>'summary'), ''), nullif(btrim(r.need_payload->>'title'), ''), c.name, r.category_slug),
          'service_name', c.name, 'created_at', r.created_at,
          'booked', b.id is not null, 'stage', b.current_stage) order by r.created_at desc)
        from public.requests r
        left join public.categories c on c.slug = r.category_slug
        left join lateral (
          select bk.id, bk.current_stage from public.bookings bk join public.missions m on m.id = bk.mission_id
           where m.request_id = r.id and bk.buyer_user_id = v_uid order by bk.created_at desc limit 1) b on true
       where r.buyer_user_id = v_uid), '[]'::jsonb);
  elsif p_mode = 'vendor' then
    return coalesce((
      with mine as (select vp.id from public.vendor_profiles vp where vp.user_id = v_uid),
      linked as (
        select l.request_id from public.vendor_leads l where l.vendor_profile_id in (select id from mine) and l.status <> 'pending_send'
        union
        select m.request_id from public.bookings bk join public.missions m on m.id = bk.mission_id where bk.vendor_user_id = v_uid)
      select jsonb_agg(jsonb_build_object(
          'request_id', r.id,
          'ref', coalesce((select l.public_ref from public.vendor_leads l
                            where l.request_id = r.id and l.vendor_profile_id in (select id from mine)
                            order by l.created_at desc limit 1), r.request_ref),
          'title', coalesce(nullif(btrim(r.need_payload->>'summary'), ''), nullif(btrim(r.need_payload->>'title'), ''), c.name, r.category_slug),
          'service_name', c.name, 'created_at', r.created_at,
          'booked', b.id is not null, 'stage', b.current_stage) order by (b.id is not null) desc, r.created_at desc)
        from linked k
        join public.requests r on r.id = k.request_id
        left join public.categories c on c.slug = r.category_slug
        left join lateral (
          select bk.id, bk.current_stage from public.bookings bk join public.missions m on m.id = bk.mission_id
           where m.request_id = r.id and bk.vendor_user_id = v_uid order by bk.created_at desc limit 1) b on true), '[]'::jsonb);
  end if;
  raise exception 'invalid_mode' using errcode = '22023';
end;
$$;
revoke all on function public.support_options(text) from public, anon;
grant execute on function public.support_options(text) to authenticated;

create or replace function public.submit_support_case(
  p_mode       text,
  p_type       text,
  p_request_id uuid,
  p_category   text,
  p_subject    text,
  p_message    text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_subject text := btrim(coalesce(p_subject, ''));
  v_message text := btrim(coalesce(p_message, ''));
  v_request public.requests;
  v_vendor  uuid;
  b         public.bookings;
  v_claim   uuid;
  v_ticket  uuid;
  v_other   uuid;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode' using errcode = '22023';
  end if;
  if p_type not in ('dispute', 'support') then
    raise exception 'invalid_type' using errcode = '22023';
  end if;
  if char_length(v_subject) < 3 or char_length(v_subject) > 160 then
    raise exception 'subject_length' using errcode = '22023';
  end if;
  if char_length(v_message) < 10 or char_length(v_message) > 2000 then
    raise exception 'message_length' using errcode = '22023';
  end if;

  if p_request_id is not null then
    select * into v_request from public.requests where id = p_request_id;
    if p_mode = 'buyer' then
      if v_request.id is null or v_request.buyer_user_id is distinct from v_uid then
        raise exception 'request_not_yours' using errcode = '42501';
      end if;
      select bk.* into b from public.bookings bk join public.missions m on m.id = bk.mission_id
       where m.request_id = p_request_id and bk.buyer_user_id = v_uid order by bk.created_at desc limit 1;
      v_vendor := b.vendor_profile_id;
    else
      select bk.* into b from public.bookings bk join public.missions m on m.id = bk.mission_id
       where m.request_id = p_request_id and bk.vendor_user_id = v_uid order by bk.created_at desc limit 1;
      v_vendor := coalesce(b.vendor_profile_id,
        (select l.vendor_profile_id from public.vendor_leads l join public.vendor_profiles vp on vp.id = l.vendor_profile_id
          where l.request_id = p_request_id and vp.user_id = v_uid and l.status <> 'pending_send' limit 1));
      if v_request.id is null or v_vendor is null then
        raise exception 'request_not_yours' using errcode = '42501';
      end if;
    end if;
  end if;

  -- A handful a day is plenty for a real problem.
  if (select count(*) from public.support_tickets t where t.user_id = v_uid and t.created_at > timezone('utc', now()) - interval '1 day')
     + (select count(*) from public.claims c
          where c.created_at > timezone('utc', now()) - interval '1 day'
            and ((p_mode = 'buyer' and c.buyer_user_id = v_uid and c.opened_by_role = 'buyer')
              or (p_mode = 'vendor' and c.vendor_profile_id = v_vendor and c.opened_by_role = 'vendor'))) >= 10 then
    raise exception 'too_many_cases' using errcode = '22023';
  end if;

  if p_type = 'support' then
    insert into public.support_tickets (user_id, mode, request_id, category, subject, message)
    values (v_uid, p_mode, p_request_id,
            case when p_category in ('general', 'request', 'payment', 'vendor', 'account') then p_category else 'general' end,
            v_subject, v_message)
    returning id into v_ticket;
    perform public.case_notify_staff(v_ticket, 'A new support message', v_ticket::text);
    return jsonb_build_object('ok', true, 'kind', 'ticket', 'id', v_ticket);
  end if;

  if p_request_id is null then
    raise exception 'request_required' using errcode = '22023';
  end if;
  if exists (select 1 from public.claims c
              where c.kind = 'dispute' and c.status in ('open', 'under_review')
                and ((b.id is not null and c.booking_id = b.id)
                  or (b.id is null and c.request_id = p_request_id and c.opened_by_role = p_mode
                      and ((p_mode = 'buyer' and c.buyer_user_id = v_uid) or (p_mode = 'vendor' and c.vendor_profile_id = v_vendor))))) then
    raise exception 'already_open' using errcode = '22023';
  end if;

  if b.id is not null and b.current_stage is not null and b.current_stage not in ('done', 'cancelled', 'expired', 'disputed') then
    v_claim := (public.booking_dispute(b.id, b.state_version, v_message)->>'claim_id')::uuid;
    update public.claims set request_id = p_request_id, subject = v_subject where id = v_claim;
    return jsonb_build_object('ok', true, 'kind', 'claim', 'id', v_claim, 'payout_frozen', true);
  end if;

  insert into public.claims (request_id, booking_id, buyer_user_id, vendor_profile_id, kind, status, summary, subject, opened_by_role)
  values (p_request_id, b.id, v_request.buyer_user_id, v_vendor, 'dispute', 'open', v_message, v_subject, p_mode)
  returning id into v_claim;
  if b.id is not null then
    update public.payouts set frozen = true where booking_id = b.id and status = 'pending';
    v_other := case when p_mode = 'buyer' then b.vendor_user_id else b.buyer_user_id end;
    perform public.case_notify(v_other, case when p_mode = 'buyer' then 'vendor' else 'buyer' end, v_claim, 'opened:' || v_claim::text);
  end if;
  perform public.case_notify_staff(v_claim, 'A new dispute', v_claim::text);
  return jsonb_build_object('ok', true, 'kind', 'claim', 'id', v_claim, 'payout_frozen', b.id is not null);
end;
$$;
revoke all on function public.submit_support_case(text, text, uuid, text, text, text) from public, anon;
grant execute on function public.submit_support_case(text, text, uuid, text, text, text) to authenticated;

-- 'buyer' or 'vendor' when the caller is a party to this case, else null.
create or replace function public.case_party(p_kind text, p_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  c public.claims;
begin
  if v_uid is null then
    return null;
  end if;
  if p_kind = 'ticket' then
    return (select t.mode from public.support_tickets t where t.id = p_id and t.user_id = v_uid);
  end if;
  select * into c from public.claims where id = p_id;
  if c.id is null then
    return null;
  end if;
  if c.buyer_user_id = v_uid and (c.booking_id is not null or c.opened_by_role is distinct from 'vendor') then
    return 'buyer';
  end if;
  if (c.booking_id is not null or c.opened_by_role = 'vendor')
     and exists (select 1 from public.vendor_profiles vp where vp.id = c.vendor_profile_id and vp.user_id = v_uid) then
    return 'vendor';
  end if;
  return null;
end;
$$;
revoke all on function public.case_party(text, uuid) from public, anon, authenticated;

create or replace function public.support_case_reply(p_kind text, p_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_body   text := btrim(coalesce(p_body, ''));
  v_party  text;
  v_admin  boolean;
  c        public.claims;
  t        public.support_tickets;
  v_vendor uuid;
  v_msg    uuid;
begin
  if p_kind not in ('claim', 'ticket') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  if char_length(v_body) < 2 or char_length(v_body) > 2000 then
    raise exception 'message_length' using errcode = '22023';
  end if;
  v_party := public.case_party(p_kind, p_id);
  v_admin := v_party is null and public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']);
  if v_party is null and not v_admin then
    raise exception 'not_authorised' using errcode = '42501';
  end if;

  if p_kind = 'claim' then
    select * into c from public.claims where id = p_id for update;
    if c.id is null then
      raise exception 'case_not_found' using errcode = 'P0002';
    end if;
    if not v_admin and c.status not in ('open', 'under_review') then
      raise exception 'case_closed' using errcode = '22023';
    end if;
  else
    select * into t from public.support_tickets where id = p_id for update;
    if t.id is null then
      raise exception 'case_not_found' using errcode = 'P0002';
    end if;
    if not v_admin and t.status = 'closed' then
      raise exception 'case_closed' using errcode = '22023';
    end if;
  end if;

  if not v_admin and (select count(*) from public.case_messages m
                       where m.author_user_id = v_uid and m.created_at > timezone('utc', now()) - interval '1 hour') >= 20 then
    raise exception 'too_many_cases' using errcode = '22023';
  end if;

  insert into public.case_messages (claim_id, ticket_id, author_user_id, author_role, body)
  values (c.id, t.id, v_uid, case when v_admin then 'admin' else v_party end, v_body)
  returning id into v_msg;

  if p_kind = 'claim' then
    update public.claims
       set status = case when v_admin and status = 'open' then 'under_review' else status end,
           updated_at = timezone('utc', now())
     where id = c.id;
    select vp.user_id into v_vendor from public.vendor_profiles vp where vp.id = c.vendor_profile_id;
    if v_party is distinct from 'buyer' and (c.booking_id is not null or c.opened_by_role is distinct from 'vendor') then
      perform public.case_notify(c.buyer_user_id, 'buyer', c.id, v_msg::text || ':buyer');
    end if;
    if v_party is distinct from 'vendor' and (c.booking_id is not null or c.opened_by_role = 'vendor') then
      perform public.case_notify(v_vendor, 'vendor', c.id, v_msg::text || ':vendor');
    end if;
  else
    update public.support_tickets
       set status = case when v_admin and status = 'open' then 'in_progress'
                         when not v_admin and status = 'resolved' then 'open'
                         else status end,
           updated_at = timezone('utc', now())
     where id = t.id;
    if v_admin then
      perform public.case_notify(t.user_id, t.mode, t.id, v_msg::text);
    end if;
  end if;

  if not v_admin then
    perform public.case_notify_staff(p_id, 'A new reply on a case', v_msg::text);
  end if;
  return jsonb_build_object('ok', true, 'message_id', v_msg);
end;
$$;
revoke all on function public.support_case_reply(text, uuid, text) from public, anon;
grant execute on function public.support_case_reply(text, uuid, text) to authenticated;

-- One case as the page shows it. p_viewer is 'buyer', 'vendor' or 'admin'; the caller is already checked.
create or replace function public.case_json(p_kind text, p_id uuid, p_viewer text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with x as (
    select 'claim'::text as kind, c.id, c.status, c.subject, c.summary as message, c.request_id, c.booking_id,
           c.opened_by_role as opened_by, c.resolution_note, c.decision, c.created_at, null::text as category,
           c.stage_before is not null as booking_issue, c.buyer_user_id as owner_id, c.vendor_profile_id
      from public.claims c where p_kind = 'claim' and c.id = p_id
    union all
    select 'ticket', t.id, t.status, t.subject, t.message, t.request_id, null, t.mode, null, null, t.created_at,
           t.category, false, t.user_id, null
      from public.support_tickets t where p_kind = 'ticket' and t.id = p_id
  )
  select jsonb_build_object(
    'kind', x.kind, 'id', x.id, 'status', x.status, 'subject', x.subject, 'message', x.message,
    'category', x.category, 'request_id', coalesce(x.request_id, m.request_id), 'booking_id', x.booking_id,
    'opened_by', coalesce(x.opened_by, 'buyer'), 'booking_issue', x.booking_issue,
    'resolution_note', x.resolution_note, 'decision', x.decision, 'created_at', x.created_at,
    'job_title', coalesce(nullif(btrim(r.need_payload->>'summary'), ''), nullif(btrim(r.need_payload->>'title'), ''), cat.name, r.category_slug),
    'job_ref', case when p_viewer = 'vendor' then coalesce(
                 (select l.public_ref from public.vendor_leads l join public.vendor_profiles vp on vp.id = l.vendor_profile_id
                   where l.request_id = r.id and vp.user_id = auth.uid() limit 1), r.request_ref)
               else r.request_ref end,
    'messages', coalesce((select jsonb_agg(jsonb_build_object(
                     'id', msg.id, 'role', msg.author_role, 'mine', msg.author_user_id = auth.uid(),
                     'body', msg.body, 'created_at', msg.created_at) order by msg.created_at, msg.id)
                   from public.case_messages msg
                  where (x.kind = 'claim' and msg.claim_id = x.id) or (x.kind = 'ticket' and msg.ticket_id = x.id)), '[]'::jsonb),
    'photos', coalesce((select jsonb_agg(jsonb_build_object(
                     'id', a.id, 'path', a.storage_path, 'status', a.status,
                     'mine', a.uploader_user_id = auth.uid()) order by a.created_at, a.id)
                   from public.case_attachments a
                  where ((x.kind = 'claim' and a.claim_id = x.id) or (x.kind = 'ticket' and a.ticket_id = x.id))
                    and a.status <> 'pending'
                    and (p_viewer = 'admin' or a.uploader_user_id = auth.uid())), '[]'::jsonb))
  from x
  left join public.bookings b on b.id = x.booking_id
  left join public.missions m on m.id = b.mission_id
  left join public.requests r on r.id = coalesce(x.request_id, m.request_id)
  left join public.categories cat on cat.slug = r.category_slug;
$$;
revoke all on function public.case_json(text, uuid, text) from public, anon, authenticated;

create or replace function public.list_my_support_cases(p_mode text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  if p_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(public.case_json(q.kind, q.id, p_mode) order by q.created_at desc)
    from (
      select 'claim'::text as kind, c.id, c.created_at from public.claims c
       where (p_mode = 'buyer' and c.buyer_user_id = v_uid and (c.booking_id is not null or c.opened_by_role is distinct from 'vendor'))
          or (p_mode = 'vendor' and (c.booking_id is not null or c.opened_by_role = 'vendor')
              and c.vendor_profile_id in (select vp.id from public.vendor_profiles vp where vp.user_id = v_uid))
      union all
      select 'ticket', t.id, t.created_at from public.support_tickets t where t.user_id = v_uid and t.mode = p_mode
      order by 3 desc limit 100
    ) q), '[]'::jsonb);
end;
$$;
revoke all on function public.list_my_support_cases(text) from public, anon;
grant execute on function public.list_my_support_cases(text) to authenticated;

create or replace function public.admin_list_support_cases(p_status text default 'open')
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(public.case_json(q.kind, q.id, 'admin') order by q.updated_at desc)
    from (
      select 'claim'::text as kind, c.id, c.updated_at from public.claims c
       where p_status = 'all' or (p_status = 'open') = (c.status in ('open', 'under_review'))
      union all
      select 'ticket', t.id, t.updated_at from public.support_tickets t
       where p_status = 'all' or (p_status = 'open') = (t.status in ('open', 'in_progress'))
      order by 3 desc limit 200
    ) q), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_support_cases(text) from public, anon;
grant execute on function public.admin_list_support_cases(text) to authenticated;

create or replace function public.admin_set_ticket_status(p_ticket_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.support_tickets;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_status not in ('open', 'in_progress', 'resolved', 'closed') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  update public.support_tickets set status = p_status, updated_at = timezone('utc', now())
   where id = p_ticket_id and status <> p_status returning * into t;
  if t.id is null then
    return;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'support_ticket_status', 'support_tickets', t.id, jsonb_build_object('status', p_status));
  if p_status in ('resolved', 'closed') then
    perform public.case_notify(t.user_id, t.mode, t.id, p_status || ':' || t.id::text);
  end if;
end;
$$;
revoke all on function public.admin_set_ticket_status(uuid, text) from public, anon;
grant execute on function public.admin_set_ticket_status(uuid, text) to authenticated;

-- Photos ------------------------------------------------------------------------------------------
create or replace function public.support_start_photo(p_kind text, p_id uuid, p_content_type text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_ext  text := case p_content_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp' end;
  v_id   uuid := gen_random_uuid();
  v_path text;
begin
  if p_kind not in ('claim', 'ticket') or public.case_party(p_kind, p_id) is null then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_ext is null then
    raise exception 'photo_type' using errcode = '22023';
  end if;
  if (p_kind = 'claim' and not exists (select 1 from public.claims where id = p_id and status in ('open', 'under_review')))
     or (p_kind = 'ticket' and not exists (select 1 from public.support_tickets where id = p_id and status <> 'closed')) then
    raise exception 'case_closed' using errcode = '22023';
  end if;
  if (select count(*) from public.case_attachments a
       where a.uploader_user_id = v_uid and a.status <> 'pending'
         and ((p_kind = 'claim' and a.claim_id = p_id) or (p_kind = 'ticket' and a.ticket_id = p_id))) >= 5 then
    raise exception 'photo_limit' using errcode = '22023';
  end if;
  v_path := p_kind || '/' || p_id::text || '/' || v_id::text || '.' || v_ext;
  insert into public.case_attachments (id, claim_id, ticket_id, uploader_user_id, storage_path)
  values (v_id, case when p_kind = 'claim' then p_id end, case when p_kind = 'ticket' then p_id end, v_uid, v_path);
  return jsonb_build_object('ok', true, 'photo_id', v_id, 'path', v_path);
end;
$$;
revoke all on function public.support_start_photo(text, uuid, text) from public, anon;
grant execute on function public.support_start_photo(text, uuid, text) to authenticated;

create or replace function public.support_submit_photo(p_photo_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.case_attachments;
  v_scanner boolean;
begin
  select * into a from public.case_attachments where id = p_photo_id for update;
  if a.id is null or auth.uid() is null or a.uploader_user_id is distinct from auth.uid() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if a.status <> 'pending' then
    return jsonb_build_object('ok', true, 'idempotent', true);
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'case-evidence' and o.name = a.storage_path) then
    raise exception 'photo_missing_file' using errcode = '22023';
  end if;
  v_scanner := public.vendor_scanner_configured();
  update public.case_attachments set status = case when v_scanner then 'scanning' else 'not_scanned' end where id = a.id;
  if v_scanner then
    perform public.enqueue_job(jsonb_build_object('type', 'scan_case_photo', 'photo_id', a.id));
  end if;
  perform public.case_notify_staff(coalesce(a.claim_id, a.ticket_id), 'A photo was added to a case', a.id::text);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.support_submit_photo(uuid) from public, anon;
grant execute on function public.support_submit_photo(uuid) to authenticated;

create or replace function public.record_case_photo_scan(p_photo_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_status not in ('clean', 'rejected', 'not_scanned') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  update public.case_attachments set status = p_status where id = p_photo_id and status = 'scanning';
end;
$$;
revoke all on function public.record_case_photo_scan(uuid, text) from public, anon, authenticated;
grant execute on function public.record_case_photo_scan(uuid, text) to service_role;

-- Payouts stay frozen until the last open case on the booking is closed ------------------------
create or replace function public.claims_unfreeze_payouts()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vendor uuid;
begin
  if new.status in ('open', 'under_review') or old.status not in ('open', 'under_review') then
    return new;
  end if;
  if new.booking_id is not null and new.stage_before is null and new.kind = 'dispute'
     and exists (select 1 from public.bookings b where b.id = new.booking_id and b.current_stage is distinct from 'disputed')
     and not exists (select 1 from public.claims c where c.booking_id = new.booking_id and c.id <> new.id
                       and c.kind = 'dispute' and c.status in ('open', 'under_review')) then
    update public.payouts set frozen = false where booking_id = new.booking_id and frozen;
  end if;
  if new.opened_by_role = 'vendor' and new.stage_before is null then
    select vp.user_id into v_vendor from public.vendor_profiles vp where vp.id = new.vendor_profile_id;
    perform public.case_notify(v_vendor, 'vendor', new.id, 'closed:' || new.id::text);
  end if;
  return new;
end;
$$;
revoke all on function public.claims_unfreeze_payouts() from public, anon, authenticated;
drop trigger if exists claims_unfreeze_payouts on public.claims;
create trigger claims_unfreeze_payouts after update of status on public.claims
  for each row execute function public.claims_unfreeze_payouts();

-- A live booking dispute is decided on its own desk, which also moves the booking and the money.
alter function public.admin_resolve_claim(uuid, text, text, integer) rename to admin_resolve_claim_pre48;
revoke all on function public.admin_resolve_claim_pre48(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.admin_resolve_claim_pre48(uuid, text, text, integer) to service_role;

create or replace function public.admin_resolve_claim(
  p_claim_id uuid,
  p_outcome text,
  p_note text default '',
  p_amount_minor integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.claims;
  v jsonb;
begin
  select * into c from public.claims where id = p_claim_id;
  if c.stage_before is not null and c.status in ('open', 'under_review')
     and exists (select 1 from public.bookings b where b.id = c.booking_id and b.current_stage = 'disputed') then
    raise exception 'use_booking_issues' using errcode = '22023';
  end if;
  v := public.admin_resolve_claim_pre48(p_claim_id, p_outcome, p_note, p_amount_minor); -- checks the role
  -- The buyer never saw a vendor's case that has no booking, so is not told about it.
  if c.booking_id is null and c.opened_by_role = 'vendor' then
    delete from public.notifications
     where user_id = c.buyer_user_id::text and data->>'claim_id' = c.id::text;
  end if;
  return v;
end;
$$;
revoke all on function public.admin_resolve_claim(uuid, text, text, integer) from public, anon;
grant execute on function public.admin_resolve_claim(uuid, text, text, integer) to authenticated;

-- Earnings ---------------------------------------------------------------------------------------
create or replace function public.vendor_list_earnings()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', po.id, 'amount_minor', po.amount_minor, 'currency', po.currency, 'status', po.status,
        'stage', po.stage, 'frozen', po.frozen, 'review_status', po.review_status,
        'eligible_at', po.eligible_at, 'paid_at', po.paid_at, 'created_at', po.created_at,
        'request_id', r.id, 'service_name', cat.name,
        'job_title', coalesce(nullif(btrim(r.need_payload->>'summary'), ''), nullif(btrim(r.need_payload->>'title'), ''), cat.name, r.category_slug),
        'job_ref', coalesce((select l.public_ref from public.vendor_leads l
                              where l.request_id = r.id and l.vendor_profile_id = po.vendor_profile_id limit 1), r.request_ref))
      order by po.created_at desc, po.id)
    from public.payouts po
    join public.vendor_profiles vp on vp.id = po.vendor_profile_id and vp.user_id = v_uid
    left join public.bookings b on b.id = po.booking_id
    left join public.missions m on m.id = b.mission_id
    left join public.requests r on r.id = m.request_id
    left join public.categories cat on cat.slug = r.category_slug), '[]'::jsonb);
end;
$$;
revoke all on function public.vendor_list_earnings() from public, anon;
grant execute on function public.vendor_list_earnings() to authenticated;
