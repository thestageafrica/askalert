-- =============================================================================
-- "Report a mistake" in Relay chats, and no deleting a chat that is under review.
--  * A buyer or vendor in the chat reports one message or the whole chat. Staff work a queue and record who
--    decided and why. The reporter learns nothing new about the other side.
--  * While a report or dispute is open, the retention jobs leave that chat's text and files alone.
-- Down: supabase/rollbacks/20261211000215_chat_mistake_reports.down.sql
-- =============================================================================

create table if not exists public.chat_mistake_reports (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  message_id uuid references public.messages (id) on delete set null,
  category text not null check (category in ('wrong_amount', 'wrong_information', 'inappropriate_message', 'wrongly_blocked', 'other')),
  reporter_user_id uuid not null references public.profiles (id) on delete cascade,
  reporter_role text not null check (reporter_role in ('buyer', 'vendor')),
  note text check (note is null or char_length(note) <= 280),
  status text not null default 'open' check (status in ('open', 'resolved')),
  handled_by uuid,
  handled_at timestamptz,
  resolution_note text,
  created_at timestamptz not null default timezone('utc', now())
);
create index if not exists chat_mistake_reports_status_idx on public.chat_mistake_reports (status, created_at);
create index if not exists chat_mistake_reports_conversation_idx on public.chat_mistake_reports (conversation_id);
create index if not exists chat_mistake_reports_reporter_idx on public.chat_mistake_reports (reporter_user_id, created_at);
alter table public.chat_mistake_reports enable row level security;
revoke all on public.chat_mistake_reports from public, anon, authenticated;
grant select on public.chat_mistake_reports to service_role;
drop policy if exists chat_mistake_reports_no_client on public.chat_mistake_reports;
create policy chat_mistake_reports_no_client on public.chat_mistake_reports for all to anon, authenticated using (false) with check (false);

create or replace function public.report_chat_mistake(
  p_conversation_id uuid,
  p_category text,
  p_message_id uuid default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_ref text;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  -- A real seat in this buyer-vendor chat: staff access alone does not count.
  select cp.role into v_role
    from public.conversations c
    join public.conversation_participants cp on cp.conversation_id = c.id
    left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
   where c.id = p_conversation_id and c.kind = 'buyer_vendor' and cp.role in ('buyer', 'vendor')
     and (cp.user_id = v_uid or vp.user_id = v_uid)
   limit 1;
  if v_role is null then
    raise exception 'not_participant' using errcode = '42501';
  end if;
  if p_category is null or p_category not in ('wrong_amount', 'wrong_information', 'inappropriate_message', 'wrongly_blocked', 'other') then
    raise exception 'invalid_category' using errcode = '22023';
  end if;
  -- Only a message the reporter can see.
  if p_message_id is not null and not exists (
    select 1 from public.messages m
     where m.id = p_message_id and m.conversation_id = p_conversation_id
       and public.moderation_can_see(m.conversation_id, m.sender_role, m.status)) then
    raise exception 'message_not_found' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('chat_mistake:' || v_uid::text, 0));
  if (select count(*) from public.chat_mistake_reports
       where reporter_user_id = v_uid and created_at > timezone('utc', now()) - interval '1 hour') >= 10 then
    raise exception 'rate_limited' using errcode = '54000';
  end if;

  insert into public.chat_mistake_reports (conversation_id, message_id, category, reporter_user_id, reporter_role, note)
  values (p_conversation_id, p_message_id, p_category, v_uid, v_role,
          nullif(left(public.mask_contact_text(btrim(coalesce(p_note, ''))), 280), ''))
  returning id into v_id;

  begin
    select r.request_ref into v_ref
      from public.conversations c join public.requests r on r.id = c.request_id
     where c.id = p_conversation_id;
    perform public.notify_admins(
      'system', 'Mistake reported in a chat',
      'A ' || v_role || ' reported a mistake' || case when v_ref is null then '' else ' on request ' || v_ref end || '.',
      'conversation', p_conversation_id::text, '/disputes/?tab=mistakes', 'mistake:' || v_id::text, 'all', 'info');
  exception when others then
    null;
  end;
  return jsonb_build_object('ok', true, 'report_id', v_id);
end;
$$;
revoke all on function public.report_chat_mistake(uuid, text, uuid, text) from public, anon;
grant execute on function public.report_chat_mistake(uuid, text, uuid, text) to authenticated;

create or replace function public.admin_list_mistake_reports(p_status text default 'open')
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
    select jsonb_agg(row_to_json(t)::jsonb order by t.created_at)
      from (select r.id, r.conversation_id, r.message_id, r.category, r.reporter_role, r.note, r.status,
                   r.created_at, r.handled_at, r.resolution_note, q.request_ref,
                   (select coalesce(nullif(btrim(p.display_name), ''), 'Staff') from public.profiles p where p.id = r.handled_by) as handled_by_name
              from public.chat_mistake_reports r
              join public.conversations c on c.id = r.conversation_id
              left join public.requests q on q.id = c.request_id
             where p_status = 'all' or r.status = p_status
             order by r.created_at desc limit 200) t), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_mistake_reports(text) from public, anon;
