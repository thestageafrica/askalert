-- Down for 20261211000215_chat_mistake_reports.sql: restores the earlier retention jobs and case lookup.
-- Dropping chat_mistake_reports deletes the reports.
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
    and created_at < timezone('utc', now()) - interval '30 days';
  get diagnostics media_cleared = row_count;

  update public.messages
  set body_summary = coalesce(body_summary, left(coalesce(body, ''), 160)),
      body = null,
      archived_at = coalesce(archived_at, timezone('utc', now())),
      updated_at = timezone('utc', now())
  where body is not null
    and created_at < timezone('utc', now()) - interval '90 days';
  get diagnostics bodies_archived = row_count;

  return jsonb_build_object(
    'media_cleared', media_cleared,
    'bodies_archived', bodies_archived
  );
end;
$$;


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

drop function if exists public.conversation_under_review(uuid);
drop function if exists public.admin_resolve_mistake_report(uuid, text);
drop function if exists public.admin_list_mistake_reports(text);
drop function if exists public.report_chat_mistake(uuid, text, uuid, text);
drop table if exists public.chat_mistake_reports;
