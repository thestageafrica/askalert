-- Down for 20261211000113.
drop trigger if exists notices_display_label_trg on public.notifications;
drop trigger if exists notices_display_label_trg on public.buyer_update_deliveries;
drop trigger if exists notices_display_label_trg on public.request_events;
drop function if exists public.notices_display_label();
drop function if exists public.display_label(text);
