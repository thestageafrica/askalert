-- Chat abuse reports: the buyer and the vendor chat share one report flow, and the admin team can
-- work every report (list, open the conversation, resolve or dismiss with a note).
-- Down: supabase/rollbacks/20261211000067_chat_abuse_reports_admin.down.sql

alter table public.conversation_abuse_reports
  add column if not exists category text not null default 'other',
  add column if not exists reporter_role text,
  add column if not exists status text not null default 'open',
  add column if not exists resolution_note text,
  add column if not exists resolved_by uuid,
  add column if not exists resolved_at timestamptz;

alter table public.conversation_abuse_reports drop constraint if exists conversation_abuse_reports_category_check;
alter table public.conversation_abuse_reports
  add constraint conversation_abuse_reports_category_check
  check (category in ('harassment', 'spam', 'scam', 'contact_sharing', 'inappropriate', 'other'));

alter table public.conversation_abuse_reports drop constraint if exists conversation_abuse_reports_status_check;
alter table public.conversation_abuse_reports
  add constraint conversation_abuse_reports_status_check
  check (status in ('open', 'reviewing', 'resolved', 'dismissed'));

create index if not exists conversation_abuse_reports_status_idx
  on public.conversation_abuse_reports (status, created_at desc);

-- 1. Reporting: same name, one more optional argument. The old three-argument form is replaced.
drop function if exists public.conversation_report_abuse(uuid, text, uuid);
create or replace function public.conversation_report_abuse(
  p_conversation_id uuid,
  p_reason text,
  p_message_id uuid default null,
  p_category text default 'other'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_role text;
  v_category text := coalesce(nullif(btrim(p_category), ''), 'other');
  v_ref text;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  if not public.conversation_user_is_participant(p_conversation_id) then
    raise exception 'not_participant';
  end if;
  if char_length(trim(coalesce(p_reason, ''))) < 1 then
    raise exception 'empty_reason';
  end if;
  if v_category not in ('harassment', 'spam', 'scam', 'contact_sharing', 'inappropriate', 'other') then
    v_category := 'other';
  end if;
  if (select count(*) from public.conversation_abuse_reports r
       where r.reporter_user_id = v_uid and r.created_at > timezone('utc', now()) - interval '1 hour') >= 5 then
    raise exception 'rate_limited';
  end if;
  if p_message_id is not null and not exists (
    select 1 from public.messages m where m.id = p_message_id and m.conversation_id = p_conversation_id
  ) then
    p_message_id := null;
  end if;

  select cp.role into v_role
    from public.conversation_participants cp
    left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
   where cp.conversation_id = p_conversation_id and (cp.user_id = v_uid or vp.user_id = v_uid)
   limit 1;

  insert into public.conversation_abuse_reports (
    conversation_id, message_id, reporter_user_id, reason, category, reporter_role
  ) values (
    p_conversation_id, p_message_id, v_uid, left(trim(p_reason), 280), v_category, v_role
  )
  returning id into v_id;

  select r.request_ref into v_ref
    from public.conversations c join public.requests r on r.id = c.request_id
   where c.id = p_conversation_id;

  perform public.notify_admins(
    'system', 'Chat report: ' || replace(v_category, '_', ' '),
    'A ' || coalesce(v_role, 'chat participant') || ' reported a chat' ||
      case when v_ref is null then '' else ' on request ' || v_ref end || '.',
    'conversation', p_conversation_id::text, '/disputes/?tab=chat-reports',
    'abuse:' || v_id::text, 'all', 'warn'
  );

  return jsonb_build_object('ok', true, 'report_id', v_id);
end;
$$;
revoke all on function public.conversation_report_abuse(uuid, text, uuid, text) from public, anon;
grant execute on function public.conversation_report_abuse(uuid, text, uuid, text) to authenticated, service_role;

-- 2. Admin list: each report with who reported, who the other side is, and the last messages.
create or replace function public.admin_list_chat_reports(p_status text default 'open')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_out jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.created_at desc), '[]'::jsonb) into v_out
  from (
    select
      r.id, r.status, r.category, r.reason, r.created_at, r.reporter_role,
      r.resolution_note, r.resolved_at, r.conversation_id, r.message_id,
      c.kind as conversation_kind, c.request_id, rq.request_ref,
      (select coalesce(nullif(btrim(p.display_name), ''), 'Unnamed') from public.profiles p where p.id = r.reporter_user_id) as reporter_name,
      (select m.body from public.messages m where m.id = r.message_id) as reported_message,
      (select coalesce(jsonb_agg(jsonb_build_object(
                'id', x.id, 'role', x.sender_role, 'body', x.body, 'at', x.created_at) order by x.seq), '[]'::jsonb)
         from (select m2.id, m2.sender_role, m2.body, m2.created_at, m2.seq
                 from public.messages m2 where m2.conversation_id = r.conversation_id
                 order by m2.seq desc limit 8) x) as recent_messages
    from public.conversation_abuse_reports r
    join public.conversations c on c.id = r.conversation_id
    left join public.requests rq on rq.id = c.request_id
    where case p_status
            when 'open' then r.status in ('open', 'reviewing')
            when 'done' then r.status in ('resolved', 'dismissed')
            else true end
    order by r.created_at desc
    limit 200
  ) t;
  return v_out;
end;
$$;
revoke all on function public.admin_list_chat_reports(text) from public, anon;
grant execute on function public.admin_list_chat_reports(text) to authenticated;

-- 3. Admin decision: every change needs a note once closed, and is written to the audit log.
create or replace function public.admin_set_chat_report_status(p_report_id uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_r public.conversation_abuse_reports;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if p_status not in ('open', 'reviewing', 'resolved', 'dismissed') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  if p_status in ('resolved', 'dismissed') and v_note is null then
    raise exception 'note_required' using errcode = '22023';
  end if;
  update public.conversation_abuse_reports
     set status = p_status,
         resolution_note = coalesce(left(v_note, 500), resolution_note),
         resolved_by = case when p_status in ('resolved', 'dismissed') then auth.uid() else null end,
         resolved_at = case when p_status in ('resolved', 'dismissed') then timezone('utc', now()) else null end
   where id = p_report_id and status <> p_status
  returning * into v_r;
  if v_r.id is null then
    return;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'chat_report_status', 'conversation_abuse_reports', v_r.id,
          jsonb_build_object('status', p_status));
end;
$$;
revoke all on function public.admin_set_chat_report_status(uuid, text, text) from public, anon;
grant execute on function public.admin_set_chat_report_status(uuid, text, text) to authenticated;
