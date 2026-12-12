# Phase 12D deploy plan: fixes and fine tuning before Prompt 135

Written for: the AskAlert owner, to approve and run in order.

Status when written: Prompts 131 to 134 and the invoice and VAT change are pushed (`d43b0d4`). Migration `20261211000006` is pushed to git but not yet applied to the live database (`pnpm db:push`).

Rules that apply to every release: money in integer kobo, no escrow or "hold" words in user text, no phone numbers or names in logs, design tokens only, 44 px touch targets, light and dark mode, a rollback file for every migration, and `WHATSAPP_REPLY_MODE=allowlist` until the Prompt 136 attestation passes.

## Release order at a glance

| # | Release | Needs a migration | Needs a function deploy | Size |
|---|---|---|---|---|
| R0 | Apply invoice and VAT migration (already built) | `…06` | none | minutes |
| R1 | Visit code returns to the buyer and vendor | `…07` | none | small |
| R2 | Prompt 133B: visit date and time, reschedule, no-show, arrival | `…08` | `process-jobs` | medium |
| R3 | Filters, in app and admin | none | none | medium |
| R4 | Vendor bookings redesign, buyer polish, admin bookings view | small `…09` | none | medium |
| R5 | Auto-confirm countdown and reminder event, expired-invoice recovery, money display | `…10` | `process-jobs` | small |
| R6 | Prompt 135 (disputes, bank account, release screen, transfers) | several | several | large, own plan |

Ship R0 to R5 as separate commits and separate pushes so any one can be rolled back alone.

---

## R0. Apply the invoice and VAT migration

1. `pnpm verify:db` (last run: 492 passed, 1 failed, the known flaky scenario 41).
2. `pnpm db:push`.
3. Check the admin rate settings: VAT must be switched on or no VAT line will show.
4. Test: open a booking with an unpaid fee, tap Pay, and confirm the invoice shows a pay number, an expiry countdown and the VAT line.

Rollback: `supabase/rollbacks/20261211000006_booking_invoice_and_vat.down.sql`.

## R1. Visit code returns (regression fix)

Problem: the 4-digit `check_in_code` is generated when the inspection fee is paid, but `get_booking_plan` does not return it and the new panel does not show it.

Build:
- `get_booking_plan` returns `arrival_code` to the buyer only (null for the vendor and admin).
- Fee paid stage, buyer: card "Give this code to the vendor when they arrive".
- Vendor: a code field beside "I have arrived"; the server checks the code.
- WhatsApp payment confirmation to the buyer includes the code. Never to the vendor.
- The code never appears in logs, the timeline, vendor or admin responses.

Tests: buyer sees the code, vendor and stranger never do, a wrong code is refused and counted, the right code advances the stage, and a repeated tap changes nothing.

Deploy: `pnpm db:push`, then push to git (Cloudflare Pages builds the web).

## R2. Prompt 133B: visit date and time, reschedule, no-show, arrival

Scope:
1. **Vendor sets the visit time.** `booking_set_visit_time(booking, when, note)`. A date and time picker in the vendor's inspection step, in Lagos time, not in the past, maximum 14 days ahead. It replaces the free-text slot label. Required before "arrived". Decision for the owner: required before the fee is paid, or allowed after payment (default proposed: required to send the inspection offer, editable after).
2. **Reschedule.** Either side proposes a new time with a short reason. The other side accepts or declines. A decline keeps the old time. Cap of 2 changes. None within 2 hours of the visit unless an admin allows it. The paid fee stays. Reminders at 24h and 2h move. Every change writes a `booking_events` row and shows on the timeline.
3. **No-show and cancellation rules.** Define the refund and payout effect when the vendor or the buyer misses a visit (rules written into settings, applied by the existing refund and payout functions). Prompt 137 depends on these rules.
4. **Arrival step.** "I have arrived" needs the code (R1) and a visit time. The buyer is told. Admin override with a reason.
5. **Request card.** A line "Visit: Thu 12 Dec, 10:00" with a status chip (Proposed, Confirmed, Changed, Reschedule requested). Shown in the stage bar, the timeline, the buyer requests list, the vendor bookings list, the admin bookings view, and as an "Add to calendar" link.
6. **WhatsApp.** The time goes into the payment confirmation and the reminders. Proposals arrive as buttons: Accept, Suggest another time, Keep current. Uses the existing signed buttons. The reschedule action goes back into the next-action card.

