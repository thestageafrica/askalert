# LOOP_STATUS — marketplace loop truth audit (Prompt 96)

**Date:** 6 December 2026  
**Scope:** Marketplace loop truth + Prompt 100 buyer quote notify.  
**Providers:** sandbox / allowlist WhatsApp.  
**Context:** `.docs/PLAN_P82-87_marketplace_loop.md`, Product Spec §57, Prompts 76–90 Checks.

**Global metering note:** Prompt 97 landed `consume_entitlement`. Prompt 100 drains `buyer_update_deliveries` through process-jobs with the same meter for WhatsApp quote cards/templates (plus a limited free WA nudge). Engines wired: `request_create`, `conversation_send`, WA lead alerts, quote rate-limits, WhatsApp outbox, buyer quote notify. UI plan-store and notifications-store read the server when Supabase is on.

---

## Stage register

| # | Stage | DB / function | UI wired | Channel send | Metering | Status | Effort | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Request created (app + WhatsApp) | `request_create`, `buyer_create_request` (`…_p81*.sql`) | App → `buyer-remote` → RPC; WA capture → `request_create` | N/A (create) | Partial (`request_check_entitlement` only) | **working** | S | `new-request-flow.tsx`, `process-job.ts`, verify `60`, `71` |
| 2 | Matching | `request_run_matching`, `request_matches` (`…_p82.sql`) | Triggered on create; no manual UI needed | N/A | None | **working** | S | `packages/core/src/request-matching.ts`, verify `61` |
| 3 | Outreach waves | `request_outreach_wave`, second wave, widen, timers | Admin nudge/resize RPCs | Via deliver (see 5) | None | **working** (engine); WA incomplete | M | `…_p82.sql`, `…_p89.sql`, verify `61` |
| 4 | Lead created | `create_vendor_lead` → `vendor_leads` | Via vendor list | In-app notification on deliver | Daily lead cap only | **working** | S | `…_p82` / hub-parity `…_p83` rewrite |
| 5 | Lead delivered (in-app / push / WA) | `request_deliver_match_lead`, `lead_delivery_attempts` | In-app notification row | In-app **yes**; WA logs `queued_for_outbox` **without** `whatsapp_outbox` insert; push **missing** | Missing | **partial** | M | Latest body in `20260383000001_wa_request_hub_parity_fix.sql`; unused `packages/channels/src/whatsapp/vendor-lead-delivery.ts` |
| 6 | Vendor sees the lead | `vendor_list_leads`, `vendor_get_lead` | `leads-inbox.tsx` ← `vendor-store` (P98 desk) | In-app view | Server plan state (P97) | **working** (app); WA still open | S | P98: remote-only when Supabase on; Quoted filter + deep links; demo mode only when off |
| 7 | Instant quote | `request_compute_instant_quote`; kind `instant` in send | No Instant action in UI | Intended on deliver; **regressed** in hub-parity rewrite | N/A (not metered) | **partial** | M | Auto-send removed in `…_p83` rewrite; verify `70` can still send kind |
| 8 | Rate-card quote | `vendor_send_quote` accepts `rate_card` | P98 desk sends kind **`rate_card`** with computed price | WA `lead:rate_card` built; inbound **unhandled** | N/A | **working** (app); WA **missing** | S | `lead-detail-panel.tsx`, verify `62` |
| 9 | Custom quote | `vendor_send_quote` → `quotes`, revisions, `quote_received` | App custom + itemised + revise/withdraw | WA text parse exists, **not wired** in inbound | None | **working** (app); WA **missing** | M | `lead-detail-panel.tsx`, `vendor-quote-parse.ts`, verify `62` |
| 10 | Inspection offer | kind `inspection_offer`; `inspection_bookings` | Vendor desk can send offer; buyer journey mostly local | Not found for WA | None | **partial** | M | `lead-detail-panel.tsx`; `inspection-journey.tsx` (localStorage); LOOP_GATE B PARTIAL |
| 11 | Quote visible to buyer | `buyer_get_request` / list return quotes | Request detail + compare | In-app | N/A | **working** | S | P100: real rating/badges/response time/validity; no hardcoded 4.8 or always-recommended |
| 12 | Buyer notified (in-app / push / WA) | `buyer_fanout_milestone`, `buyer_update_deliveries` (`…_p87` + `…_p100`) | Bell ← `buyer_list_notifications` | process-jobs drain → push / WA outbox / email; `consume_entitlement`; quiet hours | Wired (P97) | **working** | M–L | P100: `buyer-deliveries.ts`; verify `77` |
| 13 | Vendor question (Ask) | `vendor_ask_question`, `conversation_ensure_buyer_vendor`, `conversation_send` + notify | Desk Ask → hub + `/vendor/chat` | `lead:ask` → type prompt → relay | SENDER `relay_message` (P97) | **working** | M | P101: migration `…_p101`, verify `78` |
| 14 | Buyer answer | Hub send / route inbound + notify ladder | Buyer `/app/chat` hub; vendor inbox | WA inbound + fallback in-app/push | Server meter (no double client charge) | **working** | M | P101 round-trip; verify `78` |
| 15 | Assist draft | `agent_hub_assist_turn`, `agent_suggestions`; `agent-turn` Edge | Suggestion cards Send/Edit/Skip in `/app` + WA buttons | Rules-first Assist; Claude via agent-turn when needed | `assist_suggestion` + `ai_call` (P97) | **working** | L | P102: verify `79`; admin Agent page costs/kills |
| 16 | Autopilot negotiation | `negotiation_*` RPCs + sessions (`…_p86.sql`) | **None** in `apps/web` | Not live | Missing | **partial** (SQL/pkg); product **missing** | L | `packages/negotiation`, verify `66` |
| 17 | Buyer take-over | No buyer takeover RPC | Local `agentInControl` toggle only | N/A | N/A | **mocked** | M | `chat-view.tsx` |
| 18 | Admin take-over | `conversation_takeover` / handback; WA desk takeover | Admin WhatsApp desk + hub | Stops bot when human_controlled | N/A | **working** | S | `apps/admin` whatsapp live + desk |
| 19 | Shortlist | `request_build_shortlist`, accept-choice RPCs | No buyer Choose UI / negotiation settings | WA Choose 1/2/3 → `service_buyer_accept_quote_choice` | None | **partial** | M | verify `66`, `67`, `70` |
| 20 | Accept | `buyer_accept_quote` | `acceptRemoteBuyerQuote` | WA Choose path | N/A | **working** | S | verify `62`, `70` |
| 21 | Booking | Created on accept/checkout; slot holds | Buyer + vendor bookings screens | Milestone fan-out via `request_events` | N/A | **working** | S | P83/P88/P104; verify `81` |
| 22 | Payment (Flutterwave sandbox) | `buyer_checkout_quote`, inspection fee/job pay, sandbox + webhook (`…_p88`/`…_p104`) | Checkout sheet + inspection journey + return | Webhook via `process-jobs` | N/A | **working** | S | verify `68`, `70`, `81` |
| 23 | Vendor payout record | `payouts` on verify; admin list | Admin payouts view; vendor earnings thin | N/A | N/A | **working** (record + admin); vendor UI **partial** | S | verify `68`, `70`, `81` |
| 24 | Job completion | `vendor_mark_booking_completed`, `buyer_confirm_job_done`, inspection events, auto-complete | Vendor bookings + buyer request detail | `job_completed` fan-out | N/A | **working** | M | P104; verify `81` |
| 25 | Review | `reviews` + `buyer_submit_review` | Buyer review form on request detail + inspection journey | `review_request` fan-out | N/A | **working** | M | P104; verify `81` |
| 26 | Claim | `claims` + `buyer_open_warranty_claim`; admin resolve | Buyer `claims-view` + warranty on fulfilment UI | `claim_update` fan-out | N/A | **working** | S | verify `68`, `81` |

