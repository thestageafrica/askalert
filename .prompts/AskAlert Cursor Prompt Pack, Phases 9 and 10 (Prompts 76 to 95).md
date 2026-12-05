# AskAlert: Cursor Prompt Pack, Phases 9 and 10 (Prompts 76 to 95)

This pack **continues from Prompt 75.** Phase 8 (Prompts 68 to 75) lives in your repository’s pack file, so it is not repeated here. Phase 9 (76 to 90) connects identity, WhatsApp, the catalog, requests, vendors, Claude, negotiation, payments, and feedback into one working marketplace loop. Phase 10 (91 to 95) adds the **AskAlert Plug** referral network. Design reasoning is in sections 54 to 56 of the Product Spec.

## Where things stand (from COMPLETION\_REPORT\_1.md)

- **Done or mostly done:** buyer sign-up, vendor onboarding persistence and documents (69 to 73), admin vendor review, admin request management (74), the live WhatsApp desk, WhatsApp capture on the live number, voice-note transcription, admin notifications, and the Prompt 64 database foundation (saved vendors, payments, reviews, claims, support tickets, buyer RPCs).
- **Not connected yet:** the buyer app still uses a mock store for quotes, checkout and chat; vendor leads, quotes, bookings and earnings are browser seeds; admin Catalog and Areas edit a private browser copy; the WhatsApp bot, Claude, vendor outreach, negotiation and buyer feedback are not one loop; the WhatsApp number on the account is a placeholder; there is no one-number-one-account gate; and there is no referral system.

## Gap register

| # | Area | Gap | Prompt |
| --- | --- | --- | --- |
| 1 | Identity | The BytID face check is unreliable and its errors are generic | **76** |
| 2 | WhatsApp number | Placeholder number, no activation, no one-number-one-account gate | **77** |
| 3 | First contact | No defined flow for an unknown number messaging AskAlert | **78** |
| 4 | Templates | Nine approved templates are not tested or fully mapped; more are needed | **79** |
| 5 | Catalog and areas | Admin edits a browser copy, not the database everyone reads | **80** |
| 6 | Requests | App, WhatsApp and admin do not share one request service | **81** |
| 7 | Matching and outreach | Requests do not reach real vendors | **82** |
| 8 | Vendor leads and quotes | Browser seeds, no `quotes` table | **83** (replaces the leads and quotes part of 65) |
| 9 | Chat channels | Buyer and vendor chat on WhatsApp and in the app are not one conversation | **84** |
| 10 | Claude | The agent is not wired into the conversations | **85** |
| 11 | Negotiation and deals | No engine from quotes to an agreed deal | **86** |
| 12 | Buyer feedback | The buyer is not kept informed across channels | **87** |
| 13 | Money | Flutterwave checkout, bookings, payouts, invoices and claims are not live in the apps | **88** |
| 14 | Reliability | No watchdogs for stuck requests or dead jobs | **89** |
| 15 | Quality | No end-to-end test of the whole loop | **90** |
| 16 | Growth | No referral network | **91 to 95** |
| 17 | Still open from earlier phases | Prompt 64 remainder (attachments, Playwright), Prompt 65 (vendor availability, earnings, reviews, document expiry), Prompt 66 (buyer and vendor notification centre), Prompt 67 (hardening), admin claims and payouts screens, admin support-ticket queue, public vendor pages (in 93), data export, scanner deployment, speech-to-text key mismatch, legal document review, Meta business verification | see Order |

## Order

1. **76** and **77** first. Real vendors and real numbers need identity and activation.
2. **80**, then **81, 82, 83, 84** (the loop’s foundations).
3. **85, 86, 87** (Claude, deals, feedback), then **88** (money).
4. **78** and **79** can run in parallel after 77.
5. **89** and **90** close the loop. Do not launch to the public before 90 passes.
6. Then **91 to 95** (referral). Prompt 78 already captures referral codes, so no early attribution is lost.
7. Keep WhatsApp in `allowlist` mode until Prompt 90 passes.

**Avoiding double work:** Prompt 83 replaces the leads, quotes and bookings parts of Prompt 65. Prompts 84 and 88 replace the chat and checkout parts of Prompt 64. Prompt 66 and the remaining parts of 65 and 64 still apply afterwards.

## Shared context block (paste at the top of every prompt in this pack)

```
Context for Phases 9 and 10 (read first):
- Read COMPLETION_REPORT.md, the Product Spec sections 36, 40, 47 to 56, and the Phase 5, 6, 7 and 8 prompts in the repository's pack file. Section 27.1 colours are placeholders; the live brand is Prompt 3 (navy, orange, Plus Jakarta Sans, tokens only).
- INSPECT THE REPOSITORY FIRST. Names in these prompts may differ from the real ones. List what you found, adapt to it, and tell me about any mismatch before changing things. Extend tables and functions that exist (profiles, vendor_profiles, vendor_documents, vendor_leads, requests, bookings, whatsapp_identities, whatsapp_outbox, conversation_state, webhook_events, service_catalog, geo_nodes, vendor_whatsapp_links, vendor_whatsapp_link_codes, admin_notifications, notifications, saved_vendors, payments, reviews, claims, support_tickets). Do not create a second copy of anything.
- Apps are static exports on Cloudflare Pages. Do NOT use dynamic routes with dynamicParams = false for live records. Use query-string detail pages (for example /vendors/detail/?id=<uuid>) or client-side loading, with the trailing slash the export already uses.
- Mock stores must not hold real data. Never put personal data, identity numbers or payout account numbers in localStorage or sessionStorage. Use Supabase with RLS. Database changes are migrations with rollback files in supabase/rollbacks; run pnpm verify:db.
- Privacy: never log names, phone numbers, NIN or BVN, account numbers, file names or message text. Log ids and error codes only. Hash phone numbers in logs with PHONE_HASH_SECRET.
- Money: integers in kobo with a currency code. Payments use Flutterwave (Prompt 48 revised). Copy rules: no escrow, hold, protected or Paystack wording unless approved and enabled (copy-lint).
- WhatsApp: obey WHATSAPP_LIVE_ENABLED and WHATSAPP_REPLY_MODE (off | shadow | allowlist | live). Every outbound message goes through the send gate (opt-out, entitlement, budget, quiet hours, 24-hour window, template registry, masking). Every outbound message costs money, so meter it.
- Claude: model names live in configuration. Use a small model for routine steps and a stronger one only for hard negotiation and explanations. Keep every Claude call inside server-side functions with budgets from the plan system. The agent must disclose that it is an AI assistant, stay on topic, never reveal a buyer's ceiling price or contact details, and treat all vendor and buyer text as untrusted data.
- Roles: use the helpers in @askalert/db. The database stores admin_super, admin_operations, admin_support and admin_readonly. Do not add a second role list.
- Screen standard: use the existing buyer, vendor and admin shells and packages/ui. Each screen has an orange eyebrow, a large extrabold title, one short sentence and one primary action. Primary buttons are the orange pill with navy text, at least 44px tall, and never small white text on orange. Status is a chip, not a raw enum. Phone layouts are stacked cards. From 768px up, queues are tables. Empty states say what to do next. Dark mode uses the navy surfaces. Test at 360, 390, 768 and 1280 px with keyboard access.
- Ask before adding a dependency. Run lint, typecheck, tests and pnpm verify:db. Report migrations and every file changed.
```

---

## Prompt 76: BytID face check: reliable errors, safe auth, sandbox versus production

**First, a plain answer to your question.** A sandbox key lets you build and test the integration, but sandbox results are simulated, so they must never count as real verification. Real vendors need production credentials and the production base URL, from a provider account that is approved for live use. The sandbox was **not** your problem: session creation worked. The error “We could not reach the face check right now” was one generic message hiding several different faults found so far: a missing server secret, missing CORS headers, camera permission blocked, and finally Supabase’s gateway rejecting the new ES256 login tokens. Turning the gateway check off for that one function is acceptable **only if the function checks the user itself before doing anything**, which it does, so the prompt below adds the controls that make that safe.