Tests: past date refused, only the vendor sets the first time, both sides propose, cap and 2-hour rule enforced, reminders move, decline keeps the old time, visit time unlocks "arrived", no-show outcomes, a stale or repeated button changes nothing.

**R2 status: built, awaiting your go to commit.** Migration `20261211000008_visit_schedule_noshow.sql` (rollback included). New admin-tunable settings on `booking_policy_settings` (change with `admin_update_booking_policy`): check-in grace 20 min, check-in opens 30 min, reschedule limit 2, cut-off 2 h, max days ahead 14, strike limit 3, no-show review 7 days, arrival code tries 5, late-cancel refund 100%, plus two switches that default off: `require_arrival_before_visit_done` and `require_visit_time_on_offer`.

**R2 fix (migration `…10`):** the visit events had no notification templates, so nobody was notified in the app of a reschedule request, a new time, a check-in or a missed visit. Templates added for all ten visit events; each person is sent to the right screen (buyer: requests, vendor: bookings). Push goes with the in-app notification. WhatsApp for the same events was already built (it needs the templates approved and the send gate open).

Known gaps in R2, to be decided or built later:
- Location-based check-in is not built; arrival is proved by the code and timestamps only.
- The two switches above default off because the WhatsApp quote flow has no date step and the vendor arrival screen is new. Turn them on in settings once vendors are used to it.
- The admin review of a no-show supports "confirm" and "refund buyer"; paying the vendor after a refund is not built.
- Late buyer cancellation refunds the fee less the AskAlert commission (times the percentage setting). Please confirm this reading of your rule.
- Refund reversals are proportional across vendor, VAT and commission lines, so the commission is not retained to the kobo.
- The admin settings screen for the new fields is not built yet; set them through the SQL function until R4.
- The visit time is not yet shown in the buyer requests list, vendor bookings list or admin view (R4).

Deploy: `pnpm whatsapp:bundle-edge`, `pnpm whatsapp:bundle-outbound`, `pnpm verify:db`, `pnpm db:push`, deploy `process-jobs`, push to git.

## R3. Filters (app and admin)

One shared filter bar component that keeps its choices in the URL query string (static export friendly), with a "Clear filters" action and an empty state when nothing matches.

- Buyer requests list: service (catalog names, never slugs), status chips, date range, search.
- Vendor bookings: service, status, "needs my action", sort by visit time.
- Admin: requests, inspections, disputes, payouts and the new bookings view get service, category, stage, dispute or refund flag, vendor, buyer and date.

Tests: filters apply and persist across reload, a service with no results shows the empty state, and the filter bar works in dark mode and at phone width.

**R3 status: built.** Migration `20261211000009_vendor_bookings_service.sql` (small: the vendor bookings list also returns the service). Shared filter bar keeps its choices in the address bar. Done: buyer requests (search, service, status, date), vendor bookings (search, service, status, date), admin disputes and payouts (status, search, date). Admin requests already had service, status, date and search. Also: the vendor bookings list shows the visit time and a "Reschedule request waiting for you" chip, and opens that booking automatically. Not done: admin inspections is a catalog settings table (no bookings in it; the admin bookings view comes in R4); URL persistence for the admin requests queue; the vendor "needs my action" filter and sort by visit time (R4, with the redesign).

Deploy: `pnpm db:push` (migrations 09 and 10), push to git.

## R4. UI improvements

- **Vendor bookings (largest change):** a card per job with the service headline, buyer first name, area, visit time, status chip and next action; tabs for Needs action, Upcoming, In progress, Completed, Disputed; full-screen detail replacing the "Open booking steps" toggle; a sticky next-action bar on phones; an earnings summary at the top (waiting versus paid).
- **Buyer:** stage bar, next-action card and a "paid and still owed" panel at the top; one "Other quotes (n)" fold; the code card, visit time and vendor card in the Visit stage; friendly error and empty states with a retry.
- **Admin:** a bookings list (stage, state version, dispute and payout status) and a booking detail with timeline, ledger lines and payments; every override needs a reason and is audited.

