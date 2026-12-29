# What happens when a new number messages AskAlert on WhatsApp

This describes the code and migrations in this repository as of commit `56962b8`. It is what the code does, not the intended design. Migrations that are committed but not yet applied are included, so a live project can differ. No live calls were made. Settings that live in the database or in secrets (reply mode, lead switch, free allowance, message texts) are described by their default.

"Ran" means checked by running it on a local test database. "Read" means checked by reading the code only.

## 1. Arrival: webhook, queue, job

### 1.1 Cloudflare Worker

`apps/edge-webhooks/src/index.ts` (`handleRequest`) and `apps/edge-webhooks/src/whatsapp.ts` (`handleWhatsAppPost`):

1. Rate limit per IP address, inside one Worker isolate: 600 a minute in total, 20 a minute with a bad signature. Over that: 429.
2. JSON content type (415) and maximum size (413).
3. Meta signature: HMAC SHA-256 of the raw body against `x-hub-signature-256` (`verifyWhatsAppSignature`). Bad: 401.
4. `filterWhatsAppPayload` keeps messages, and only the statuses named in `WHATSAPP_FORWARD_STATUSES` (default `failed`). It drops message ids this isolate has already seen.
5. `forwardToSupabase` posts to `ingest-webhook` with a shared secret header. If that fails the Worker answers 502, so Meta retries.

The GET verification request is handled separately (`handleWhatsAppVerify`).

### 1.2 `ingest-webhook`

`supabase/functions/ingest-webhook/index.ts` and `supabase/functions/_shared/webhook-ingest.ts` (`handleIngest`):

1. Shared secret (401), rate limits, content type, size, JSON, and a known source.
2. Each event id is inserted into `webhook_events` **with the full Meta payload**, which contains the number, the profile name and the message text. A duplicate id is skipped.
3. `enqueue_job` queues a `webhook_event` job that carries the same payload.
4. `process-jobs` is started at once. A once-a-minute cron job is the fallback.

### 1.3 `process-jobs`

`supabase/functions/process-jobs/index.ts` passes the job to `processWhatsAppWebhookJob` in `packages/whatsapp-inbound/src/process-job.ts`. A failed job is retried, then given up.

**Nothing about allowlist mode, opt-out or blocking is checked before rows are created.** The order in `processInboundEventInner` is:

1. Events for another `phone_number_id` are ignored. A number that cannot be normalised is skipped.
2. `upsertIdentity` creates the identity row (opted in from the first message).
3. `lock_whatsapp_identity`, then `ensureBuyer`, then `recordConsent`.
4. Per-number rate limit (`bumpInboundRate`, default 20 a minute): one notice, then silence.
5. `findOrCreateThread`, then the message is stored with contact details and account numbers masked (`insertInboundMessage`).
6. Only now: `STOP` / `START`, blocked number, `VERIFY` code, `help`, and the rest.

The allowlist (`WHATSAPP_ALLOWLIST`) affects **sending only** (section 2.2).

## 2. The first reply

### 2.1 What a never-seen number gets

The first matching rule wins:

| First message | Reply |
| --- | --- |
| `STOP` or `UNSUBSCRIBE` | Opt-out acknowledgement; the number is marked opted out |
| `VERIFY AA-XXXXXX` | Phone verification (section 4, path B) |
| `help` | Help text |
| `human`, `agent`, `support` (the whole message), or the "Talk to a person" button | Hand-over to staff; the thread is marked `needs_human` |
| A status question ("my requests") | The open-requests list, which is empty |
| "I am a vendor" | Vendor intake, which can end with a `vendor_onboarding` link |
| Text that names a service and is not just a greeting | Request capture starts at once. No welcome |
| Anything else ("hi", a photo, a voice note with media off) | **The welcome message** |

The welcome is a free-form interactive message, not a Meta template (`buildWelcomeOutbound`, `packages/whatsapp-inbound/src/first-contact.ts`). Default text (staff settings can replace it, `get_whatsapp_first_contact_settings`):

> Welcome to AskAlert. I am AskAlert's AI assistant. Tell me what you need and I will find trusted vendors and gather quotes for you.
> Terms: {site}/terms • Privacy: {site}/privacy