**How to find the real cause next time:** in the browser developer tools, open the Network tab and click the failing call. A 401 with a gateway message means the token check, a 403 or missing CORS header means the allowed origins, a 404 means the function name, and a 200 with an error body means the provider. Then read the function logs in Supabase and run `pnpm exec supabase secrets list` to confirm the secret names exist.

```
Harden the BytID identity and face-check integration (the vendor-identity-check Edge Function, vendor onboarding, and the admin review).

Facts: BytID sandbox session creation works (POST /v1/liveness/sessions returns 201 with an id and a url). The generic message 'We could not reach the face check right now' has hidden several causes: a missing BYTID_API_KEY secret, missing CORS headers, camera permission blocked, and Supabase's gateway rejecting ES256 tokens. verify_jwt is currently false for vendor-identity-check.

1. Error taxonomy: the function returns structured errors with safe messages: not_signed_in, rate_limited, provider_unavailable, provider_rejected, session_expired, config_missing, and unknown. The UI maps each to its own message and next action (retry, wait, use manual review, contact support), including a client-side camera_blocked case with instructions. Log error codes and ids only.
2. Auth without the gateway: verify_jwt may stay false ONLY because the function authenticates every request itself. Validate the bearer token server-side before any provider call and reject everything else with 401. Enforce a CORS allowlist (askalert.com, www.askalert.com, local development), per-user rate limits (for example 5 sessions an hour and 10 a day), a per-user lifetime cost cap, a request body size limit, and no secrets in responses. Document why verify_jwt is off and the compensating controls in DEPLOY.md. Tests: no token, expired token, a session id that belongs to another user, and the rate limits.
3. Environments: BYTID_ENV = sandbox | production with separate keys and base URLs in server secrets. The function refuses a production session with a sandbox key, and the reverse. Every check row records its environment. Admin review shows a clear 'SANDBOX result, not a real verification' banner, and a sandbox result can never satisfy the approval gate when the app runs in production. Keep the super-admin switch face_check_mode (manual | auto), defaulting to manual.
4. Result handling: never trust the browser. Create an identity_checks table (user, vendor profile, provider, environment, session id, status created | in_progress | passed | failed | expired | error, provider reference, any score fields the provider returns, created_at, completed_at). Receive the outcome through the provider's webhook (verify its signature exactly as the BytID docs describe) or, if there is no webhook, poll the provider's result endpoint from the function when the browser returns, idempotently. Store only the result, reference ids and timestamps. Do not keep face images beyond what the provider requires, and add a configurable retention rule.
5. Fallback: if the provider is down, or the check fails twice, create a manual-review task for admin with a clear checklist and let the vendor continue the other onboarding steps. Add a super-admin kill switch that routes everyone to manual review.
6. Consent and privacy: a plain-language consent screen before the check (what is captured, why, who processes it, how long it is kept), stored with a version. Add the provider to the privacy documents (placeholder text for the lawyer). Keep the check out of logs.
7. Admin: the vendor review shows the check status, environment, timestamps, and actions to retry or mark as manually verified with a required reason (audited).
8. Tests: the function with a mocked provider, error mapping, the environment guard, webhook signature and idempotency, rate limits, and a UI test for each error message.

Run pnpm verify:db and report the migrations and files changed.
```

**Checks:**

1. Switch the function to a deliberately wrong key and confirm the vendor sees a clear “config” or “provider” message, not the generic one.
2. Call the function with no token and with another user’s session id, and confirm both are refused.
3. In production mode with the sandbox key, confirm the function refuses to start a session.
4. Complete a sandbox check and confirm admin shows the sandbox banner and Approve stays blocked.
5. Turn on the kill switch and confirm new vendors are sent to manual review.

## Prompt 77: WhatsApp number activation and the one-number-one-account gate

**Decision recorded:** a WhatsApp number that is already verified by one AskAlert account **cannot be used to sign up, or be added to, another account.** (I read your note as “should not be allowed.” Tell me if you meant otherwise.) A typed number proves nothing, so a number is only **activated** when the person sends a one-time code from that WhatsApp number to the AskAlert number. This also proves possession without paying for a template message.

```
Build WhatsApp number activation and the one-number-one-account gate. Read Prompts 22 and 51 to 54 first, and inspect profiles, whatsapp_identities, whatsapp_outbox, vendor_whatsapp_links and vendor_whatsapp_link_codes.

Rules:
1. One verified WhatsApp number belongs to exactly one account (the buyer and vendor modes of one person share it). A number already verified by one account cannot be used to sign up or be added to another account.
2. A number is activated only after proof of possession: the user sends a one-time code from that WhatsApp number to the AskAlert number. A typed number alone proves nothing.
3. Unverified numbers never block anyone. If two accounts typed the same unverified number, the first to verify it wins and the other copy is cleared with a clear message.

Database (migration with rollback): verified_phones (phone_e164 unique, user_id, verified_at, method, last_confirmed_at, released_at, released_by, release_reason); phone_verification_codes (id, user_id, phone_e164, code_hash, expires_at, attempts, status pending | used | expired | cancelled, created_at); a partial unique index so only one active verified row exists per number; RPCs request_phone_verification(phone) (rate limited), phone_verification_status(), cancel_phone_verification(), and release_phone (admin only, audited). RLS: users see only their own rows; admins use audited functions. Normalise numbers to E.164 and accept Nigerian local formats.

Webhook side (inside the Prompt 51 pipeline): detect messages like 'VERIFY AA-XXXXXX' (tolerate lowercase and extra words). Match the code, check expiry and attempts, and compare the sender's number with the claimed number. If they match: write verified_phones, set profiles.phone_e164 and phone_verified_at, link whatsapp_identities.user_id, merge any WhatsApp-only buyer record (requests, threads, drafts) into the account without duplicates, record consent, and reply in the chat with a short confirmation and the next step. If the sender's number differs: say it does not match and offer 'Use this WhatsApp number instead' (only if that number is not verified elsewhere). If the number is verified by another account: refuse, explain neutrally, and point to sign-in or support. Idempotent by wamid. Rate-limit attempts per number.

Web and app:
- Sign-up and /auth/complete-profile: collect the number and run the gate check on the SERVER (never client-only). If the number is verified by another account, block with 'This WhatsApp number is already linked to an AskAlert account. Sign in instead, or contact support.' Reveal nothing else about the account. Rate-limit lookups to prevent enumeration.
- 'Verify on WhatsApp' step: a button that opens wa.me with the prefilled code message (and a QR code on desktop), a 5-minute countdown, status polling every 3 seconds through the RPC, success, expired, mismatch and conflict states, and a resend. Other setup may continue while unverified, but a verified number is required before booking or using WhatsApp features.
- Fix the placeholder: find every place that shows 'signed in as +23xxxxxxxxxx' or any placeholder number in apps/web and show the real masked number from the profile (for example +234 80•• ••• 7303) with a Verified or Not verified chip. With no number, show 'Add your WhatsApp number'. Never render a placeholder.
- Account and vendor settings: number status, 'Change number' (the new number is verified first, and the old one is released only after that), and a WhatsApp alerts toggle that reads and writes vendor_whatsapp_links and the opt-in records. If the account number is verified, vendor linking completes without a second code, subject to the vendor's alert opt-in.
- STOP sets opted_out but must not unverify the number.
- Recycled numbers and lost SIMs: an admin tool to release a number with a reason (audited), a 'Number recovery' support flow (the user proves identity through the existing identity check, admin releases, the user re-verifies), and a note about carrier number recycling in DEPLOY.md.
- Admin user page: the masked verified number, method, history, and a release action.

Tests: the gate (verified elsewhere, unverified duplicates, first-to-verify wins), code expiry and attempts, mismatch, idempotency, merging a WhatsApp-only buyer into an account, enumeration limits, and a test that fails if the placeholder string appears. Run pnpm verify:db.
```

