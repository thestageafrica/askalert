-- =============================================================================
-- Staff views that showed chat text or contact details without a record.
--  * Chat reports: the list has no message text, email or phone. Each is opened with a reason and recorded.
--  * Messages under review: the queue has no text. Each message is opened with a reason and recorded.
--  * Staff can no longer read chat messages straight from the table, or through the buyer and vendor chat
--    functions, unless they hold a seat in that chat.
--  * Every opening goes into staff_chat_views: same append-only rule and the same hourly limit as the viewer.
-- Down: supabase/rollbacks/20261211000218_audited_staff_views.down.sql
-- =============================================================================

alter table public.staff_chat_views add column if not exists surface text not null default 'chat_viewer'
  check (surface in ('chat_viewer', 'chat_report', 'reporter_contact', 'review_queue'));

-- One recording step for every view: who, when, what, why, and the shared hourly limit.
create or replace function public.staff_view_record(
  p_surface text, p_conversation_id uuid, p_reason_code text, p_note text, p_case_id uuid, p_count integer
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_note text;
  v_limit int;
  v_id uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_reason_code is null or p_reason_code not in ('report', 'dispute', 'moderation_flag', 'support_ticket', 'safety_check') then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  -- A safety check has no case behind it, and contact details need the why in words.
  v_note := public.admin_reason_clean(p_note, p_reason_code = 'safety_check' or p_surface = 'reporter_contact');
  perform pg_advisory_xact_lock(hashtextextended('staff_chat_view:' || v_uid::text, 0));
  select coalesce((value->>'per_hour')::int, 30) into v_limit from public.app_settings where key = 'staff_chat_view.limit';
  if (select count(*) from public.staff_chat_views
       where staff_id = v_uid and viewed_at > timezone('utc', now()) - interval '1 hour') >= coalesce(v_limit, 30) then
    raise exception 'rate_limited' using errcode = '54000';
  end if;
  insert into public.staff_chat_views (staff_id, conversation_id, surface, reason_code, note, case_id, message_count)
  values (v_uid, p_conversation_id, p_surface, p_reason_code, v_note, p_case_id, p_count)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.staff_view_record(text, uuid, text, text, uuid, integer) from public, anon, authenticated;

create or replace function public.admin_open_chat_report(p_report_id uuid, p_reason_code text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.conversation_abuse_reports;
  v_reported text;
  v_rows jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into v_r from public.conversation_abuse_reports where id = p_report_id;
  if v_r.id is null then
    raise exception 'report_not_found' using errcode = 'P0002';
  end if;
  select public.mask_contact_text(m.body) into v_reported from public.messages m where m.id = v_r.message_id;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'role', x.sender_role, 'body', public.mask_contact_text(x.body), 'at', x.created_at,
           'photos', public.chat_message_photos(x.id)) order by x.seq), '[]'::jsonb)
    into v_rows
    from (select m2.id, m2.sender_role, m2.body, m2.created_at, m2.seq
            from public.messages m2 where m2.conversation_id = v_r.conversation_id
            order by m2.seq desc limit 8) x;
  perform public.staff_view_record('chat_report', v_r.conversation_id, p_reason_code, p_note, v_r.id, jsonb_array_length(v_rows));
  return jsonb_build_object('reported_message', v_reported, 'recent_messages', v_rows);
end;
$$;
revoke all on function public.admin_open_chat_report(uuid, text, text) from public, anon;
grant execute on function public.admin_open_chat_report(uuid, text, text) to authenticated;

