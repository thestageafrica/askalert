-- Allow Flutterwave as a webhook_events source (Worker → ingest-webhook).

alter table public.webhook_events
  drop constraint if exists webhook_events_source_check;

alter table public.webhook_events
  add constraint webhook_events_source_check
  check (source in ('whatsapp', 'paystack', 'flutterwave'));