**R4 status: built (partly).** Migration `20261211000011_booking_screens.sql` (vendor list also returns stage, next action, paid out and owed; admin_list_bookings and admin_get_booking, read-only, no names or phone numbers). Vendor bookings: tabs (Needs action, Upcoming, In progress, Completed, Disputed), earnings summary (waiting versus paid out), next-step chip, and a full-screen booking page at /vendor/bookings/detail/?id=. Admin: Bookings list and detail (stage, search, date filters kept in the address bar; timeline, payments, payouts, refunds, ledger; missed-visit review with a required reason), and a Booking rules panel in Settings that edits every timing and figure through the audited function. Not done: sticky next-action bar on phones; the buyer polish items (stage bar, "paid and still owed" panel, "Other quotes" fold); admin stage overrides (view only); buyer-side chip for a reschedule waiting in the requests list.

Deploy: `pnpm db:push` (migration 11), push to git.

## R5. Smaller gaps

- Expose the auto-confirm setting in the plan and show "auto-confirms in 31h".
- Add the event that produces the 24h-before-auto-confirm reminder so the WhatsApp rule has something to send.
- Expired invoice: the Pay button says so and offers a fresh invoice.
- Money display: the buyer sees fee, credit toward the job and balance before paying; the vendor sees receive amount with commission and VAT as separate lines.
- Extra work shows who approved it and the new total, and is visible on the invoice.