create or replace function public.admin_reveal_report_contact(p_report_id uuid, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.conversation_abuse_reports;
  v_out jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into v_r from public.conversation_abuse_reports where id = p_report_id;
  if v_r.id is null then
    raise exception 'report_not_found' using errcode = 'P0002';
  end if;
  perform public.staff_view_record('reporter_contact', v_r.conversation_id, 'report', p_note, v_r.id, 0);
  select jsonb_build_object('email', nullif(au.email, ''), 'phone', nullif(p.phone_e164, ''))
    into v_out
    from auth.users au left join public.profiles p on p.id = au.id
   where au.id = v_r.reporter_user_id;
  return coalesce(v_out, jsonb_build_object('email', null, 'phone', null));
end;
$$;
revoke all on function public.admin_reveal_report_contact(uuid, text) from public, anon;
grant execute on function public.admin_reveal_report_contact(uuid, text) to authenticated;

create or replace function public.admin_open_review_message(p_review_id uuid, p_reason_code text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r public.moderation_reviews;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  select * into v_r from public.moderation_reviews where id = p_review_id and state in ('pending_model', 'needs_person');
  if v_r.id is null then
    raise exception 'review_not_found' using errcode = 'P0002';
  end if;
  perform public.staff_view_record('review_queue', v_r.conversation_id, p_reason_code, p_note, v_r.id, 1);
  return jsonb_build_object('body', public.mask_contact_text(left(coalesce(v_r.held_body, ''), 1000)));
end;
$$;
revoke all on function public.admin_open_review_message(uuid, text, text) from public, anon;
grant execute on function public.admin_open_review_message(uuid, text, text) to authenticated;

-- A real seat in the chat. Being staff is not one. A phone counts only once verified, as in migration 193.
create or replace function public.conversation_user_has_seat(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    exists (
      select 1
      from public.conversation_participants cp
      left join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
      where cp.conversation_id = p_conversation_id
        and (
          cp.user_id = auth.uid()
          or vp.user_id = auth.uid()
          or (
            cp.whatsapp_identity_id is not null
            and exists (
              select 1
              from public.whatsapp_identities wi
              where wi.id = cp.whatsapp_identity_id
                and (
                  wi.user_id = auth.uid()
                  or exists (
                    select 1 from public.profiles pr
                     where pr.id = auth.uid()
                       and pr.phone_e164 is not null
                       and pr.phone_e164 = wi.phone_e164
                       and exists (select 1 from public.verified_phones verified
                                    where verified.user_id = pr.id and verified.phone_e164 = wi.phone_e164 and verified.released_at is null)
                  )
                )
            )
          )
        )
    );
$$;
revoke all on function public.conversation_user_has_seat(uuid) from public, anon;
grant execute on function public.conversation_user_has_seat(uuid) to authenticated, service_role;

drop policy if exists messages_admin_select on public.messages;
drop policy if exists messages_conversation_participant_select on public.messages;
create policy messages_conversation_participant_select on public.messages
  for select to authenticated
  using (
    conversation_id is not null
    and public.conversation_user_has_seat(conversation_id)
    and public.moderation_can_see(conversation_id, sender_role, status)
  );

-- The same reads as before, for people with a seat only.
create or replace function public.conversation_get_messages(
  p_conversation_id uuid,
  p_after_seq bigint default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
begin
  if not public.conversation_user_has_seat(p_conversation_id) then
    raise exception 'forbidden';
  end if;

  select coalesce(jsonb_agg(row_to_json(m)::jsonb order by m.seq asc), '[]'::jsonb)
  into v_rows
  from (
    select
      m.id,
      m.seq,
      m.sender_role,
      case when m.status in ('under_review', 'review_blocked')
           then coalesce((select r.held_body from public.moderation_reviews r where r.message_id = m.id), '')
           else m.body end as body,
      m.filtered,
      m.channel,
      m.flags,
      m.status,
      m.created_at,
      public.chat_message_photos(m.id) as photos,
      public.moderation_sender_notice(m.status) as notice
    from public.messages m
    where m.conversation_id = p_conversation_id
      and m.seq > coalesce(p_after_seq, 0)
      and public.moderation_can_see(m.conversation_id, m.sender_role, m.status)
    order by m.seq asc
  ) m;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

create or replace function public.conversation_list_for_me()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
  v_is_vendor boolean := false;
begin
  if auth.uid() is null and not public.is_admin() then
    return '[]'::jsonb;
  end if;

  if auth.uid() is not null then
    perform public.conversation_sync_owned_request_concierges(auth.uid());
    select exists (
      select 1 from public.vendor_profiles vp where vp.user_id = auth.uid()
    ) into v_is_vendor;
  end if;

  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.sort_at desc nulls last), '[]'::jsonb)
  into v_rows
  from (
    select
      c.id,
      c.request_id,
      c.booking_id,
      c.kind,
      c.status,
      c.taken_over_at,
      c.updated_at,
      r.category_slug,
      r.request_ref,
      (
        select vl.id
          from public.vendor_leads vl
          join public.conversation_participants cp
            on cp.conversation_id = c.id and cp.role = 'vendor'
         where vl.request_id = c.request_id
           and vl.vendor_profile_id = cp.vendor_profile_id
         order by vl.created_at desc
         limit 1
      ) as lead_id,
      (
        select vl.lead_ref
          from public.vendor_leads vl
          join public.conversation_participants cp
            on cp.conversation_id = c.id and cp.role = 'vendor'
         where vl.request_id = c.request_id
           and vl.vendor_profile_id = cp.vendor_profile_id
         order by vl.created_at desc
         limit 1
      ) as lead_ref,
      coalesce(
        case
          when c.kind = 'buyer_vendor' and v_is_vendor then
            coalesce(
              (
                select case
                  when nullif(btrim(p.display_name), '') is null then 'Buyer'
                  else 'Buyer · ' || left(split_part(p.display_name, ' ', 1), 24)
                end
                  from public.conversation_participants cp
                  join public.profiles p on p.id = cp.user_id
                 where cp.conversation_id = c.id and cp.role = 'buyer'
                 limit 1
              ),
              'Buyer'
            )
          else
            coalesce(
              (
                select coalesce(
                  nullif(split_part(coalesce(vp.display_name, ''), ' ', 1), ''),
                  nullif(vp.business_name, ''),
                  vp.display_name
                )
                  from public.conversation_participants cp
                  join public.vendor_profiles vp on vp.id = cp.vendor_profile_id
                 where cp.conversation_id = c.id and cp.role = 'vendor'
                 limit 1
              ),
              case c.kind
                when 'buyer_concierge' then
                  trim(both ' · ' from concat_ws(
                    ' · ',
                    nullif(initcap(replace(coalesce(r.category_slug, ''), '-', ' ')), ''),
                    nullif(r.request_ref, '')
                  ))
                when 'vendor_support' then 'AskAlert support'
                else 'Conversation'
              end
            )
        end
      ) as title,
      (
        select cp.vendor_profile_id
          from public.conversation_participants cp
         where cp.conversation_id = c.id and cp.role = 'vendor'
         limit 1
      ) as vendor_profile_id,
      (
        select m.body
        from public.messages m
        where m.conversation_id = c.id
        order by m.seq desc nulls last, m.created_at desc
        limit 1
      ) as last_body,
      (
        select m.created_at
        from public.messages m
        where m.conversation_id = c.id
        order by m.seq desc nulls last, m.created_at desc
        limit 1
      ) as last_at,
      (
        select max(m.seq)
        from public.messages m
        where m.conversation_id = c.id
      ) as max_seq,
      (
        select coalesce(max(cp.last_read_seq), 0)
        from public.conversation_participants cp
        where cp.conversation_id = c.id
          and (
            cp.user_id = auth.uid()
            or exists (
              select 1 from public.vendor_profiles vp
               where vp.id = cp.vendor_profile_id and vp.user_id = auth.uid()
            )
          )
      ) as last_read_seq,
      coalesce(
        (
          select max(m.created_at)
          from public.messages m
          where m.conversation_id = c.id
        ),
        c.updated_at,
        r.created_at
      ) as sort_at
    from public.conversations c
    left join public.requests r on r.id = c.request_id
    where public.conversation_user_has_seat(c.id)
      and (
        c.kind is distinct from 'buyer_concierge'
        or public.buyer_owns_request(c.request_id, auth.uid())
      )
  ) t;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

-- Lists without text or contact details.
create or replace function public.admin_moderation_queue()
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'mode', public.moderator_configured_mode(),
    'effective_mode', public.moderator_effective_mode(),
    'since', (select value->>'since' from public.app_settings where key = 'moderator.state'),
    'counts', jsonb_build_object(
      'waiting_for_model', (select count(*) from public.moderation_reviews where state = 'pending_model'),
      'needs_person', (select count(*) from public.moderation_reviews where state = 'needs_person'),
      'overdue', (select count(*) from public.moderation_reviews where state = 'needs_person' and due_at <= timezone('utc', now())),
      'shadow_checked', (select count(*) from public.moderation_reviews where state = 'shadow_done'),
      'shadow_would_stop', (select count(*) from public.moderation_reviews where state = 'shadow_done' and model_action <> 'allow')),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'conversation_id', r.conversation_id, 'sender_role', r.sender_role, 'state', r.state,
        'flags', to_jsonb(r.flags), 'reason_code', r.reason_code,
        'created_at', r.created_at, 'due_at', r.due_at, 'page_level', r.page_level,
        'overdue', r.state = 'needs_person' and r.due_at <= timezone('utc', now())) order by r.created_at)
        from public.moderation_reviews r where r.state in ('pending_model', 'needs_person')), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(x) from (
        select jsonb_build_object('id', r.id, 'state', r.state, 'decided_by', r.decided_by, 'flags', to_jsonb(r.flags),
                                  'reason_code', r.reason_code, 'decided_at', r.decided_at) as x
          from public.moderation_reviews r where r.state in ('released', 'blocked') order by r.decided_at desc nulls last limit 20) q), '[]'::jsonb)
  );
