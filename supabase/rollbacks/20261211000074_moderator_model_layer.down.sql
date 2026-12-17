-- Down for 20261211000074_moderator_model_layer.sql.
-- Messages still waiting get their text back first, so none is left empty (they appear in the chat as delivered, with no
-- notice sent to the other side). Messages the checker or a person blocked keep an empty body and the status review_blocked.

do $$
begin
  if to_regclass('public.moderation_reviews') is not null then
    update public.messages m set body = r.held_body, status = 'received'
      from public.moderation_reviews r
     where r.message_id = m.id and r.state in ('pending_model', 'needs_person') and m.status = 'under_review';
  end if;
end $$;

update public.messages set status = 'skipped' where status in ('under_review', 'review_blocked');
alter table public.messages drop constraint if exists messages_status_check;
alter table public.messages add constraint messages_status_check check (status in (
  'received', 'queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'skipped', 'shadow'
));

do $outer$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'askalert-moderation-sweep';
exception when others then null;
end;
$outer$;

drop trigger if exists messages_zz_moderation_after on public.messages;
drop trigger if exists messages_zz_moderation_before on public.messages;
drop function if exists public.moderation_message_after_insert();
drop function if exists public.moderation_message_before_insert();

-- Put the wrapped functions back under their old names.
drop function if exists public.conversation_send(uuid, text, text, text);
alter function public.conversation_send_pre74(uuid, text, text, text) rename to conversation_send;
revoke all on function public.conversation_send(uuid, text, text, text) from public, anon;
grant execute on function public.conversation_send(uuid, text, text, text) to authenticated, service_role;

drop function if exists public.agent_hub_autopilot_turn(uuid, text, uuid, text, int, text, int, int);
alter function public.agent_hub_autopilot_turn_pre74(uuid, text, uuid, text, int, text, int, int) rename to agent_hub_autopilot_turn;
revoke all on function public.agent_hub_autopilot_turn(uuid, text, uuid, text, int, text, int, int) from public, anon;
grant execute on function public.agent_hub_autopilot_turn(uuid, text, uuid, text, int, text, int, int) to authenticated, service_role;

drop function if exists public.agent_hub_assist_turn(uuid, text, uuid, text, int, text, int, int);
alter function public.agent_hub_assist_turn_pre74(uuid, text, uuid, text, int, text, int, int) rename to agent_hub_assist_turn;
revoke all on function public.agent_hub_assist_turn(uuid, text, uuid, text, int, text, int, int) from public;
grant execute on function public.agent_hub_assist_turn(uuid, text, uuid, text, int, text, int, int) to authenticated, service_role;

drop function if exists public.conversation_notify_relay(uuid, uuid, text, text, boolean);
alter function public.conversation_notify_relay_pre74(uuid, uuid, text, text, boolean) rename to conversation_notify_relay;
revoke all on function public.conversation_notify_relay(uuid, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.conversation_notify_relay(uuid, uuid, text, text, boolean) to service_role;

-- The read policy and the chat list as migration 70 left them.
drop policy if exists messages_conversation_participant_select on public.messages;
create policy messages_conversation_participant_select on public.messages
  for select to authenticated
  using (
    conversation_id is not null
    and public.conversation_user_is_participant(conversation_id)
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
      m.body,
      m.filtered,
      m.channel,
      m.flags,
      m.status,
      m.created_at,
      public.chat_message_photos(m.id) as photos
    from public.messages m
    where m.conversation_id = p_conversation_id
      and m.seq > coalesce(p_after_seq, 0)
    order by m.seq asc
  ) m;

  return coalesce(v_rows, '[]'::jsonb);
end;
$$;
revoke all on function public.conversation_get_messages(uuid, bigint) from public;
grant execute on function public.conversation_get_messages(uuid, bigint) to authenticated, service_role;

drop function if exists public.admin_set_moderator_mode(text);
drop function if exists public.admin_moderation_decide(uuid, text);
drop function if exists public.admin_moderation_queue();
drop function if exists public.moderation_sweep();
drop function if exists public.moderation_probe_due();
drop function if exists public.moderation_report_health(boolean);
drop function if exists public.moderation_model_failed(uuid, text, boolean);
drop function if exists public.moderation_model_result(uuid, text, text[], text);
drop function if exists public.moderation_claim_pending(uuid, integer);
drop function if exists public.moderation_to_person(uuid, text);
drop function if exists public.moderation_block(uuid, text, uuid);
drop function if exists public.moderation_release(uuid, text, uuid);
drop function if exists public.moderation_kick(uuid);
drop function if exists public.moderation_due_at(timestamptz);
drop function if exists public.moderation_sender_notice(text);
drop function if exists public.moderation_can_see(uuid, text, text);
drop table if exists public.moderation_reviews;
drop function if exists public.moderator_effective_mode();
drop function if exists public.moderator_configured_mode();
delete from public.app_settings where key in ('moderator.mode', 'moderator.state');