---

## Mock register

Every store, seed or fixture that can still feed a production screen, and what should replace it.

| # | Path | Feeds | Prod risk | Replace with |
| --- | --- | --- | --- | --- |
| 1 | `apps/web/src/lib/vendor/mock-leads.ts` | Guard prove fixture only (empty export) | **No** (P98 cleared) | Keep for `--prove`; do not import from product routes |
| 2 | `apps/web/src/lib/vendor/vendor-demo-mode.ts` | Labelled demo desk when Supabase **off** | Low (dev only) | Remains demo-only; live path uses RPCs |
| 2b | `apps/web/src/lib/vendor/vendor-store.tsx` | `/vendor/*` draft + remote desk | **Cleared** for leads (P98) | Remote-only when Supabase on; session demo desk when off |
| 3 | `apps/web/src/lib/app/notifications-store.tsx` | Seed notification → `req_shortlet_01` | **cleared (P100)** — `buyer_list_notifications` when Supabase on | — |
| 4 | `apps/web/src/lib/app/plan-store.tsx` | Buyer + vendor entitlement UI | **cleared (P97)** — server RPCs when Supabase on; demo only offline | — |
| 5 | `apps/web/src/lib/app/mock-data.ts` (demo escrow copy) | Landing protect slider | Low (marketing) | Keep DEMO_* marketing fixtures |
| 6 | `apps/web/src/lib/app/mock-store.tsx` | Buyer shell account; offline chat demo only | **cleared (P101)** — empty chats when Supabase on; hub list | — |
| 7 | `apps/web/src/lib/app/buyer-matching.ts` offline preview | New-request match preview | **cleared (P100)** for live path; offline rename only | Live matching after submit |
| 8 | `apps/web/src/lib/app/buyer-remote.ts` hardcoded `rating: 4.8` / always-recommended | Request compare, checkout | **cleared (P100)** | — |
| 9 | `apps/web/src/components/app/inspection-journey.tsx` localStorage | Inspection booking state | **cleared (P104)** — DB RPCs when Supabase on | — |
| 10 | `apps/web/src/lib/app/push-client.ts` `DEMO_USER_ID` | Push upsert when misconfigured | **cleared (P100)** — uses `auth.getUser().id` | — |
| 11 | Catalog/geo package seeds | Offline fallbacks in new-request / vendor | YES as silent fallback | Prefer published snapshot; fail closed when Supabase on |
| 12 | Landing phone/protect demo numbers | Marketing only | Low (intentional) | Keep as marketing; optional banner not required |
| 13 | Admin `ops-store` / site-pages seeds | Admin until RPC refresh | Admin only | Always require `admin_list_*` |
| 14 | Test fixtures (`test-fixtures.ts`, verify fixtures, seed.sql) | Tests / DB bootstrap | No (not UI) | Keep |

