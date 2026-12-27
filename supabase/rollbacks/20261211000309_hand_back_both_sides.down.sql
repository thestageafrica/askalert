-- Rollback for 20261211000309_hand_back_both_sides.sql
-- The one-time repair is not undone: it only reopened chats that nobody was holding.

drop trigger if exists threads_end_chat_hold on public.threads;
drop trigger if exists whatsapp_bot_resume_end_chat_hold on public.whatsapp_admin_actions;
drop function if exists public.threads_end_chat_hold();
drop function if exists public.bot_resume_end_chat_hold();

do $$
declare
  f text;
  v_def text;
begin
  v_def := pg_get_functiondef('public.conversation_handback(uuid)'::regprocedure);
  execute regexp_replace(v_def, '\s*-- handback_all_threads.*?and human_controlled;', '');
  v_def := pg_get_functiondef('public.admin_autopilot_takeover(uuid)'::regprocedure);
  execute regexp_replace(v_def, '-- autopilot_holds_thread.*?(-- Notify buyer via fanout)', '\1');
end $$;

drop function if exists public.end_chat_hold(uuid);
drop function if exists public.chat_hold_threads(uuid);