**R5 status: built, except the admin plan setting and the sticky bar.** Migration `20261211000014_r5_smaller_gaps.sql` wraps `get_booking_plan` (adds auto_confirm_at, auto_confirm_hours_left; the buyer and vendor cards say "auto-confirms in Nh"), `process_booking_timers` (writes `job_auto_confirm_reminder` once, 24h before auto-confirm, which the WhatsApp rule already maps) and `get_payment_invoice` (expired flag, booking id, credit toward the job, extra work with who approved and the new total, vendor receive lines with commission and VAT). New `renew_expired_payment`: the expired invoice shows "Get a fresh invoice". The auto-confirm hours are still edited in Booking rules in admin Settings. Also shipped between R4 and R5: migration `…12` (vendor cannot read inspection_bookings, so not the arrival code) and `…13` (the app's inspection pay buttons make a full invoice).

Deploy: `pnpm db:push` (migrations 12, 13, 14), deploy `process-jobs`, push to git.

## Gate checklist for every release

1. `pnpm lint`, `pnpm typecheck`, `pnpm test`.
2. `pnpm verify:db`: report the pass count (scenario 41 is a known flaky email test).
3. `pnpm mock-guard` and `pnpm build` (the local build fails on `NEXT_PUBLIC_SITE_URL`; Cloudflare uses the https value).
4. Regenerate the edge bundles when WhatsApp or `process-jobs` sources change.
5. New SQL has a rollback file in `supabase/rollbacks`.
6. Screenshots on desktop and phone for every screen change (not produced so far; Prompt 136 needs them).

## Before Prompt 136 can pass

- `BOOKING_BUTTON_SECRET` set and the three functions deployed.
- Meta approval of the six booking templates (plus any new reschedule template).
- Screenshots and WhatsApp transcripts for every flow.
- Still open: live Flutterwave refund and payout calls, the Iconberg production booking, rollback files never run.

## R6. Prompt 135, split into three releases

**135a status: built (migration `20261211000016_booking_disputes.sql`).** Reporting an issue (app or WhatsApp) opens a case in `claims` with the stage it was at, freezes the payout (the freeze and the timers' skip already existed), tells the other side and the admins. Admin desk: Disputes page, "Booking issues" section: refund in full, refund part, or release to the vendor, each needing a reason, audited, both sides told. Not done: evidence photos (needs a storage bucket, an upload screen and the scanner); the vendor's reply to the issue.

**135c status: release screen built (migration `20261211000017_payout_release_queue.sql`).** Admin Payouts page, "Payouts to release": each payout with its ledger lines and a balance check shown before the Release button; stopped, waiting, ready and failed states; Try again keeps the same reference, so a payout cannot go out twice. Not done: Flutterwave sandbox transfers with retry and backoff, DIRECT_SPLIT reconciliation (expected versus settled), notifications 14 to 19 review.

**135b status: built, except the WhatsApp confirm.** Migration 18 (tables, review queue, 48-hour change pause, locks), Edge Function `vendor-bank` (needs deploy; add to config; uses `FLW_SECRET_KEY`/`FLW_SECRET_KEY_TEST`), vendor page `/vendor/account/payout/`, admin review desk on Payouts, pause length in Settings → Booking rules. After editing `packages/payments/src/bank-match.ts` run `pnpm bank-match:sync-edge`. Not done: confirming the account on WhatsApp (needs the button-token flow); the old onboarding wizard bank fields still show but the saved account is now only changed through the new page. Sandbox name resolution will likely send names to review.


- 135a: disputes (case, reason, photos, admin refund or release with audit, notifications).
- 135b (done except WhatsApp confirm): vendor bank account (name resolution, fuzzy match, confirm in app and WhatsApp, 48-hour payout pause after a change, worded without the word "hold").
- 135c: admin release screen with ledger lines, Flutterwave sandbox transfers with retry, reconciliation, notifications 14 to 19.

## Decisions (confirmed by the owner)

1. Visit time: required to send an inspection offer, editable afterwards.
2. Reschedule: 2 changes, none within 2 hours of the visit unless an admin allows it.
3. No-show and cancellation rules (inspection visits):
   - Vendor no-show (buyer ready, vendor not checked in within the grace time of the slot): full refund to the buyer including VAT by credit note, vendor gets nothing and a strike, buyer is offered a priority rebook.
   - Buyer no-show (vendor checked in on time with the in-app proof and waited the grace time): no refund, vendor is paid the fee less AskAlert commission, no strike.
   - Neither checked in, or the evidence conflicts: full refund, no payout, flagged for admin review. Admin can overturn either way within the review window.
   - Buyer cancels 24h or more before the slot: full refund. Under 24h: fee less AskAlert commission refunded, the vendor keeps the rest. Vendor cancels any time: full refund, strike if under 24h.
   - Every outcome is decided on the server from check-in timestamps and location, never from a button the other party can press. Each writes a ledger entry, a credit note where VAT applies, and a notification to both sides. No personal data in logs.
4. VAT is charged only on the AskAlert commission. **Changed by the owner:** the buyer pays it, added on top of the stage amount (migration `…15`). Admin Settings, Rates & Fees has a switch "Buyer pays VAT on the AskAlert service fee (bookings)"; off, the VAT comes out of the vendor share as before. It needs "VAT enabled" to have any effect. `payments.amount_minor` is the amount charged; `payments.base_minor` is the stage amount.

## Admin settings (no code change needed to tune these)

All figures live in the booking settings table the admin already edits (`catalog` and rate settings screens), with an audit entry on every change. Defaults in brackets.

| Setting | Default |
| --- | --- |
| Check-in grace time after the slot | 20 min |
| Check-in opens before the slot | 30 min |
| Free cancellation window for the buyer | 24 h |
| Late buyer cancellation: share of the fee refunded (fee less commission) | rule, not a number |
| Strike for a vendor cancelling under the window | on |
| Strikes before admin review of the vendor | 3 |
| Admin review window to overturn a no-show outcome | 7 days |
| Reschedule limit per booking | 2 |
| Reschedule cut-off before the visit | 2 h |
| Maximum days ahead for a visit time | 14 |
| Reminders before the visit | 24 h and 2 h |
| Auto-confirm: visit / job | 24 h / 48 h |
| Warning before auto-confirm | 24 h |
| Check-in code length and tries allowed | 4 digits, 5 tries |
| Invoice expiry | existing setting |
| Priority rebook offered after a vendor no-show | on |

The location rule for check-in (how close the vendor must be) is also a setting, with the default decided when the capture screen is built.
