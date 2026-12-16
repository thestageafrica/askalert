# Booking flow attestation (Prompt 136)

Status: **TEMPLATE. Nothing below has been run on the deployed site yet.** Every result is "not run" until someone runs the journey and fills in the evidence. Do not mark an item Pass without a screenshot or transcript.

## Before you start

- Deployed site, Flutterwave **sandbox** keys and test cards only.
- `WHATSAPP_REPLY_MODE=allowlist`. Only allowlisted numbers receive messages.
- `ESCROW_ENABLED=false` and the staged-payout production flags **off**. Do not change them.
- Accounts: one buyer, one vendor, one admin with the operations or super role. Use test data only.
- Evidence rules: screenshots or transcripts go in `attestation-evidence/<item>/`. Never record names, phone numbers, emails, account numbers or raw message text in this file. Use booking IDs and result codes.
- Ledger checks: read commission, VAT and fee-bearer from Settings first and write the numbers used in the item notes. Do not assume rates.
- Time travel (item 10): no time-travel helper was found in the migrations. Either add one in the test project only, or edit the booking timer dates in the sandbox database. Record which you used.

## Result key

Not run / Pass / Fail / Blocked. Open defects go in the last section.

## Journeys

| # | Journey | What to do | What must be true | App | WhatsApp | Evidence | Result |
|---|---|---|---|---|---|---|---|
| 1 | Fixed-price job | Quote, buyer chooses, pays, service, done, admin releases payout manually | One payment; ledger balanced; payout appears in the release queue with its ledger lines before release; one payout after release; pressing release twice pays once | | | | Not run |
| 2 | Inspection first (fee 5,000, job 45,000) | Pay fee, visit, vendor sends job price, buyer pays balance, done, payout | Fee is credited against the job so the buyer pays 40,000 more, not 45,000; ledger lines match the settings rates; vendor payout share is correct | | | | Not run |
| 3a | Skip, buyer asks | Buyer requests skip, vendor accepts with a fixed price | Booking moves to a fixed-price flow; no inspection fee asked | | | | Not run |
| 3b | Skip, vendor asks | Same journey started by the vendor | Same result; buyer must accept | | | | Not run |
| 4 | Skip after the fee was paid | Pay fee, then skip | The fee is credited in full to the job price | | | | Not run |
| 5 | Required-policy service | Pick a service whose policy requires inspection | No skip is offered; admin override works and needs a reason; the override is in the audit log | | | | Not run |
| 6 | Buyer declines after the visit | Visit done, buyer declines the job | Fee kept; vendor paid its share; ledger shows it | | | | Not run |
| 7a | Vendor no-show / no price in 3 days | Let the 3 days pass (time travel) | Full refund to the buyer; ledger reversed; both sides notified | | | | Not run |
| 7b | Buyer cancels before the 24-hour line | Cancel more than 24h ahead | Refund per the booking refund rules | | | | Not run |
| 7c | Buyer cancels after the 24-hour line | Cancel inside 24h | Refund per the rules (fee handling differs from 7b) | | | | Not run |
| 8a | Change request approved and paid | Vendor raises a change, buyer approves and pays | Extra amount paid; ledger and plan updated | | | | Not run |
| 8b | Change request declined | Buyer declines | Nothing charged; booking unchanged | | | | Not run |
| 9 | Report issue | Buyer reports an issue at service or done | Every payout stage frozen, timers stopped, vendor and admin notified, case in `/disputes`. Then decide each outcome in turn (new bookings): refund in full, refund part, release to vendor. Each needs a reason, is audited, notifies both sides, and ledger lines match | | | | Not run |
| 10a | Auto-confirm timers | Time travel past 24h (visit) and 48h (job) | Warning 24h before; auto-confirm at the deadline; ratings open after Done | | | | Not run |
| 10b | Stale and duplicate buttons | Tap Confirm or Report twice, or on an old card | No double effect; a clear message | | | | Not run |
| 10c | Webhook-only and verify-only | Confirm a payment with only the webhook, then with only the verify call | Booking paid once either way; no duplicate ledger | | | | Not run |
| 11 | Same journeys on WhatsApp | Repeat 1 to 9 by message | The stage matches the app at every step; buttons work; send gate respected | | | | Not run |
| 12a | Visit safety: inspection visit | Photo sent before the visit | Buyer sees the photo before the visit | | | | Not run |
| 12b | "Not the person" | Buyer refuses on arrival | Full refund; booking closed | | | | Not run |
| 12c | Missing photo | Vendor does not send one | Visit blocked or flagged as designed | | | | Not run |
| 12d | Different technician | A different person arrives | Handled as designed and logged | | | | Not run |
| 12e | Retake limit | Retake the photo past the limit | Limit enforced | | | | Not run |
| 12f | Same checks on a service visit | Repeat 12a to 12e | Same results | | | | Not run |
| 13 | Screens | Stage bar, next-action card, quote cards, timeline for buyer and vendor on desktop and on phone, light and dark | Nothing cut off; buttons at least 44 px; text readable | | | | Not run |

## What the database tests already cover (not a substitute for the above)

`pnpm verify:db` scenarios 92, 93 (ledger, commission, VAT), 101, 102 (quote types, skip, changes), 105 (WhatsApp booking flow), 108 (visit schedule, no-show), 115 (booking disputes), 116 (release queue, one payout per release), 131 and 133 (visit photo), and 135 (payout transfers). They prove the database rules, not the deployed site, the sandbox payment, or WhatsApp delivery.

## Open defects

| ID | Item | What happened | Severity | Status |
|---|---|---|---|---|
| | | | | |

## Sign-off

Run by: ____ Date: ____ Site build: ____ Flags confirmed (WhatsApp allowlist, staged payout off, escrow off): yes / no