**Checks:**

1. Sign up with a new email, type your number, tap Verify on WhatsApp, send the code, and see Verified within a few seconds.
2. Try signing up a second account with the same number and confirm it is blocked with the neutral message.
3. Message AskAlert on WhatsApp first as a new number, make a request, then sign up with that number and confirm the request appears in the account.
4. Check that no screen shows a placeholder number.
5. Release the number as admin and confirm it can be verified by another account.

## Prompt 78: First contact on WhatsApp: what a new number experiences

**The flow I recommend** for a number AskAlert has never seen:

1. **Welcome** (free-form, inside the window): AskAlert’s name, that it is an AI assistant, a one-line promise, a link to the Terms and Privacy, and three buttons: **Make a request**, **I am a vendor**, **Talk to a person**. The inbound message counts as the opt-in for service messages.
2. **Buyer path:** the capture engine runs. New numbers get a small allowance of **free WhatsApp requests** (default 1, configurable) so they feel the product before paying; after that they are linked to the app or the Starter plan.
3. **Save and track:** at confirmation, offer “Create your account to track quotes.” The link signs them up with the number already verified, because the link came through that WhatsApp chat.
4. **Vendor path:** a short intake (business name, category, area) creates a draft, then a link to finish documents and the face check on the web.
5. **Returning numbers** get a menu: New request, My requests, Talk to a person, Earn credits (after Prompt 92).

```
Build the first-contact flow for WhatsApp numbers that AskAlert has not seen before, and the returning-user menu, on top of Prompts 51 to 53 and 77.

1. Identity states on whatsapp_identities: prospect, buyer_capture, vendor_intake, linked, blocked. First inbound message creates the identity (opt-in recorded by the inbound message), and routes by state.
2. Welcome message (free-form inside the window): AskAlert, that it is an AI assistant, a one-line promise, links to the Terms and Privacy pages, and three reply buttons: Make a request, I am a vendor, Talk to a person. Text for all messages lives in configuration, not in code. Detect a referral code in the first messages ('PLUG ABC123', or a wa.me prefill) and store the attribution only (rewards come in Prompt 91 onwards). Detect 'VERIFY AA-...' and hand it to the Prompt 77 handler.
3. Buyer path: run the capture engine (Prompt 53). Respect entitlements: new numbers get new_user_whatsapp_free_requests (default 1, configurable) and referral credits when they exist; after that, send the single link-out reply with the sign-in link and the Starter offer. Never leave the buyer without a next step.
4. Claim link: at request confirmation, offer 'Create your account to track quotes'. Generate a single-use signed claim token (24 hours, bound to the whatsapp identity) for /auth/claim/. The page asks for an email or Google sign-in, creates or signs in the account, marks the number verified (the link was delivered through that chat), links the identity, and merges the WhatsApp-only buyer record and requests. Handle expiry, reuse, and a number already verified by another account (Prompt 77 gate).
5. Vendor path: reply buttons for the category (from the live catalog, Prompt 80), the area (state, then location), and business name, creating a vendor_intake_drafts row linked to the identity, then a link to the web onboarding with the number prefilled and verified. Documents and the face check always happen on the web. Never promise approval.
6. Returning linked users: a short menu (New request, My requests, Talk to a person, and Earn credits when Prompt 92 exists). 'status' or 'my requests' returns their open requests with plain-language status and a link, using rules first (no model call).
7. Human handoff, away message (Prompt 57), STOP and START, rate limits, and abuse blocking carry through.
8. Metering: every outbound message records a usage event. Add configuration for the allowance and the message texts, and an admin settings section for both.
9. Tests with fixture conversations: a new buyer with a referral code, a new vendor, a returning user, a claim link (valid, expired, reused, number already used), the free-request allowance running out, 'status', HUMAN, STOP and START, and an unrelated question.

Run lint, typecheck, tests and pnpm verify:db. Report the files changed.
```

**Checks (with `allowlist` mode and a number that has never messaged AskAlert):**

1. Message “Hi” and receive the welcome with three buttons. Tap Make a request, complete it, and receive the claim link.
2. Open the link, sign up, and see the request and a verified number in the app.
3. Message again after the free request is used and receive the link-out reply.
4. Tap I am a vendor and confirm a draft is created and the web onboarding opens with the number prefilled.
5. Send “status” from a linked number and receive your open requests.

## Prompt 79: Template go-live and the second template pack

**Next steps now that the nine templates are approved:**

1. In the admin Templates page press **Sync now** and confirm each shows Approved.
2. **Test-send each template** to your own allowlisted number, once inside the 24-hour window and once outside it (staging override), and check how it looks.
3. **Map each template to the event that sends it** and confirm those events exist in the code. Where an event does not exist yet, leave a flagged hook.
4. Watch the **quality rating and messaging limit tier** in WhatsApp Manager. Business verification raises business-initiated limits.
5. Move from `shadow` to `allowlist` to `live` only when the desk and health panel are clean.

**Templates to add (second pack):** keep operational messages in the **utility** category, and keep anything promotional in a separate **marketing** category that is sent only to people who opted in to marketing. The first template pack is registered in Prompt 54; the registry is the single place to add more.

| Template (proposed name) | Audience | Purpose |
| --- | --- | --- |
| `askalert_account_verified` | Buyer | Number activated, with a next step |
| `askalert_inspection_scheduled` | Buyer | Visit date, time, vendor first name, and the check-in code reminder |
| `askalert_inspection_quote_ready` | Buyer | The on-site quote is ready to approve |
| `askalert_request_expired` | Buyer | No replies yet, with options to widen or edit |
| `askalert_balance_due` | Buyer | A balance or milestone payment is due |
| `askalert_review_request` | Buyer | One-tap rating after a job |
| `askalert_vendor_approved` | Vendor | Approval and what to do next |
| `askalert_vendor_needs_info` | Vendor | One item is needed to finish review |
| `askalert_quote_accepted` | Vendor | A quote was accepted, with the booking reference |
| `askalert_payment_received_vendor` | Vendor | A payment arrived for a booking |
| `askalert_payout_sent` | Vendor | A payout was sent |
| `askalert_vendor_lead_digest` | Vendor | A batch of new leads in one message |
| `askalert_vendor_document_expiring` | Vendor | A document is about to expire |
| `askalert_plug_reward_earned` | Both | A referral reward was earned (submit as utility; if Meta reclassifies it, resubmit as marketing and send only to opted-in users) |

```
Take the WhatsApp templates live and add the second template pack, extending Prompt 54.

1. Go-live tooling: in the admin Templates page add a test-send that works inside and outside the 24-hour window (a staging override of last_inbound_at), shows the rendered text with variables, the send result and the delivery status, and records the cost. Add a Template health panel: approved and rejected counts, the latest quality rating and messaging limit tier (read from the Graph API through the existing health function), sends and failures per template over 7 days, and templates that were never used.
2. Event mapping audit: produce TEMPLATE_EVENT_MAP.md listing each approved template, the notification event that should send it, and whether that event exists in the code today. Wire the events that exist (request received, quotes ready, vendor lead, lead reminder, booking confirmed, payment update, job reminder, claim update, sign-in link). Leave flagged hooks for the rest.
3. Second pack: add the templates in the table to the registry and seed file with suggested wording (specific, transactional, no promotion), variables with sample values, buttons, audience, owning event and plan requirement, and extend WHATSAPP_TEMPLATES.md with the exact steps to create and submit each in WhatsApp Manager and tips to avoid rejection.
4. Category rules: a validator keeps utility templates free of promotional wording. Add a marketing category in the registry with a separate marketing opt-in (consent record, preference toggle in settings, 'Reply STOP' wording), send limits per user, and a hard block on sending marketing templates to anyone without that opt-in.
5. Fallbacks and safety: if a template is missing, not approved, or disabled, skip, record the reason, fall back to push or email through the router, and alert admin. Keep auto-disable after repeated template errors.
6. Rollout: a Rollout page in admin (read-only) that shows the current mode, the allowlist size, health, and the checklist from RUNBOOK_WHATSAPP.md with tick boxes.
7. Tests: registry validation, marketing opt-in enforcement, event mapping, test-send inside and outside the window, fallbacks, and the health panel's parsing of Graph responses.

Run lint, typecheck, tests and pnpm verify:db. Report the templates to create in WhatsApp Manager.
```

