-- "Report a problem": abuse has its own report, so the mistake queue no longer takes "inappropriate message".
-- Rows already filed under it stay as they are (the table still allows the value).
-- Down: supabase/rollbacks/20261211000219_report_problem_categories.down.sql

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
  if p_category is null or p_category not in ('wrong_amount', 'wrong_information', 'wrongly_blocked', 'other') then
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