**Existing guards before Prompt 96:** catalog localStorage ban test (`no-local-catalog-stores.test.ts`); copy-lint. **No** mock-import eslint, build guard, or MOCK DATA banner existed.

---

## Mock guard (installed this prompt)

| Piece | Location | Behaviour |
| --- | --- | --- |
| Build-time scanner | `scripts/mock-guard.mjs` | When Supabase public env is configured, fails on **new** banned imports outside the P96 allowlist; `--strict` ignores allowlist; `--prove` asserts detection works |
| Lint | `apps/web/eslint.config.mjs` | `no-restricted-imports` for banned mock modules; temporary overrides for allowlisted files until P97/P98 |
| Scan test | `apps/web/src/lib/mock-guard/no-mock-imports.test.ts` | Scans production routes; allowlist must shrink over P97–P104; proves intentional offender fails |
| Dev banner | `apps/web/src/components/dev/mock-data-banner.tsx` | Shows **MOCK DATA** in development when a shell reports mock fallback |

Allowlisted offenders (must clear in later prompts): ~~`vendor-store` → `mock-leads` (P98 cleared)~~; ~~`plan-store` mock purchase (P97 cleared)~~; ~~`notifications-store` seed / `buildDemoMatchVendors` / `DEMO_USER_ID` (P100 cleared)~~; ~~`mock-store` → `mock-data` (P101 cleared)~~. Landing `protect-slider` may keep DEMO_* marketing fixtures.

---

## Prompts 76–90 vs Checks