**Checks:**

1. Every approved template shows Approved after Sync, and a test-send arrives on your phone in both window states.
2. TEMPLATE\_EVENT\_MAP.md lists what is wired and what is not.
3. A marketing template to a number with no marketing opt-in is blocked.
4. Disabling one template falls back to push or email and alerts admin.

---

## Prompt 80: Catalog and geography: one source of truth

```
Make the catalog and geography one source of truth in Supabase, used by every surface.

Problem: admin Catalog (/catalog) and Areas (/areas) persist to localStorage (catalog-admin.ts, geo-admin.ts), /categories and /catalog overlap, while the public site and /app read service_catalog and geo_nodes in Supabase.

1. Inspect service_catalog, geo_nodes and the catalog tables from Prompts 41, 42 and 62. Decide the canonical tables, list the gaps, and migrate (reversibly) so the database supports: categories, types, services, attributes at category, type and service scope, aliases (including Pidgin and Yoruba), pricing models and bands, inspection fields (Prompt 63), regulated flags and presence-check switches, vendor requirements, status (draft, pilot, live, paused), versions with snapshots, and geography with statewide nodes and per-category activation.
2. Admin Catalog and Areas write to Supabase through audited RPCs with role checks (super admin and operations publish; others read). Remove the localStorage stores. Merge /categories into /catalog as one tree editor, with redirects. Provide a one-time import button for the current localStorage drafts so nothing is lost.
3. Versioning: publishing creates a snapshot; requests, quotes and bookings pin catalog_version; rollback works; archive instead of delete.
4. Readers: the web landing, /app, vendor onboarding and My Services, matching, WhatsApp capture lists and aliases, and admin forms all read through one package (packages/catalog) that fetches the published snapshot with caching (version check), an offline fallback to the last good snapshot, and a build-time seed for local development only. WhatsApp lists are generated from the live snapshot at runtime (only Live categories and areas, paginated with a 'More' row).
5. Sync checks: an admin 'Catalog health' page comparing the version each surface currently sees (web, app, vendor, WhatsApp, matching), listing mismatches and catalog gaps, and showing categories that are Live with fewer vendors than the readiness gate.
6. Category status rules: draft is hidden everywhere; pilot shows 'Request it, we will confirm' with concierge routing; live is the full flow; paused shows 'Back soon'.
7. Tests: publish and rollback, every reader sees a new version, pinned requests keep working, alias matching, WhatsApp list generation, status rules, permissions, and a test that fails if any app still imports the localStorage stores.
```

**Checks:** change a service name in admin and see it on the landing page, in `/app`, in vendor onboarding, and in the WhatsApp list within a minute; roll the change back and see all five revert; a draft category appears nowhere.

## Prompt 81: One request service for every channel

```
Build one request service used by the app, WhatsApp, the web chat and admin, replacing the duplicated creation paths.

1. Inspect buyer_create_request, the WhatsApp capture submit, and the admin tools. Create one server-side function create_request (RPC or Edge Function) with a typed payload: buyer (user or WhatsApp identity), channel, category, type, services and items, quantities, date and time, location node, optional venue text, budget, mode, attachments, notes, catalog_version, referral attribution, and an idempotency key. Validate it with the catalog schema, plan entitlements and abuse limits.
2. Normalise: request_items per service; an immutable request_events log (created, edited, matched, lead_sent, quote_received, widened, narrowed, nudge, accepted, booked, cancelled, expired, closed, admin_action) with actor, channel and ids only.
3. One lifecycle enum shared by the apps and admin: DRAFT, SUBMITTED, MATCHING, OUTREACH, COLLECTING, SHORTLISTED, NEGOTIATING, AWAITING_BUYER, BOOKED, IN_PROGRESS, COMPLETED, CLOSED, EXPIRED, CANCELLED, NEEDS_ADMIN. Inspection-required services branch as in Prompt 63. The database enforces allowed transitions. Timers (pgmq and pg_cron) handle expiry, nudges and escalation to NEEDS_ADMIN.
4. Ownership and claiming: a request made from a WhatsApp-only identity belongs to the identity and moves to the account when it is claimed (Prompts 77 and 78). Dedupe near-identical submissions within a window.
5. Edit and cancel rules before and after quotes arrive, with notifications to affected vendors and a note in the thread.
6. Attachments: photos and a voice note (limits from Prompt 58), stored privately and linked to items.
7. Replace the buyer mock store in /app for requests (list, detail, create, edit, cancel, expire) with this service. The WhatsApp capture submit calls the same function. The admin requests desk (Prompt 74) reads the same events.
8. Remove the sessionStorage mock requests and the Prompt 68 hotfix paths once the live path works.
9. Tests: payload validation, idempotency, transitions, timers, claim and merge, dedupe, entitlement limits, and parity between app-created and WhatsApp-created requests (same rows, same events).
```

**Checks:** a request made in the app and one made on WhatsApp produce identical rows and events; refresh keeps everything; the admin desk shows both with the same status names.

## Prompt 82: Matching and outreach engine

```
Build the matching and outreach engine that turns a submitted request into leads that reach real vendors.

1. Matching (pure and tested; extend Prompts 28 and 41 to 44): eligibility from the catalog (service, type, regulated documents approved), coverage (coversLocation), availability and lead times, vendor status approved with the verification tier the category requires, plan caps, vendor responsiveness and reputation, distance and price fit from rate cards, and inspection fee bounds. Output ranked candidates with reasons, stored in request_matches.
2. Outreach plan per request: how many vendors (category and plan configuration), waves (a first wave of N, a second wave after X minutes if few reply), and widening rules (neighbouring areas, adjacent services) with a buyer-visible explanation. Exclude recently declined or unresponsive vendors, and respect per-vendor daily lead caps and lead allowances (Prompts 18 and 19).
3. Lead creation: vendor_leads rows (sent, viewed, quoted, declined, expired, withdrawn) carrying the request summary, photos, voice-note transcript, budget range and deadline, and never contact details.
4. Delivery through the notification router: in-app notification and push; a WhatsApp interactive card if the 24-hour window is open, otherwise the approved template; digest batching; quiet hours; entitlement and cost budgets. Record delivery attempts and failures per lead.
5. Timers: a reminder before expiry, expiry, the second wave, widen, narrow, and escalation to NEEDS_ADMIN when nobody matches or nobody replies within the SLA. Log unmet_demand (category, type, service, location). The admin actions in Prompt 74 (nudge, widen, add a vendor, take over) call these same functions.
6. Instant quotes: when a vendor's rate card fits (computeQuote) and the vendor has opted in, create the quote automatically with an 'instant' label and an expiry, and notify the vendor.
7. Fairness and safety: rotate leads fairly among equal vendors, cap concentration, never send to a suspended or unverified vendor, and never include buyer contact details.
8. Observability: a per-request outreach timeline in admin (who was contacted, when, by which channel, and the response) and metrics (match rate, time to first quote, reply rate by vendor).
9. Tests: matching rules, waves and widening, caps and allowances, router channel choice, instant quotes, timers, unmet demand, and an integration test from request creation to vendor_leads and a notification.
```

