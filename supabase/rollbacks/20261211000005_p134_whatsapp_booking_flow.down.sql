drop function if exists public.booking_wa_send_quote(uuid, uuid, text, integer, jsonb, text);
drop function if exists public.booking_wa_quote_options(uuid, uuid);
delete from public.whatsapp_templates
 where name in ('askalert_inspection_choice','askalert_payment_due','askalert_job_price_ready',
                'askalert_inspection_reminder','askalert_change_request','askalert_job_done_confirm')
   and status = 'draft';
drop function if exists public.booking_wa_apply(uuid, uuid, text, integer, text, jsonb);
drop function if exists public.booking_wa_complete(uuid, boolean);
drop function if exists public.booking_wa_claim(integer, integer);
drop function if exists public.booking_wa_plan(uuid, uuid);
drop function if exists public.booking_wa_as(uuid);
drop trigger if exists booking_events_queue_wa on public.booking_events;
drop function if exists public.booking_events_queue_wa();
drop table if exists public.booking_wa_queue;
drop table if exists public.booking_wa_taps;