| Prompt | Status | Evidence | Still open vs Checks |
| --- | --- | --- | --- |
| 76 BytID | **done** | `…_identity_checks_p76.sql`, `vendor-identity-check`, admin SANDBOX banner, verify `54` | Live smoke (wrong key, kill switch) on staging |
| 77 Phone gate | **done** | `…_phone_verification_p77.sql`, VERIFY path, UI card, verify `55` | Live allowlist Checks 1–5 |
| 78 First contact | **done** | `first-contact.ts`, claim `/auth/claim/`, verify `56` | Live welcome → claim → vendor draft |
| 79 Templates | **partial** | Pack2, `TEMPLATE_EVENT_MAP.md`, marketing opt-in, verify `57` | Nearly every event **Not wired**; Meta Sync + phone test |
| 80 Catalog SSoT | **done** | `packages/catalog`, admin publish, no local stores test, verify `58`/`59` | Live rename → five surfaces |
| 81 One request service | **done** | `request_create` shared, verify `60` | Live admin desk naming parity |
| 82 Matching / outreach | **partial** | Matching + leads, verify `61` | WA outbox still log-only; instant quote regressed |
| 83 Quotes / vendor desk | **partial** | `quotes` + RPCs, P98 desk UI, verify `62` | Ask stub (P101); WA quote parity |
| 84 Conversation hub | **partial** | Hub SQL + buyer chat partial, verify `63`/`64` | Buyer↔vendor relay + Ask not wired |
| 85 Claude agent | **done** (Assist via P102) | `packages/agent`, `agent-turn`, verify `65`/`79` | Autopilot send-without-approval is Prompt 103 |
| 86 Negotiation | **partial** | `packages/negotiation` + SQL, verify `66` | Autopilot not live in conversations |
| 87 Buyer feedback | **done** (drain in P100) | Fan-out SQL + P100 drain, verify `67`/`77` | Preferential channel polish; Ask relay is P101 |
| 88 Money | **done** | P88 migrations, checkout, admin payments, verify `68` | Staging sandbox + thin vendor earnings |
| 89 Watchdogs | **done** | Detectors, `/health`, `/funnel`, verify `69` | Live stop-processor Check |
| 90 Loop gate v1 | **partial** | `LOOP_GATE_REPORT.md`, verify `70` | B PARTIAL; Playwright not used; keep WA allowlist |
| 105 Loop gate v2 | **done** | `.docs/LOOP_GATE_REPORT_V2.md`, verify `82` | A–J 10/10; WA allowlist; Playwright not used |

`COMPLETION_REPORT.md` is stale (Prompt 61 era). Prefer this file, `LOOP_GATE_REPORT.md`, and `PLAN_P82-87_marketplace_loop.md`.

---

## Prioritised punch list

### P0 — blocks the loop

1. ~~**Vendor desk persistence (Prompt 98)**~~ **done:** remote-only desk when Supabase on; Quoted filter; Quotes/Deals; `vendor_dashboard_stats`.
2. ~~**Server plans + `consume_entitlement` (Prompt 97)**~~ **done** — RPC + ledger + UI + verify `76`.
3. **Lead WA delivery (Prompt 99):** enqueue real `whatsapp_outbox` from `request_deliver_match_lead`; restore instant quote; align verify 61.
4. ~~**Buyer quote notify drain (Prompt 100)**~~ **done** — drain + notifications RPC + honest compare; verify `77`.

### P1 — loop incomplete without these

5. ~~**Ask relay + vendor chat (Prompt 101)**~~ **done** — verify `78`; `/vendor/chat`; WA `lead:ask` / `bf:ask`.
6. ~~**Assist in conversations (Prompt 102)**~~ **done** — suggestion cards; approve/edit/skip; agent-turn; verify `79`.
7. **Autopilot + take-over (Prompt 103):** ceiling-safe negotiate; buyer/admin take-over; hand-back.
8. ~~**Deal → pay → complete → review (Prompt 104)**~~ **done** — verify `81`; inspection DB path; completion/review UI.

### P2 — gate and polish

9. ~~**Loop gate v2 (Prompt 105)**~~ **done:** `.docs/LOOP_GATE_REPORT_V2.md`; verify `82` A–J **10/10 PASS**; GO (allowlist).
10. Clear mock-guard allowlist entries as each prompt lands; keep WhatsApp in `allowlist` until 105 passes.
11. Template event producers (Prompt 79 leftovers) as each channel sender lands.
12. ~~Hardcoded ratings / demo match vendors / push `DEMO_USER_ID`~~ (P100 cleared).

---

## Recommended next work

Prompt **105 passed** (A–J GO, WhatsApp allowlist). Remaining before Phase 10: staging allowlist smoke; Prompt **99** lead WA delivery if still open; clear mock-guard allowlist entries. Then Phase 10 (91–95).
