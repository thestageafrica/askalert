# LOOP_GATE_REPORT_V2

Generated: 2026-12-06T19:36:09.124Z
Evidence file: `tools/loop-gate/last-evidence-v2.json`
Harness: `tools/verify` (database + Edge stubs). Playwright: **not used**.
WhatsApp: remain in **allowlist** mode.
Fake Graph API / recorded Claude (rules path) / Flutterwave sandbox RPCs.

## Summary

| Scenario | Result | Evidence |
| --- | --- | --- |
| A. Vendor desk persistence (quote, refresh, revise, withdraw) | PASS | quoteId=31ef8a19-ad51-4234-a5cb-3c2e0250ae66; revision=2; leadPersisted=true; withdrawn=true |
| B. Quote notifications (entitled vs free; Choose 2 parity) | PASS | entitledChannels=["email","in_app","push","whatsapp"]; freeChannels=["email","in_app","push","whatsapp"]; choose2Parity=true |
| C. Ask relay (masking, metering, WA fallback) | PASS | masked=true; vendorMetered=1; buyerMetered=1; waFallbackBlock=true |
| D. Assist (suggestions, Skip, metered send) | PASS | suggestionSkipNoSend=true; labelledSend=true; metered=2 |
| E. Autopilot (ceiling, shortlist, never accepts) | PASS | underCeiling=true; neverAccepts=true; shortlist=true; ceilingSecret=true |
| F. Take-over (buyer, hand-back, admin, kill switch) | PASS | buyerTakeover=true; handback=true; adminTakeover=true; killSwitch=true |
| G. Plans and credits (free/Starter/Pro, dual-mode, top-up) | PASS | freeAndStarter=true; freeAndProVendors=true; dualMode=true; creditsOutThenTopUp=true |
| H. Money and completion (pay, payout, review, claim, inspection) | PASS | bookingId=e6ce9cb2-32c5-40b2-a680-452436a0d3db; paymentId=9ee818dd-7df7-475a-bb82-289b26a9c462; payoutId=8052f773-f179-4681-85c8-688682d8fb8a; reviewId=d5d3d410-3b2f-4f3b-8c05-dc6136ea845f |
| I. Failures (Claude/circuit, template, pay fail, race, webhooks) | PASS | circuitBreakerFallback=true; templateRejectedHandled=true; paymentFailed=true; watchdogs={"outbox_stuck":0,"human_backlog":0,"awaiting_buyer":0,"lifecycle_stuck":0,"missing_reviews":0,"unpaid_bookings":0,"dead_letters_24h":0,"quotes_not_shown":0,"leads_undelivered":0,"inspection_noshows":0,"payments_unverified":0} |
| J. Privacy (masking; no PII in gate audit payload) | PASS | deskMaskPhone=true; hubMaskContacts=true; noPiiInGateAuditPayload=true |

**Pass count: 10/10**

\* Live WhatsApp allowlist smoke on a staging project is still required before public open.

## Known gaps

1. Full WhatsApp Graph capture still uses allowlist + fake Graph in the verify harness — not a public Graph call in this gate.
2. Playwright browser journeys (vendor desk refresh UI, WA button taps) were **not** added (per pack: ask first). Prompt 98/101 journeys remain unit/DB-level.
3. Inspection path in H proves checkout → `inspection_booking_id`; full on-site fee → quote → job pay is covered in verify `81` (P104).
4. Vendor-ghost SLA beyond undelivered-lead watchdog is documented as ops follow-up (owner: ops / Prompt 89 watchdogs).

## P0 failures

None in the DB gate run.

## Fixture fixes applied for gate honesty

- Older scenarios that used `involvement: 'autopilot'` without Starter credits (P86/87/88/90) now use `assist` so create_request does not trip Autopilot metering.
- P81 dedupe/abuse fixtures assign a high `requestsPerMonth` plan so plan limits do not mask abuse-limit checks.
- Admin message deep-link assertion accepts `/app/request/<id>`.
- P86 double-accept race now uses a second vendor quote (same-quote re-agree is idempotent since P104).

## Go / no-go

**Recommendation: GO for allowlist WhatsApp + sandbox Flutterwave continued rollout; do not open WA public until staging smoke signed off.**

Do **not** start Phase 10 (referral) or open WhatsApp to the public until A–J are green on staging with allowlist still on.

## How to re-run

```bash
VERIFY_ONLY=p105 pnpm verify:db
node tools/loop-gate/write-report-v2.mjs
```

Full suite (includes P90 + P97–P104 + P105):

```bash
pnpm verify:db
node tools/loop-gate/write-report-v2.mjs
```