grant execute on function public.admin_list_mistake_reports(text) to authenticated;

create or replace function public.admin_resolve_mistake_report(p_report_id uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_note text;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  v_note := public.admin_reason_clean(p_note, true);
  update public.chat_mistake_reports
     set status = 'resolved', handled_by = auth.uid(), handled_at = timezone('utc', now()), resolution_note = v_note
   where id = p_report_id and status = 'open';
  if not found then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'chat_mistake_resolved', 'chat_mistake_reports', p_report_id, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_resolve_mistake_report(uuid, text) from public, anon;
grant execute on function public.admin_resolve_mistake_report(uuid, text) to authenticated;

-- A report can now be the case behind a staff viewing (replaces the migration-214 version).
create or replace function public.staff_chat_case(p_conversation_id uuid, p_reason text, p_case_id uuid)
returns uuid
language plpgsql stable security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if p_reason = 'report' then
    select r.id into v_id from (
      select a.id, a.status in ('open', 'reviewing') as is_open, a.created_at
        from public.conversation_abuse_reports a where a.conversation_id = p_conversation_id
      union all
      select k.id, k.status = 'open', k.created_at
        from public.chat_mistake_reports k where k.conversation_id = p_conversation_id
    ) r
    where p_case_id is null or r.id = p_case_id
    order by r.is_open desc, r.created_at desc limit 1;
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

create or replace function public.conversation_under_review(p_conversation_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select p_conversation_id is not null and (
    exists (select 1 from public.chat_mistake_reports k where k.conversation_id = p_conversation_id and k.status = 'open')
    or exists (select 1 from public.conversation_abuse_reports a
                where a.conversation_id = p_conversation_id and a.status in ('open', 'reviewing'))
    or exists (select 1 from public.conversation_dispute_cases(p_conversation_id) d where d.is_open));
$$;
revoke all on function public.conversation_under_review(uuid) from public, anon, authenticated;
grant execute on function public.conversation_under_review(uuid) to service_role;

-- Same clearing as before, except chats under review. They are cleared on a later run, after closing.
create or replace function public.run_message_retention()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  media_cleared integer := 0;
  bodies_archived integer := 0;
begin
  update public.messages
  set media = null,
      updated_at = timezone('utc', now())
  where media is not null
    and created_at < timezone('utc', now()) - interval '30 days'
    and not public.conversation_under_review(conversation_id);
  get diagnostics media_cleared = row_count;

  update public.messages
  set body_summary = coalesce(body_summary, left(coalesce(body, ''), 160)),
      body = null,
      archived_at = coalesce(archived_at, timezone('utc', now())),
      updated_at = timezone('utc', now())
  where body is not null
    and created_at < timezone('utc', now()) - interval '90 days'
    and not public.conversation_under_review(conversation_id);
  get diagnostics bodies_archived = row_count;

  return jsonb_build_object(
    'media_cleared', media_cleared,
    'bodies_archived', bodies_archived
  );
end;
$$;
revoke all on function public.run_message_retention() from public, anon, authenticated;
grant execute on function public.run_message_retention() to service_role;

-- WhatsApp files: the expiry job as before, except files in chats under review.
create or replace function public.claim_expired_message_media(
  p_limit integer default 40
)
returns table (
  id uuid,
  storage_bucket text,
  storage_path text,
  thumbnail_path text,
  newly_deleted boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.message_media%rowtype;
begin
  for v_row in
    select *
    from public.message_media mm
    where (
      mm.status = 'stored'
      and mm.claim_hold = false
      and mm.retain_until <= timezone('utc', now())
      and mm.deleted_at is null
      and not exists (select 1 from public.messages m
                       where m.id = mm.message_id and public.conversation_under_review(m.conversation_id))
    ) or (
      mm.status = 'deleted'
      and mm.storage_purged = false
      and mm.storage_path is not null
    )
    order by mm.retain_until
    limit greatest(p_limit, 1)
    for update skip locked
  loop
    id := v_row.id;
    storage_bucket := v_row.storage_bucket;
    storage_path := v_row.storage_path;
    thumbnail_path := v_row.thumbnail_path;
    newly_deleted := v_row.status = 'stored';

    if v_row.status = 'stored' then
      update public.message_media
      set status = 'deleted',
          transcript = null,
          deleted_at = timezone('utc', now())
      where message_media.id = v_row.id;

      insert into public.audit_log (actor, action, table_name, record_id, payload)
      values (
        'system',
        'media_retention_delete',
        'message_media',
        v_row.id,
        jsonb_build_object(
          'media_kind', v_row.media_kind,
          'byte_size', v_row.byte_size,
          'had_transcript', v_row.transcript is not null
        )
      );
    end if;

    return next;
  end loop;
end;
$$;
revoke all on function public.claim_expired_message_media(integer) from public, anon, authenticated;
grant execute on function public.claim_expired_message_media(integer) to service_role;
