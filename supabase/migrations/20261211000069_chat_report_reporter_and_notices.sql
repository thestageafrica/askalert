-- Chat reports: the admin desk shows who reported, and the reporter is told when the team starts
-- reviewing and when it decides (the decision carries the team's note).
-- Down: supabase/rollbacks/20261211000069_chat_report_reporter_and_notices.down.sql

insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('chat_report_update', null, '{{title}}', '{{body}}', '/app/chats/', '["in_app","push"]'::jsonb, null)
on conflict (event_key) do nothing;

-- Tell the person who reported. A notification problem never stops the team's decision.
create or replace function public.chat_report_notify(p_report public.conversation_abuse_reports, p_status text, p_note text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mode text := case when p_report.reporter_role = 'vendor' then 'vendor' else 'buyer' end;
  v_title text;
  v_body text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if p_status = 'reviewing' then
    v_title := 'We are reviewing your report';
    v_body := 'Our team has started looking at the chat you reported. We will tell you what we decide.';
  elsif p_status = 'resolved' then
    v_title := 'Your report was resolved';
    v_body := 'Our team looked into the chat you reported and acted on it.';
  elsif p_status = 'dismissed' then
    v_title := 'Your report was reviewed';
    v_body := 'Our team looked at the chat you reported and found no breach of the rules.';
  else
    return;
  end if;
  if v_note is not null and p_status in ('resolved', 'dismissed') then
    v_body := v_body || ' Note from the team: ' || left(v_note, 300);
  end if;
  perform public.notify(
    p_report.reporter_user_id::text, v_mode, 'chat_report_update',
    jsonb_build_object('title', v_title, 'body', v_body),
    case when v_mode = 'vendor' then '/vendor/chat/open/?id=' else '/app/chat/open/?id=' end || p_report.conversation_id::text,
    'chat_report:' || p_report.id::text || ':' || p_status, p_report.id::text, null
  );
exception when others then
  null;
end;
$$;
revoke all on function public.chat_report_notify(public.conversation_abuse_reports, text, text) from public, anon, authenticated;

-- Decision: same rules as before, plus the notice to the reporter.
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
  perform public.chat_report_notify(v_r, p_status, v_note);
end;
$$;
revoke all on function public.admin_set_chat_report_status(uuid, text, text) from public, anon;
grant execute on function public.admin_set_chat_report_status(uuid, text, text) to authenticated;

-- List: now with the reporter's details. Viewing them is written to the audit log.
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
      r.reporter_user_id,
      nullif(btrim(coalesce(p.display_name, '')), '') as reporter_name,
      nullif(coalesce(au.email, ''), '') as reporter_email,
      nullif(coalesce(p.phone_e164, ''), '') as reporter_phone,
      p.created_at as reporter_joined_at,
      (select nullif(btrim(coalesce(vp.display_name, vp.business_name, '')), '')
         from public.vendor_profiles vp where vp.user_id = r.reporter_user_id limit 1) as reporter_business,
      (select count(*) from public.conversation_abuse_reports r2 where r2.reporter_user_id = r.reporter_user_id) as reporter_report_count,
      (select m.body from public.messages m where m.id = r.message_id) as reported_message,
      (select coalesce(jsonb_agg(jsonb_build_object(
                'id', x.id, 'role', x.sender_role, 'body', x.body, 'at', x.created_at,
                'photos', public.chat_message_photos(x.id)) order by x.seq), '[]'::jsonb)
         from (select m2.id, m2.sender_role, m2.body, m2.created_at, m2.seq
                 from public.messages m2 where m2.conversation_id = r.conversation_id
                 order by m2.seq desc limit 8) x) as recent_messages
    from public.conversation_abuse_reports r
    join public.conversations c on c.id = r.conversation_id
    left join public.requests rq on rq.id = c.request_id
    left join public.profiles p on p.id = r.reporter_user_id
    left join auth.users au on au.id = r.reporter_user_id
    where case p_status
            when 'open' then r.status in ('open', 'reviewing')
            when 'done' then r.status in ('resolved', 'dismissed')
            else true end
    order by r.created_at desc
    limit 200
  ) t;

  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'chat_report_reporters_viewed', 'conversation_abuse_reports', null,
          jsonb_build_object('count', jsonb_array_length(v_out)));
  return v_out;
end;
$$;
revoke all on function public.admin_list_chat_reports(text) from public, anon;
grant execute on function public.admin_list_chat_reports(text) to authenticated;