end;
$$;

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
      r.id, r.status, r.category, public.mask_contact_text(r.reason) as reason, r.created_at, r.reporter_role,
      r.resolution_note, r.resolved_at, r.conversation_id, r.message_id,
      c.kind as conversation_kind, c.request_id, rq.request_ref,
      r.reporter_user_id,
      nullif(btrim(coalesce(p.display_name, '')), '') as reporter_name,
      p.created_at as reporter_joined_at,
      (select nullif(btrim(coalesce(vp.display_name, vp.business_name, '')), '')
         from public.vendor_profiles vp where vp.user_id = r.reporter_user_id limit 1) as reporter_business,
      (select count(*) from public.conversation_abuse_reports r2 where r2.reporter_user_id = r.reporter_user_id) as reporter_report_count
    from public.conversation_abuse_reports r
    join public.conversations c on c.id = r.conversation_id
    left join public.requests rq on rq.id = c.request_id
    left join public.profiles p on p.id = r.reporter_user_id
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
                     s.conversation_id, s.surface, s.reason_code, s.note, s.case_id, s.message_count, s.viewed_at
                from public.staff_chat_views s left join public.profiles p on p.id = s.staff_id
               where (p_staff_id is null or s.staff_id = p_staff_id)
                 and (p_conversation_id is null or s.conversation_id = p_conversation_id)
               order by s.viewed_at desc limit 200) t), '[]'::jsonb));
end;
$$;
