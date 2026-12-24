-- Down for 20261211000218_audited_staff_views.sql. It brings back the unrecorded views, and keeps the view record.
-- Rows recorded by these screens stay; their surface column is dropped.
drop function if exists public.admin_open_chat_report(uuid, text, text);
drop function if exists public.admin_reveal_report_contact(uuid, text);
drop function if exists public.admin_open_review_message(uuid, text, text);
drop function if exists public.staff_view_record(text, uuid, text, text, uuid, integer);
drop policy if exists messages_admin_select on public.messages;
create policy messages_admin_select on public.messages
  for select to authenticated
  using (public.is_admin());
drop policy if exists messages_conversation_participant_select on public.messages;
create policy messages_conversation_participant_select on public.messages
  for select to authenticated
  using (
    conversation_id is not null
    and public.conversation_user_is_participant(conversation_id)
    and public.moderation_can_see(conversation_id, sender_role, status)
  );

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
  if not public.conversation_user_is_participant(p_conversation_id) then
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
    where public.conversation_user_is_participant(c.id)
      and (
        c.kind is distinct from 'buyer_concierge'
        or public.buyer_owns_request(c.request_id, auth.uid())
        or public.is_admin()
      )
  ) t;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;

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
        'body', left(coalesce(r.held_body, ''), 1000), 'flags', to_jsonb(r.flags), 'reason_code', r.reason_code,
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

drop function if exists public.conversation_user_has_seat(uuid);
alter table public.staff_chat_views drop column if exists surface;