Buttons: **Make a request**, **I am a vendor**, **Talk to a person**. There is **no "Register" button**. Account links are offered only later (section 4).

### 2.2 Allowlist mode and open (`live`) mode

The text and buttons are the same, and so are the database rows. Only the outbox status differs (`initialOutboxStatus`, `packages/whatsapp-inbound/src/outbox-status.ts`):

| `WHATSAPP_REPLY_MODE` | A number not on the allowlist |
| --- | --- |
| `off` | `skipped`, never sent |
| `shadow` (the default), or `WHATSAPP_LIVE_ENABLED` not true | `shadow`, recorded and not sent |
| `allowlist` | `skipped`, never sent (listed numbers are `queued`) |
| `live` | `queued` and sent |

The send gate (`decideSendGate`, `packages/channels/src/whatsapp/send-gate.ts`) also refuses opted-out, blocked and unreachable numbers.

## 3. Rows after the first message

| Table | Row |
| --- | --- |
| `webhook_events` | Event id and full payload |
| Job queue | The job with the same payload, until processed |
| `whatsapp_identities` | Number, number hash, WhatsApp profile name, `opted_in_at`, `user_id` empty. This is the contact |
| `whatsapp_buyers` | One per identity, with the profile name. This is the buyer record |
| `whatsapp_identity_consents` | `whatsapp_optin`, source `inbound_message` |
| `whatsapp_inbound_rate` | A counter for that minute |
| `threads` | One open WhatsApp thread, `request_id` = `wa-pending:<identity id>` |
| `messages` | The inbound message, masked |
| `whatsapp_outbox` | The reply (status as above) |
| `conversation_state` | Only if request capture started: the draft |

**A request or request stub does not exist after the first message.** A request is written only when the buyer finishes and submits capture.

**Is there an auth account? No.** `whatsapp_identities.user_id` is empty, and no row is created in `auth.users` or `profiles`. Nothing in the inbound path creates an auth user (Read; rows for an unlinked number confirmed empty of `buyer_user_id`, Ran).

### 3.1 Requests made before registering

After submit, `createRequestFromCapture` (`supabase/functions/process-jobs/supabase-store.ts`) does one of two things:

- **Full request** (`request_create`, latest in `20260405000001_wa_request_items_p108f.sql`): `status active`, `buyer_user_id` empty, `buyer_key wa:<identity>`, code `WA-XXXXXXXX`, items, and a mission that expires in 48 hours. It adds one to `free_requests_used`. The confirmation ends with an account link (`claim_offer_body`). (Ran)
- **Stub** (`request_create_stub`), when category and area are known but the request cannot be built in full: `status needs_clarification`, `lifecycle DRAFT`, code `WA-...`, **no items, no mission, no timers**. The bot asks which service is needed. No account link is added. The free allowance is not used. (Creation: Ran. Whether a normal capture can reach this branch: not verified.)

The free allowance for an unlinked number is the `newUserFreeRequests` setting (1 if unset) plus referral credits (`decideEntitlementGate`). When it is used up the number gets one "link out" message, then silence during a cooldown.

## 4. How a number becomes an in-app account

There are two working paths.

**Path A: the account link sent on WhatsApp.**

1. `create_whatsapp_claim_token` makes a one-time token valid for 24 hours, stored hashed. The link is `/auth/claim/?token=`. It is sent after a full request, and at the end of vendor intake.
2. The person signs in or signs up on `apps/web/src/app/auth/claim/page.tsx`, which calls `redeem_whatsapp_claim_token` (`20260369000001_whatsapp_first_contact_p78.sql`).
3. It records `verified_phones`, sets the number on `profiles`, sets `whatsapp_identities.user_id` and `identity_state linked`, and sets `buyer_user_id` on every request of that identity that has none.

It does **not** update `whatsapp_buyers.claimed_user_id`, copy the WhatsApp consent to `consents`, or update `conversation_participants`.

**Path B: the code sent from the app.** A signed-in user calls `request_phone_verification` (code `AA-XXXXXX`, 5 minutes) and sends `VERIFY <code>` on WhatsApp. `complete_phone_verification_from_whatsapp` (`20260368000001_phone_verification_p77.sql`) links the identity, marks `whatsapp_buyers`, moves the requests, records consent, and links a vendor profile if there is one. The reply can say how many earlier requests were merged.

