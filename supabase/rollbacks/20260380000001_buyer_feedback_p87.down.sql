-- Rollback Prompt 87 buyer feedback.

drop trigger if exists request_events_buyer_fanout on public.request_events;
drop function if exists public.request_events_buyer_fanout();

drop function if exists public.admin_list_buyer_deliveries(uuid);
drop function if exists public.request_run_shortlist_reminders(interval);
drop function if exists public.service_mark_shortlist_ready(uuid);
drop function if exists public.service_set_quote_card_ids(uuid, uuid[]);
drop function if exists public.service_buyer_accept_quote_choice(uuid, int, uuid);
drop function if exists public.buyer_accept_quote_choice(uuid, int);
drop function if exists public.service_park_request(uuid, text);
drop function if exists public.buyer_reopen_request(uuid);
drop function if exists public.buyer_mute_request(uuid, boolean);
drop function if exists public.buyer_list_request_timeline(uuid);
drop function if exists public.buyer_fanout_milestone(uuid, text, jsonb, boolean);
drop function if exists public.buyer_event_kind_to_milestone(text);
drop function if exists public.buyer_milestone_copy(text);

drop table if exists public.buyer_update_deliveries;

alter table public.requests drop column if exists buyer_feedback;

-- Restore prior kind check (Prompt 81).
alter table public.request_events drop constraint if exists request_events_kind_check;
alter table public.request_events
  add constraint request_events_kind_check check (kind in (
    'nudge', 'widen', 'narrow', 'add_vendor', 'message_buyer', 'cancel', 'reassign_inspection', 'close_unmet',
    'created', 'edited', 'matched', 'lead_sent', 'quote_received', 'widened', 'narrowed',
    'accepted', 'booked', 'cancelled', 'expired', 'closed', 'admin_action', 'state_changed'
  ));