**Checks:** create a Lekki Phase 1 plumbing request; an approved plumber covering that area receives a lead in the app and on WhatsApp (allowlisted); an area with no vendors escalates to NEEDS\_ADMIN and logs unmet demand.

## Prompt 83: Real vendor leads and quotes (replaces the leads, quotes and bookings parts of Prompt 65)

```
Replace the vendor browser seeds with the real lead and quote engine.

1. Migrations: quotes (id, request_id, request_item_id, lead_id, vendor_id, kind instant | rate_card | custom | inspection_offer, amount_minor, breakdown jsonb for parts, labour and other, valid_until, status draft | sent | viewed | countered | accepted | declined | expired | withdrawn, revision, created_by_channel) and quote_revisions. RLS: vendors see their own; buyers see quotes on their own requests; admins use functions.
2. Vendor app: /vendor/leads reads vendor_leads (filters, search, expiry timers, unread, periodic refresh). The lead detail shows the request, photos, transcript, area and budget. Actions: quote with the rate card (showing the computed price), custom quote, itemised quote, inspection offer (fee within bounds and available slots), decline with a reason, and ask a question. Quote validity, editing before acceptance with a revision history, and withdraw.
3. The same actions on WhatsApp (Prompt 59): Quote, Use my rate card (with a confirmation), Decline, Ask. Text quotes are parsed and confirmed before sending. Both channels call the same quote functions.
4. Buyer side: quotes appear in the /app request detail from the quotes table (compare view, breakdown, badges, rating, response time, distance), replacing the mock quotes.
5. Bookings: accepting a quote creates a booking row (and the inspection booking for inspections, per Prompt 63), notifies the vendor, and holds the vendor's slot. The vendor bookings screen reads bookings. Quotes from other vendors are closed with a courteous notice.
6. Vendor dashboard: today's tasks, response metrics, and lead and quote counters from real data. Remove mock-leads.ts and the vendor local store for these areas.
7. Metrics for ranking and throttling: response rate, time to first response, acceptance rate and inspection-to-job rate, updated after each event.
8. Tests: RLS for quotes and leads, the quote lifecycle, revision rules, the double-acceptance race (only one wins), channel parity, expiry, rate-card maths, and a vendor journey from lead to accepted booking.
```

**Checks:** the vendor sees a real lead, sends a rate-card quote from the app and a custom quote from WhatsApp; the buyer sees both in `/app`; accepting one creates a booking and closes the other.

## Prompt 84: The conversation hub: every channel is one conversation

```
Build the unified conversation hub so every channel shares one conversation and one timeline.

Problem: buyer WhatsApp, buyer in-app chat, vendor WhatsApp, vendor in-app chat, the agent and admin take-over are not connected.

1. Model: conversations (id, request_id, booking_id, kind buyer_concierge | buyer_vendor | vendor_support | system), participants (a user or WhatsApp identity, with role buyer, vendor, agent or admin and channel preferences), the single messages table from Prompt 55 (sender_role, author, direction, channel, channel_message_id, status, seq, masked body, flags), and channel_bindings. There is one buyer_vendor conversation per request and vendor pair, and one buyer_concierge conversation per request.
2. Routing: normalise inbound messages from any channel and attach them to the right conversation using identity, the last active request, WhatsApp reply-to context ids, lead references, and, when ambiguous, a question with buttons ('Which request is this about?'). Outbound picks the best channel per participant by preference, presence (recently active in the app), the 24-hour window, entitlement and budget, and quiet hours, falling back in a fixed ladder. Never duplicate a message across channels unless it is critical.
3. Relay mode: buyer and vendor see each other as aliases. Messages pass through maskContactDetails in both directions with warnings, relay budgets apply per plan, and each message shows which channel carried it.
4. The agent as a participant: its messages are labelled 'AskAlert assistant'. Drafts for Assist mode are stored as suggestions, not messages, until approved.
5. In-app chat on /app and /vendor reads and writes this model (replace the mock chat): unread counts, attachments within limits, and read ticks. The admin desk shows the same conversations with filters by request, vendor and channel, and can take over any conversation (the bot and the agent stop).
6. Handoffs: take over, hand back, escalate, assignment, audit, and a clear 'A team member joined' line for the buyer.
7. Per-message and per-channel delivery state. Failures trigger fallback (template, push or email).
8. Backfill existing WhatsApp threads and desk data into the model without losing history (idempotent).
9. Tests: routing by reply context, ambiguity prompts, the channel ladder, relay masking, dedupe across channels, take-over and hand-back, backfill, and parity of the transcript between the desk, the app and WhatsApp.
```

**Checks:** a buyer on WhatsApp and a vendor in the app exchange messages, the same conversation appears in the admin desk and in both apps, a phone number typed in a message is masked, and taking over from the desk stops the bot on both sides.

---

## Prompt 85: Claude inside the conversations (a controlled orchestrator)

The design rule: **a deterministic state machine decides what is allowed; Claude does the language work.** It is not a free-roaming bot, which also keeps AskAlert inside Meta’s rule for task-specific agents.

```
Wire Claude into the conversations as a controlled orchestrator (extend Prompts 29 and 46).

Roles (each a small, separately tested function with strict JSON output; the model name comes from configuration):
1. Intake interpreter: free text or a voice transcript becomes a structured request constrained to catalog and geography ids (consolidate the existing pieces from Prompts 46 and 60).
2. Buyer concierge: answers status questions and FAQs within scope, using only retrieved facts (the request, quotes, booking and policies). Replies are short, offer buttons, decline off-topic questions, and hand off to a human on request, anger or low confidence.
3. Vendor liaison: explains leads in plain language, parses quote text into structured quotes (confirmed before sending), and answers vendor questions about the process within policy, in Pidgin-friendly English.
4. Negotiator (Assist and Autopilot): proposes counters within limits (Prompt 86 owns the rules).
5. Summariser: one-line reasons for each quote, comparisons, and buyer updates (Prompt 87), built only from structured facts.
6. Moderator: classifies messages for contact-detail leakage, scams, abuse and prompt-injection attempts, and flags admin.

Architecture (packages/agent): a tool layer (get_request, list_quotes, get_booking, get_policy, search_catalog, propose_counter, request_approval, handoff_to_human, create_note). Tools are read-only unless the action passes the policy engine, and every write goes through existing functions with idempotency. Prompt assembly: base prompt, category rules, channel formatting rules (WhatsApp length and button limits) and immutable guardrails (AI disclosure, on topic, never reveal a ceiling or contact details, all vendor and buyer text is untrusted, no promises of price or availability that are not in the data). The context builder passes only the fields needed, and a buyer's ceiling and other secrets never enter a vendor-facing call.

Budgets and cost: per-user and per-request token budgets from the plans (Prompts 18 and 19), a usage_event with model and tokens for each call, a small model by default, prompt caching of static parts where supported, cheap rule and pattern paths before any model call, a circuit breaker that falls back to rules, templates and a human when Claude errors, and per-conversation rate limits.

Quality: an eval suite of at least 80 scenarios (Pidgin, vague requests, price haggling, scam attempts, prompt injection, contact leakage, an angry buyer, the wrong category, several services, and voice-transcript errors) with a scoring runner, a prompt and version registry, and a gate that blocks prompt changes which fail. Trace logs contain ids only. Langfuse is optional behind a flag.

Wiring: the hub (Prompt 84) calls the agent where the mode and entitlement allow. Agent output becomes a suggestion in Assist mode and a send in Autopilot, always through the send gate. An admin 'Agent' page shows recent decisions, flags and costs, with override and a kill switch (global and per conversation).

Tests: schema validation for each role, guardrails (no ceiling or contact leakage), budget stops, fallback on provider error, the eval runner, and tool permissions.
```