**Paths that do not link:**

- Signing up in the app with the same number, without a link or a code.
- Replying on WhatsApp as a buyer.
- Creating a request.
- Paying. An unlinked buyer cannot pay.

`claim_whatsapp_identity_for_user` (it matches by phone number) exists, but nothing calls it.

**The stub and its code:** linking only fills `buyer_user_id` (and, through the `requests_claim_buyer_key` trigger, the buyer key). The `WA-` code stays the same. A stub stays `needs_clarification` / `DRAFT`. It does not become a full request. After linking, new WhatsApp requests are attached to the account at creation (`resolve_request_buyer_user_id` and the `requests_fill_buyer_from_identity` trigger).

## 5. What a buyer without an account can and cannot do

| Action | Without an account | Where |
| --- | --- | --- |
| Create a request | **Yes**, up to the free allowance | `request_create` |
| Have it matched and sent to vendors | **Yes**, the same as any request, if the lead switch `requests.leads_live` is on (default **off**) | `request_schedule_timers`, `request_deliver_match_lead` |
| Ask for a person, check status | **Yes** | `process-job.ts` |
| Receive quotes | **No.** See below (Ran) | |
| See vendor names | **No** through quote notices. Vendor names in relayed chat messages: not verified | |
| Accept a quote or book | **No.** The "Choose" buttons answer "Link your account in the app" | `process-job.ts`; `bookings.buyer_user_id` is required |
| Pay | **No** (needs sign-in as the request's buyer) | `create_booking_payment` |
| Get a refund | Does not arise, since nothing can be paid | |
| Receive status updates | **No** (Ran for the quote case) | |
| Use Autopilot | **No** (section 7) | |

Why quotes and updates do not arrive:

- `buyer_fanout_vendor_offer`, the message that names the vendor and price, stops with `no_buyer` when the request has no account.
- `request_events_buyer_fanout` then still marks the WhatsApp and push copies of the general quote notice `skipped / superseded_vendor_offer`. Nothing replaces them.
- Other WhatsApp notices are claimed with `buyer_phone` taken from `profiles` only (`claim_buyer_update_deliveries`). It is empty, and `enqueueWhatsApp` in `buyer-deliveries.ts` skips with `no_identity`. (Claim result: Ran. The skip: Read.)

Direct replies to the buyer's own messages still work.

## 6. A request whose buyer never registers

| Question | Full request | Stub |
| --- | --- | --- |
| Does it expire? | The mission expires after 48 hours; `lifecycle` becomes `EXPIRED`, but `requests.status` **stays `active`** (Ran) | **Never** (no mission) |
| Does the buyer's status list still show it? | **Yes**, because `listOpenRequestsForIdentity` filters on `status` | Yes |
| Does it reach vendors? | Yes, if the lead switch is on. Matching runs at creation | No |
| Does it count toward vendors' leads? | Yes, `create_vendor_lead` has no account check | No |
| Can staff see it? | Yes: admin request list (with the last 4 digits) and the WhatsApp desk | Yes, same places |
| Are staff alerted? | "No quote after 6 hours" alert (`request_run_escalate`) | No alert. Staff cannot add a vendor (`no_mission`) |

## 7. Where Autopilot requires an account

- `autopilot_runs.buyer_user_id` is **required** and references `auth.users` (`20260394000001_autopilot_takeover_p103.sql`).
- The buyer start functions require `requests.buyer_user_id = auth.uid()`.
- `admin_autopilot_takeover` copies the request's buyer into the run, so it **fails** for a request with no account (seen in a local run on 2026-12-27).

The reason: a run belongs to a person who authorises it and is charged for it. AI calls and the `autopilot_session` credit are billed to `buyer_user_id`, and only that user can read or control the run (row-level security).

`request_create` accepts `involvement = autopilot` from an unlinked buyer and takes no credit. No run is created for it.

## 8. Personal data for an unregistered number

Stored: phone number and hash, WhatsApp profile name, message text (masked in `messages`, **unmasked in `webhook_events` and the job payload**), media if `WHATSAPP_MEDIA_DOWNLOAD` is on, consent and opt-out records, the thread, drafts, request details and area, and replies in `whatsapp_outbox` (which can include the account link with its token).

### 8.1 The published retention table

From the privacy page seed, `packages/db/src/site-pages-seed-privacy.ts`, section 10. It is headed "to be confirmed with your lawyer" and still has `[X]` placeholders. Whether this text is what is live was not verified.

| Data | Retention stated |
| --- | --- |
| Account and profile data | While active, then [X months] |
| Chat messages and media | Full content 90 days; then summaries and needed records for [X months] |
| WhatsApp photos, voice notes, documents, transcripts | 30 days, unless held for an open claim |
| Consent and opt-out records | As long as needed for proof, plus [X years] |
| Security and access logs | [12 months] |

The table has no line for a WhatsApp number that never registers.

### 8.2 What the code deletes

| Data | What happens | Where |
| --- | --- | --- |
| Raw payload in `webhook_events` | Cleared after 30 days; ids kept | `purge_webhook_event_payloads`, nightly |
| `messages.body` | Cleared after 90 days, but the first 160 characters are kept in `body_summary` with no end date | `run_message_retention`, nightly |
| Media | 30 days, unless under claim or review | `claim_expired_message_media`, `run_message_retention` |
| Identity, number, profile name, buyer row, consent, thread, outbox, draft, rate counters, requests | **No deletion job found** | |

A draft has a 7-day expiry date and stops being used after 24 idle hours, but the row is not deleted. How long a failed (given-up) job keeps its payload was not verified.

## Gaps

None of these are fixed here.

| # | Gap | Status |
| --- | --- | --- |
| 1 | An unlinked buyer is never told about a quote, although the request can reach vendors. A vendor can quote into silence | Verified (ran) |
| 2 | An expired request stays `status active` and keeps showing as open in the WhatsApp status list | Verified (ran) |
| 3 | A stub never expires, raises no alert, and staff cannot move it forward | Verified (ran for creation and no mission; rest read) |
| 4 | After the stub question, a typed answer such as "laundry" is not read as the answer: the draft is at `confirm`, so the reply is "You have an unfinished request. Reply Continue, Cancel or Menu." | Verified in code, not run |
| 5 | A stub buyer who then edits and submits gets a second request with a new `WA-` code. The stub stays behind | Verified in code, not run |
| 6 | Signing up in the app with the same number links nothing. App and WhatsApp requests stay apart, and the same need can be requested twice | Verified in code (only two link paths) |
| 7 | The account link is offered only after a full request or vendor intake, not in the welcome and not after a stub. It expires in 24 hours | Verified in code |
| 8 | The link path leaves `whatsapp_buyers`, consents and chat participants unlinked, unlike the code path | Verified in code; the effect in the app was not verified |
| 9 | In `allowlist` or `shadow` mode a stranger can still create rows and requests while getting no reply. With the lead switch on, such a request can reach vendors. Completing a request means answering questions they never receive, so this is unlikely | Verified in code |
| 10 | Staff takeover by Autopilot fails for a request with no account, and `autopilot` can still be recorded as its involvement | Verified (ran, takeover); involvement read |
| 11 | The per-number lock is a session-level advisory lock taken and released in two separate database calls (`lock_whatsapp_identity`, `unlock_whatsapp_identity`). With pooled connections it may not serialise two messages, or may stay held | Not verified |
| 12 | `upsertIdentity` and `ensureBuyer` read then insert. Two first messages at once can make one job fail on the unique constraint and be retried | Not verified |
| 13 | No retention limit for an unregistered number's identity, name, requests or the 160-character message summaries | Verified in code (no job found) |

## People who use a WhatsApp username (migration 445)

- WhatsApp can send us a business-scoped user ID instead of a phone number. We keep a hash of it, and a sealed copy used only to reply.
- The flow above is the same for them: the one-time code proves they control that WhatsApp account, then it is linked to the AskAlert account.
- When both the ID and the number arrive, they are kept on the same identity. Two different accounts are never merged.
- Someone who changes their phone number gets a new ID and links again the same way.
- Replies to an ID with no number are off (`whatsapp_bsuid_send`) until Meta's send field is confirmed.
- These accounts sign in by email, not by WhatsApp code.
