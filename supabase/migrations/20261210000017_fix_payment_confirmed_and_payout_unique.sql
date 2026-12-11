-- Two defects found while reviewing the failing verify:db scenarios.
--
-- 1. payouts had no unique constraint on payment_id, but the payment
--    resolution code (P129d, fix_confirm_plan_payment) writes
--    "on conflict (payment_id) do nothing" and so raised
--    "no unique or exclusion constraint matching the ON CONFLICT specification".
--    Each payment produces at most one payout (the staged reference is
--    booking + purpose, one payment per purpose), so one row per payment is
--    the intended rule. NULL payment_id rows are unaffected. If production
--    already holds two payouts for one payment this fails loudly instead of
--    deleting money rows; resolve those by hand first.
create unique index if not exists payouts_payment_id_uidx
  on public.payouts (payment_id);

-- 2. The same code calls notify(... 'payment.confirmed' ...) but no template
--    was ever seeded, so notify raised 'unknown event_key'.
insert into public.notification_templates
  (event_key, mode, title_tmpl, body_tmpl, deep_link, channels, wa_template)
values
  ('payment.confirmed', null,
   'Payment confirmed',
   'Your payment of {{amount}} was received.',
   '/app/requests/',
   '["in_app","push"]'::jsonb,
   null)
on conflict do nothing;