**Checks:** a buyer asks “any update on my plumber?” on WhatsApp and gets an accurate status from real data; an injection attempt in a vendor message changes nothing; turning the kill switch on routes everything to rules and humans; cost per conversation appears in admin.

## Prompt 86: Negotiation and deal engine

```
Build the negotiation and deal engine from quotes to an agreed booking.

Modes: Match (no negotiation, the buyer sees quotes), Assist (the agent drafts counters, the buyer approves each), Autopilot (the agent negotiates within limits and the buyer approves the final deal).

1. Buyer settings per request: a ceiling (walk-away), a target, priorities (price, speed, rating, distance), a maximum number of rounds, allowed concessions (for example date flexibility), and whether vendors may learn the target (default no). Stored server-side and never sent to vendor-facing prompts.
2. A negotiation state machine per request and vendor: OPENING, COUNTERED, VENDOR_REVISED, STALLED, AGREED, WITHDRAWN, EXPIRED. Rules in code: a counter never exceeds the ceiling; concessions come in steps; stop conditions (three rounds without movement, the vendor refuses, the deal lands within the target); no vendor learns another vendor's price (only 'a lower quote exists' when true and when the buyer allows it); a cap on concurrent negotiations; time limits per round.
3. A policy engine (pure and tested) that validates every proposed counter before sending: the ceiling, a sensible floor, category rules (inspection fees are not negotiable, regulated services), AI disclosure and tone.
4. Agent integration (Prompt 85): the Negotiator drafts, the policy engine approves, and the message goes through the hub as 'AskAlert assistant' to the vendor's channel. Vendor replies are parsed into structured offers and confirmed.
5. Ranking and shortlist: after the quote and negotiation window, rank offers with the category weights and the buyer's priorities and build 2 to 3 options with one-line reasons and a price breakdown (including an inspection credit where relevant), then send them to the buyer (Prompt 87).
6. Agreement: when the buyer approves an option, lock price, scope, date and terms into a versioned deal record. Creating the booking and the payment request is atomic and idempotent. Other negotiations close with courteous messages, the vendor's slot is held, and later changes follow the Prompt 63 change-request rules.
7. Edge cases: a vendor ghosts, a counter after expiry, two buyers racing for one slot, the buyer changes the ceiling mid-way (new rounds), a price above the ceiling accepted by mistake (blocked), and a dispute over what was agreed (the deal record is the evidence).
8. Admin: a negotiation timeline per request, stop and override, and metrics (savings against the first quote, rounds, time to agreement, win rate by vendor).
9. Tests: the policy engine, the state machine, ceiling secrecy, concurrency, deal atomicity, expiry, fixture negotiations (polite, stubborn, scam, Pidgin), and an end-to-end run from quotes to a booking.
```

**Checks:** in Autopilot, a buyer with a ₦60,000 ceiling gets an offer at or below it and never sees the agent exceed it; the vendor cannot learn the ceiling from the conversation; two simultaneous acceptances create one booking.

## Prompt 87: The buyer feedback loop

```
Build the buyer feedback loop: keep the buyer informed and move them to a decision on any channel.

1. Milestone updates from request_events: request received, vendors contacted (a count, not names), first quote in, quotes ready, nothing yet after a set time (with options to widen, wait or edit), negotiation updates, shortlist ready, deal agreed, booking confirmed, inspection scheduled, check-in code, quote ready to approve, job started, job completed, payment due, review request, and claim updates. Each has a channel plan (WhatsApp free-form when the window is open, otherwise the approved template; push; email; in-app) chosen by the router and the user's preferences, with at most one nudge per interval and quiet hours.
2. WhatsApp presentation: quote cards as interactive messages (the top 3 with price, vendor first name, rating and slot; buttons Choose 1, Choose 2, Choose 3, See all) and a link to the compare page. Button replies call the same accept function. 'Ask a question' routes to the vendor through the hub.
3. In-app: a request timeline from request_events in plain language, a 'What is happening now' summary, expectation text ('Usually 1 to 2 hours') and one clear next action.
4. Decision support: for each option, a one-line reason, the total including fees, what is credited, the warranty and the vendor badges. Agent-written text must come from structured facts only, and every number is checked against the data (no invented prices).
5. Timeouts: if the buyer does not respond to a shortlist, remind once, then again, then park the request with an easy 'Reopen'. If few vendors replied, offer to widen the search.
6. After the job: job-done confirmation, a one-tap review (rating, optional text, tags), tip if enabled, 'Save vendor', re-book, and the warranty 'Fault returned' path.
7. Preferences and consent: per-event channels, quiet hours, WhatsApp opt-in status, and 'Mute this request'.
8. Admin: a delivery log per request (what was sent, where, and its status) and an 'Update the buyer' button for manual messages.
9. Tests: event-to-message mapping, channel choice by window and entitlement, nudge limits, quote card payloads and replies, timeouts, and a Playwright journey on WhatsApp (fake Graph) and in-app that shows the same updates.
```

**Checks:** the buyer gets the same milestones on WhatsApp and in the app; tapping Choose 2 on WhatsApp creates the same booking as tapping it in the app; a silent buyer receives exactly two reminders and then a parked request.

## Prompt 88: The money lifecycle live in the apps (Flutterwave, sandbox first)

```
Wire the payment layer into the buyer and vendor apps and finish the booking money lifecycle. Inspect the Prompt 48 payment layer in packages/payments, the payments, reviews, claims and invoices tables, and the Prompt 63 inspection maths first.

1. Buyer checkout in /app/request: create a payment through the payment router (DIRECT_SPLIT; held or delayed modes stay off unless approved), open Flutterwave hosted checkout, and handle return, failure, pending and retry. A booking moves forward only after server-side verification and the webhook, never from the browser.
2. Payment kinds: the inspection fee, the job payment (with the credit applied), staged payments when configured, plan and credit purchases (replace the mock plan purchase), and refunds and goodwill credits.
3. Vendor subaccounts are created when a vendor is approved and payout details are verified. Payouts follow Flutterwave's settlement cycle, with a payout ledger and statements.
4. Tables and RPCs: payments, payment_events (idempotent by provider event id), ledger_entries, payouts, invoices (numbered, one per payment and one per booking) and refunds. Receipt and invoice pages (print styles, PDF through the browser) for buyer and vendor, with commission and fee lines on the vendor copy.
5. Job completion: the buyer's 'Job done' and the vendor's 'Mark completed', auto-completion rules, the start of the warranty window, and review prompts.
6. Claims: open from a booking (reasons, evidence upload), an admin claims desk with outcomes (a vendor-approved refund, a goodwill credit within budget, reputation actions) and notifications at each step. No outcome freezes or releases customer funds unless an approved escrow provider is enabled.
7. Admin: Payments (a real list with filters, failures and reconciliation), Payouts (ledger, pending, failed), Claims, and Provider settings (live configuration from Supabase). Remove the localStorage payments console.
8. Copy-lint pass across the apps: remove 'Paystack', 'held amounts' and 'mock payment' strings.
9. Tests: verify-before-paid, webhook idempotency, split maths including the inspection credit, refund paths, ledger balance, RLS, and a sandbox journey from request to paid booking to a payout record.
```

**Checks:** a sandbox payment moves a booking from awaiting payment to confirmed only after verification; refreshing never double-charges; the vendor’s earnings match the split; no screen says Paystack or mock payment.

## Prompt 89: Watchdogs and loop observability

