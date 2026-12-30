-- Down for 20261211000521_window_code_and_relay_undo.sql. Deploy the earlier process-jobs too: without these functions the new one sends as before,
-- with no time to cancel, and answers a pull-up code with "That link has expired".
-- Messages still waiting go at the next run. Codes and the 'confirmed' taps are lost.
drop trigger if exists whatsapp_relay_undo_note on public.whatsapp_outbox;
drop trigger if exists whatsapp_relay_undo_clock on public.whatsapp_outbox;
drop function if exists public.whatsapp_relay_undo_note();
drop function if exists public.whatsapp_relay_undo_clock();
drop function if exists public.whatsapp_relay_next_due();
drop function if exists public.whatsapp_relay_with_undo(text, jsonb);
drop function if exists public.whatsapp_relay_hold(uuid);

select public.migration_patch('521 down', 'public.whatsapp_relay_cancel(uuid, uuid)', array[
  $a$  return v_answer;$a$, $b$  return 'cancelled';$b$,
  $a$    if v_out.status = 'queued' then v_answer := 'cancelled'; end if;
$a$, '',
  $a$
  with gone as (
    delete from public.notifications n using public.conversation_participants p
     where p.conversation_id = v_msg.conversation_id and p.role <> v_msg.sender_role and n.user_id = p.user_id::text
       and n.created_at > now() - interval '10 minutes' and n.data->>'message_id' = v_msg.id::text
    returning n.id, p.user_id
  )
  update public.push_event_deliveries d set status = 'skipped', reason = 'sender_cancelled' from gone g
   where d.notification_id = g.id and d.user_id = g.user_id and d.status = 'queued';$a$, '',
  $a$  v_answer text := 'withdrawn';
$a$, '']);
select public.migration_patch('521 down', 'public.whatsapp_takeover_class(text, jsonb)', array[
  $a$when p_key like 'window-set:%' or p_key like 'booking:%'$a$, $b$when p_key like 'booking:%'$b$]);

drop function if exists public.whatsapp_window_code_use(uuid, text, text);
drop function if exists public.whatsapp_window_code(text);
drop table if exists public.whatsapp_window_codes;
delete from public.whatsapp_window_taps where action = 'confirmed';
alter table public.whatsapp_window_taps drop constraint whatsapp_window_taps_action_check;
alter table public.whatsapp_window_taps add constraint whatsapp_window_taps_action_check check (action in ('dismissed', 'opened'));
update public.app_settings set value = value - 'window_set_body' where key = 'whatsapp.first_contact_texts' and value ? 'window_set_body';
delete from public.price_changes where key = 'relay_undo_seconds';
delete from public.price_settings where key = 'relay_undo_seconds';