```
Add watchdogs and observability so the loop never silently stalls.

1. Stuck-state detectors (scheduled jobs): requests in MATCHING, OUTREACH, COLLECTING or AWAITING_BUYER beyond their SLA; leads never delivered; quotes not shown; bookings without payment; payments without verification; completed jobs with no review prompt; inspection no-shows; conversations awaiting a human; dead-letter jobs; outbox rows stuck in sending; WhatsApp token or quality problems; speech-to-text failures. Each creates a de-duplicated admin notification with a deep link and, where safe, an automatic remedy (retry, re-route the channel, widen the search).
2. A funnel dashboard in admin: visits, signups, verified numbers, requests by channel, match rate, time to first quote, quote rate, acceptance, booking, payment, completion and review, by category and area; cost per request (AI, WhatsApp, speech-to-text) and per booking; and an unmet-demand heat map.
3. A health page: queue depth and job lag, Edge Function error rates, webhook receipt age, Worker status, provider health (BytID, Flutterwave, speech-to-text, the Graph API) and links to the runbooks.
4. Alerts: critical alerts by email (and WhatsApp to staff where allowed) with escalation, and a weekly summary.
5. Audit: every automated action is logged with actor 'system' and a reason.
6. Tests: each detector with fixtures, de-duplication, remedy safety, and the dashboard queries against seeded data.
```

**Checks:** stop the job processor for 10 minutes and confirm the stuck-request alerts appear and clear after it restarts.

## Prompt 90: The end-to-end gate for the whole loop

```
Build and run the end-to-end gate for the whole marketplace loop. Use a fake Graph API, recorded Claude responses, fake BytID, and the Flutterwave sandbox or a fake. Use Playwright for browser journeys (ask before adding it) and the database harness for the rest.

Scenarios:
A. WhatsApp buyer (a new number with a referral code): welcome, capture wedding catering in Lekki Phase 1 for 120 guests, claim the account, request created, vendors matched, two vendors quote (one instant, one custom over WhatsApp), the buyer receives a quote card, negotiates in Autopilot, accepts, pays (sandbox), the vendor sees the booking, job done, review.
B. In-app buyer, plumbing request (inspection required): vendor inspection offer, the buyer pays the inspection fee, check-in code, on-site itemised quote, approval with the credit, balance payment, warranty claim path.
C. No vendors match: NEEDS_ADMIN, admin adds a vendor, the flow resumes.
D. Vendor onboarding: face check (sandbox banner and manual fallback), admin approval, number verified, first lead.
E. Number gate: a second account with a verified number is blocked; release and re-verify.
F. Failures: Claude down (fallback), a template not approved (fallback), payment fails, a vendor ghosts, the buyer is silent, duplicate webhooks, and a double-acceptance race.
G. Privacy: no personal data or message text in logs, contact details masked on every channel, and the buyer's ceiling never visible to a vendor-facing prompt.

Produce LOOP_GATE_REPORT.md with pass or fail for each step, the evidence, known gaps, and a go or no-go recommendation. Fix P0 failures. Keep WhatsApp in allowlist mode.
```

**Checks:** LOOP\_GATE\_REPORT.md shows every scenario passing, or lists each failure with an owner. Do not open WhatsApp to the public before this passes.

---

# Phase 10: AskAlert Plug (the referral network), Prompts 91 to 95

Run after Prompt 90 passes. The full design is in section 56 of the Product Spec. The short version follows.

## The design in one page

**Name: AskAlert Plug.** In Nigerian speech, a “plug” is the person who knows someone reliable. Sharing the link becomes a status, not a favour.

AskAlert’s real competitor is **“my guy”**: the trusted plumber everyone already knows, and the estate WhatsApp group. The referral network turns that habit into supply and demand instead of fighting it.

| Loop | What happens | Reward |
| --- | --- | --- |
| **Share the Plug** (buyer to buyer) | A buyer shares a WhatsApp-first link or code | The new person gets a free WhatsApp request after verifying their number. The referrer gets a credit after the new person’s first paid job clears its warranty window. |
| **Bring Your Plug** (buyer to vendor) | A buyer nominates their trusted artisan, who joins through the buyer’s link | A reward after the vendor is approved and completes two paid jobs. The buyer also gets “My Plug”: a direct request to that vendor. |
| **Book me on AskAlert** (vendor to customers) | A vendor shares a personal link or QR with their existing customers | A lower **own-customer commission** for customers the vendor brings. This directly reduces bypass. |
| **Plug Circles** (estates, offices, churches, associations) | A leader gets a circle code and page | Circle perks and an “Approved in our circle” vendor badge, with aggregate stats only |
| **After the job** | A one-tap “Share the plug” card after a review | Counts toward the first loop |

**Rewards are credit-first and delayed until AskAlert has earned revenue.** Credits are non-cash and non-transferable (WhatsApp request credits, booking-fee waivers, Starter discounts). Cash is paid only for **supply** (vendors), directly per event to a verified bank account, and only after a lawyer approves the structure. There is **no stored cash wallet** (that could be regulated as stored value), **no passive commission** in the first version, and **one level only** (no multi-level rewards).

**Fraud controls:** a verified WhatsApp number for both people; the invitee must be a number AskAlert has never seen; rewards vest after the warranty window and are clawed back on a refund, claim or chargeback; caps and a program budget with a kill switch; and a review queue for suspicious patterns.

## Prompt 91: Referral foundation: codes, attribution, credits

```
Build the referral foundation for AskAlert Plug (section 56 of the Product Spec).

1. Tables (migration with rollback): referral_programs (configuration: reward amounts, caps, vesting days, attribution window, budget and per-loop switches); referral_codes (code unique, owner user or vendor, type buyer | vendor | circle, status); referral_attributions (code, referee identity or user, first_touch_at, source link | whatsapp | code_entry | circle, status pending | qualified | rejected | expired, reason); referral_events (immutable); reward_rules; rewards (beneficiary, type credit | cash | badge | commission_rate, amount_minor, trigger_event, status pending | vesting | earned | paid | void | clawed_back, vests_at, source_attribution_id); credit_ledger (credits as a ledger with earn, spend, expire and void entries, NOT a cash wallet); referral_blocklist.
2. Code generation: human-friendly and unique (for example TUNDE-4F2K), one active code per owner, regeneration with a cooldown.
3. Attribution capture: a static-export-friendly client route /r/CODE that reads the code, stores it in first-party storage with a consent notice, and redirects to sign-up or WhatsApp; an optional 'Referral code' field at sign-up; WhatsApp detection of 'PLUG CODE' (Prompt 78) and wa.me prefilled text. First touch wins within the attribution window. Block self-attribution. Store only the code, the timestamp and the source.
4. Credits and entitlements (Prompts 18 and 19): credit types (WhatsApp request credit, booking-fee waiver, Starter discount), non-cash, non-transferable, with expiry. checkEntitlement spends credits before it blocks, and the 'Your plan' screen shows credits clearly. Admin can grant or void credits with a reason.
5. Admin settings page: switches per loop, reward amounts, caps, vesting days, attribution window, and a budget cap with a kill switch, all audited.
6. Add the referral terms (a placeholder for the lawyer) and a privacy note.
7. Tests: code generation, attribution rules, first touch, self-referral blocks, credit ledger spending, expiry and voiding, entitlement integration, and RLS.
```

**Checks:** open a code link in a fresh browser, sign up, and see the attribution as pending; a self-referral is rejected; a credit is spent before the paywall is shown.

## Prompt 92: Share the Plug (buyer side and WhatsApp)

```
Build the buyer-side Plug experience.

1. /app/plug dashboard: my code and link; share buttons (WhatsApp first, opening wa.me/?text= with a prefilled forwardable message; copy link; a share card image); how it works in three lines; credits earned, pending (vesting) and available; invitees by stage (invited, verified, first request, first job); and recent activity. Never show an invitee's details beyond a first-name initial.
2. WhatsApp menu 'Earn credits' (Prompt 78 menu): reply with the user's code, a ready-to-forward message with a link that opens a chat with AskAlert with the code prefilled, the credit balance, and how rewards work. The low-credit rescue message offers the Starter plan OR sharing for a credit, never a dead end.
3. Invitee welcome: when an attributed new number is verified, grant the welcome benefit (default one free WhatsApp request credit) once per verified number, and show it in the welcome message and in the app.
4. Referrer reward: after the invitee's first paid job completes and the warranty window passes, mark the reward earned and notify through the router (use the askalert_plug_reward_earned template when outside the window).
5. Post-job share moment (after the review): a 'Share the plug' card with a pre-written message and the user's link, shown at most once per job.
6. Notifications: invite verified, first request, reward vesting and reward earned, respecting preferences and quiet hours.
7. Copy: friendly, no pressure, and no promises beyond the configured rewards. Link the terms.
8. Tests: dashboard numbers, the WhatsApp menu reply, the forwardable message content, the welcome benefit once per number, reward timing, notifications, and a Playwright share journey.
```

**Checks:** share from the dashboard to WhatsApp; a friend’s first message opens with the code and is attributed; the friend gets one free request after verifying; the sharer’s credit appears as pending, then earned after the first job clears its warranty window.

## Prompt 93: Bring Your Plug, vendor links, and public vendor pages

```
Build the supply-side referral loops and the public vendor pages they need.

1. Bring Your Plug: a form (name, trade or category from the catalog, area, optional note). AskAlert never messages the nominee unless they opt in. The screen produces a ready-to-send WhatsApp message that the buyer sends from their own phone with their code embedded ('I use AskAlert to get jobs and payments sorted. Join here: link'). When the nominee messages AskAlert with the code, or signs up through the link, link the attribution and start the vendor path from Prompt 78. Track nomination stages (invited, started, submitted, approved, first job, second job) and show them to the nominator without personal details.
2. 'My Plug': when a nominated vendor is approved, the nominator can 'Request my Plug', a direct request to that vendor subject to availability, delivered as a priority lead.
3. Vendor share kit in /vendor: a personal link and QR code ('Book me on AskAlert'), a printable card and shareable image, and a pre-written WhatsApp message to forward to existing customers.
4. Own-customer rate: a customer who is new to AskAlert and joins through a vendor's link is attributed to that vendor for a configurable period. For the first N jobs or months with that vendor, commission uses the configured own-customer rate (lower than standard). Show the vendor why the rate applied on the payout breakdown. Prevent abuse (the customer must be a newly verified number, not the vendor's own account or a known associate).
5. Public vendor pages under /v/ (static-export friendly, loaded client-side by query string or slug): name or business, verification badges, categories, areas, rate ranges, response time, completed jobs, ratings and recent reviews, a 'Request a quote from this vendor' button, and the vendor's share link. No phone numbers, emails or addresses. Respect the vendor's visibility setting.
6. Social proof: 'N neighbours in your area used this vendor' only when N is large enough to be anonymous.
7. Scouting rewards: when a nominated vendor is approved and completes their second paid job, create the reward (credit, Starter month, or cash per program settings) in the vesting state. Prompt 94 handles vesting and payouts.
8. Tests: the nomination flow, attribution, the direct request, own-customer rate maths and abuse limits, public page privacy, and a Playwright journey.
```

**Checks:** nominate a test plumber, send the message from your phone, onboard the plumber, and see the stages advance; a customer joining through the vendor’s link is charged the own-customer commission on the first job; the public page shows no contact details.

## Prompt 94: Rewards engine, anti-fraud, and payouts

```
Build the rewards engine, anti-fraud controls and payouts.

1. Reward evaluation (events from bookings, reviews, claims and vendor approvals): rules evaluate each referral event, create rewards in the vesting state with vests_at, move them to earned after the vesting window if the underlying job has no refund, claim or chargeback, and void or claw them back otherwise. Parameters come from the program settings. Idempotent and auditable.
2. Anti-fraud signals: a verified WhatsApp number for both sides; the referee must be a never-seen number; hashed, privacy-respecting device and browser signals; shared payout accounts, addresses or ID numbers; repeated signups from one device or network; velocity limits per referrer per day and month; patterns such as many invitees completing tiny jobs; and self-referral and circular-referral detection. Score each attribution: low scores qualify automatically, medium scores go to a review queue, and high scores are rejected with a reason.
3. Caps and budget: per-user monthly caps on credits and cash, a program budget with a visible burn rate, and an automatic pause when the budget is exceeded.
4. Cash payouts (supply rewards only, and only when the super admin enables it after the lawyer approves the structure): pay directly per event to the person's verified bank account through the Flutterwave transfers layer, never from a stored balance. Put any required tax handling in configuration, record payouts in the ledger, and handle failures and retries. Without that switch, offer the credit or Starter-month alternative.
5. Admin Referrals area: an overview (attributions, qualified, rejected, rewards earned, cost, cost per first job), the review queue with evidence, the rewards table with filters and manual actions (approve, void, clawback) with required reasons, a blocklist and an export. All actions are audited.
6. User-facing clarity: reward statuses (pending, vesting with a date, earned, paid, cancelled with a reason) with a plain-language explanation, and notifications through the router.
7. Tests: vesting and clawback, each fraud rule, caps and the budget pause, payout idempotency, review-queue permissions, and fixtures for common abuse (multi-SIM farming, self-referral, circular rings).
```

**Checks:** a referred job that is refunded inside the vesting window voids the reward; two accounts on one device are flagged; the budget pause stops new rewards and shows a notice in admin.

## Prompt 95: Plug Circles, campaigns, and growth analytics

```
Build community and growth features on the referral foundation.

1. Plug Circles: a leader (a resident association, estate group, office, church or club) requests a circle; admin approves; the circle has a code, a page and a member count that includes only verified members. Members join with the circle code. Perks from program settings: a free Starter month for the leader after a threshold of members complete jobs, circle-wide notices, and an 'Approved in our circle' vendor badge when enough members recommend a vendor (a minimum number for anonymity). Leaders see aggregate statistics only, never member details.
2. Estate readiness: an optional 'estate vendor list' view per circle showing vendors with good records in that estate, and a placeholder for a future artisan access pass. Do not build gate-pass integration yet.
3. Campaigns: admin can create time-boxed campaigns (for example a December events bonus) that change reward amounts or add a welcome benefit for a segment, with start and end dates, a budget and caps, all audited. WhatsApp campaign messages are marketing templates sent only to users who opted in to marketing (Prompt 79).
4. Recognition: optional, privacy-safe leaderboards (first name and area only, opt-in), 'Plug' badges at milestones, and a monthly recognition notice.
5. Analytics: a growth dashboard with invites sent, share rate per completed job, invite to verified signup, signup to first request, first-job rate, referral cost per first job, a K-factor estimate, vendor nominations to approved vendors to first jobs, own-customer-rate usage, fraud rate, and retention of referred versus organic users, by channel and by circle.
6. Experiments: configuration for A/B variants of reward amounts and share copy, with assignment stored per user and results in the dashboard.
7. Tests: circle joins and anonymity thresholds, campaign windows and caps, leaderboard privacy, and analytics queries on seeded data.
```

**Checks:** a circle for a test estate shows aggregate numbers only; a campaign starts and ends on schedule and respects its budget; the growth dashboard matches the seeded data.

## Order for Phase 10

1. **91** then **92** (the first loop, with WhatsApp), and test with real people you know.
2. **93** (vendor loops and public pages) once vendors are being approved.
3. **94** before any reward is paid in cash, and before any campaign.
4. **95** last.
5. Keep each loop switched off in the program settings until its prompt passes its checks.
