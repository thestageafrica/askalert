# Agent modes review: Prompts 141 (Relay), 142 (Assist), 143 (Autopilot)

Read-only review, 2026-12-23. Code reviewed: `main` at `b0a3d9e`. Source of truth: `AskAlert-Prompts-Phase 12.md` (Prompts 141 to 143).
Nothing was changed, applied, deployed or called live. "By reading" means the finding comes from the code and was not executed.

## Summary

- **Relay** works in tests on the app and on WhatsApp for sending, masking and refusing. It has a send-path bypass, and booking locks do not apply on WhatsApp.
- **Assist** looks finished but is not. Its drafts are fixed SQL templates, not Claude, the vendor is not notified of a sent draft, and the buyer's ceiling can reach the vendor.
- **Autopilot** is switched off and should stay off. Counters are derived from the ceiling, there is no all-in total, and the shortlist and approval have no screen.

## Fix first (security and money, all by reading)

| # | Finding | Evidence |
|---|---|---|
| A | A signed-in buyer can call `conversation_send` with sender role `agent`. That skips contact masking, the rules refusal, the model moderator, metering and the rate limit. | `conversation_send` in migration 394 allows `p_sender_role='agent'` for the buyer participant; the wrappers in migrations 82 and 74 only judge `buyer` and `vendor` |
| B | A vendor in the chat can read the buyer's Assist drafts and their amounts. | `buyer_list_assist_suggestions` (migration 393) returns rows to any conversation participant |
| C | `agent_hub_assist_turn` is granted to every signed-in user and checks no ownership. It returns the draft and the amount. | migrations 393 and 74 |
| D | The Assist and Autopilot counter is built from the ceiling (ceiling minus ₦1,000 when it would reach it; ceiling × 0.9 as a stand-in target). With B or C a vendor can learn the ceiling. | `agent_hub_assist_turn` (393), `agent_hub_autopilot_turn` (394) |
| E | `agent-turn` checks that the caller is signed in, not that they are in the conversation, and takes `summary`, `extraRules` and `negotiationHints` from the caller into the system prompt. No app code calls it. Whether it is deployed was not checked. | `supabase/functions/agent-turn/index.ts` |
| F | The buyer's take-over summary (latest offer and last counter) is stored as a system message in the chat the vendor reads. | `buyer_autopilot_control`, `take_over_vendor` (394); `conversation_get_messages` (74) |
| G | An open dispute or a read-only chat is not enforced on WhatsApp, because the check runs only when there is a signed-in user. | `conversation_send` in migration 22; `whatsapp_relay_inbound` (89) calls it as service role |
| H | `\b` means backspace in PostgreSQL, so it never matches. A vendor price written as "45k" is read as 45, and the Autopilot "vendor refuses" stop never fires. The repo's own `rules.test.ts` notes this rule about `\b`. | migrations 393 and 394 |
| I | The Autopilot price reader deletes every non-digit and joins what is left, so a message with two numbers gives one wrong amount. | `agent_hub_autopilot_turn` (394) |

## Prompt 141: Relay

Verdicts: **IT** implemented and tested, **IU** implemented untested, **P** partial, **M** missing, **C** conflicts with a later decision.

| Id | Verdict | Evidence and what is missing | Test now / does it fail if removed |
|---|---|---|---|
| 141-1 | P | `conversation_ensure_buyer_vendor` gives one chat per request and vendor. No booking card with stage, date, address card and next action in the thread. In Relay `conversation_send` starts no agent turn. | 74 passes (1/0, buyer concierge partition). Not confirmed |
| 141-2 | P | `conversation_notify_relay` (392, 41, 74): in-app, WhatsApp inside the 24-hour window, unread counts, dedupe by key and `channel_message_id`. Buyer web push for a chat message is queued as `chat_relay_push` in `channel_outbox`, which nothing reads, and `chat_message` is not on the buyer push allow-list (133). Vendor push works. No approved-template fallback when the window is closed. Its own quiet-hours logic, not the shared gate. | 78 passes (3/0); 63 fails 1 of 5 ("inbound routing returns ambiguity…", `plan_limit_reached`). Not confirmed |
| 141-3 | P | Masking: `mask_contact_text` (34), `moderation_mask_rules` (78). Refusals: `moderation_rules` (73, 75, 80). Admin flag on masked messages; sender sees a warning. Missing: a "report a mistake" path (only an abuse report), rate limit for repeat offenders (only a general 60 an hour). Bypass A. | 142 (4/0), 144 (4/0) pass. Skipping migration 78 makes 144 fail: **confirmed** |
| 141-4 | IT | Raw text judged before masking (82, 83); one list in `rules.json` with parity tests; both routes. Merged placeholders are in 82. Route A is not covered. | 142, 144, `rules.test.ts` pass. Skipping 82 makes 142 fail: **confirmed**. Merged placeholders: not confirmed |
| 141-5 | IT | Neutral copy, message not stored, no allowance used, "being checked" wording (`moderation_sender_notice`, `MESSAGE_REFUSED_COPY`). | 142, 144, `conversation-refusal.test.ts` pass. Skipping 82 fails the refused-and-not-stored test: **confirmed** for account-number texts |
| 141-6 | IT | Migrations 74, 77, 79, 81; `moderate-message`; off, shadow, enforce; under-review hiding; fail closed; 5-minute outage and own cap to rules only; probe; paging 15 minutes, 08:00 to 20:00. Privacy seed text names Anthropic as an AI provider (published page not checked). Per `MODERATOR_DESIGN.md` the function is not deployed and the mode is off (live state not checked). | 143 passes (18/0), `moderation.test.ts` passes. Not confirmed (migration 74 cannot be skipped alone) |
| 141-7 | P (partly C) | Dispute locks both sides in the app. A closed booking gives the vendor ready-made replies for 7 days, then read-only for everyone (the later "closed booking" decision, not this prompt's wording). Not applied on WhatsApp (G). Take-over writes "A team member joined", not "AskAlert team". `run_message_retention` (queue_and_ops) ignores disputes and keeps the first 160 characters. | 121 passes (9/0), app path only. Not confirmed |
| 141-8 | M | No address card or paid-gated address release found (searched migrations, `apps/web/src`, `packages/*/src`). Addresses typed in chat are not masked. | none |
| 141-9 | IT | `consume_entitlement_or_raise` with `relay_message`; remaining allowance and block messages in both chat views; charge for the other party (41). Sends as `agent` are unmetered (A). | 76 (3/0), 84 (1/0), 85 (5/0) pass. Not confirmed |
| 141-10 | P | Abuse reports queue (67) and take-over (`conversation_takeover`, WhatsApp desk) exist. No admin viewer for buyer and vendor chats (`admin_request_chat` shows the concierge chat only) and no audit row for a staff view. | 140-chat-abuse passes (7/0). Not confirmed |
| 141-11 | P | 52 must-stop and 52 clean cases run through `conversation_send` (142) and the WhatsApp job (144); rules flag 0 of 52 clean. `EVAL_ROLES_LIVE_FINDINGS.md` reports the moderator at 100/100 for both models; I found no live result for the 108-case set. No shadow week recorded. | 142, 144 pass |

## Prompt 142: Assist

| Id | Verdict | Evidence and what is missing | Test now / does it fail if removed |
|---|---|---|---|
| 142-1 | P | Only a vendor chat message triggers a draft (394 `conversation_send`; 74 on release). No trigger for a quote, a quiet vendor or "what should I say". | 79 passes (3/0). Not confirmed |
| 142-2 | P | `agent_suggestions` (393) has no `vendor_id`, `kind`, `structured_payload`, `basis` or `expires_at`; statuses differ; an old draft becomes `cancelled`; no unique index; nothing expires. | 79. Not confirmed |
| 142-3 | P | The amount is computed in SQL from the vendor's text, not by the policy engine, not on the all-in total, and derived from the ceiling (D). A Claude draft passed as override is not checked against the amount. Reading errors H. | 79 checks only that one ceiling figure is absent from the text; ceiling minus ₦1,000 would pass |
| 142-4 | P | `assembleTurnSystem` has no budget field, 600-character re-ask then fallback, `requireLiteralAmount`. Missing: `{COUNTER}`; number words are not read (five `it.todo` in `turn-prompt.test.ts`); budgets still enter the prompt (X1); no Pidgin matching in Assist drafts; one rules draft says the timing "works on our side", which promises availability. | `turn-prompt.test.ts`, `literal-amount.test.ts`, `claude.test.ts` pass. Not confirmed |
| 142-5 | P | App card with Send, Edit, Skip (`assist-suggestion-card.tsx`); WhatsApp buttons and typed edit (`process-job.ts`). No one-line reason. Edited text gets a small leak regex, not masking. A stale WhatsApp tap returns the raw code `not_pending`. | 79 covers send, edit, skip in SQL and a text match for the buttons. No WhatsApp button or stale-tap test found |
| 142-6 | P | Labelled "AskAlert assistant". The message is stored as role `agent`: no send gate, no vendor push or WhatsApp. No way to ask for a human beyond the wording. A second tap is refused. | 79 asserts the label. Not confirmed |
| 142-7 | P | Decision stored. No similarity bucket. Extra copies of text: `final_body`, `metadata.vendor_message`, decision summaries. | none found |
| 142-8 | P | `assist_suggestion` consumed for every draft, including rules fallbacks, which the prompt says cost nothing. The card shows no remaining allowance and offers no Relay when it runs out. | 79 budget stop passes. Not confirmed |
| 142-9 | P | Admin Agent page: suggestion counts and global or per-chat kill. No split by category, no Assist-only switch. Disabling a model role does not stop rules drafts. | 79 text match. Not confirmed |
| 142-10 | P | One request builder, banned fields never sent to current models, JSON schema, `agent_models` and `agent_model_prices`, starting models as listed (72, 76, 79). Per-role cap with 80 percent alert exists for the moderator only. Workspace key: could not verify. | `request.test.ts` passes (21). Not confirmed |
| 142-11 | P | Create, edit, skip, replace, kill, budget stop are covered. Missing: expiry, stale button, WhatsApp approval, amount check on the draft, ceiling secrecy by margin, Claude failure end to end. Eval cases include Assist. | 79 (3/0), agent unit tests pass |

## Prompt 143: Autopilot

| Id | Verdict | Evidence and what is missing | Test now / does it fail if removed |
|---|---|---|---|
| 143-1 | P | Server refuses start, resume, hand-back, send and shortlist when `AGENT_AUTOPILOT_ENABLED` is off (66). Eligibility is plan feature or credits only: no allow-list, no paying-or-trusted rule. The app has no inputs for ceiling, target, priorities or concessions and shows no mission spend cap; the ceiling defaults to the request budget. | 139 (2/0), 80 (5/0) pass. Skipping migration 66 makes 139 fail: **confirmed** |
| 143-2 | M | No VAT or fee conversion anywhere in the negotiation code (379, 394). Raw quote amounts are compared with the ceiling. No inspection-fee rule. | none |
| 143-3 | P | States and round limit exist. Counters come from the ceiling (D), no `{COUNTER}` and no Claude phrasing, price reading errors H and I, no time limit or vendor-silent stop. No test with a margin around the ceiling. | 80 asserts only that the exact ceiling figure is absent. Not confirmed |
| 143-4 | M | No budget-probe reply or flag. `agent-turn` only has an "ignore instructions" reply. | none |
| 143-5 | P | `request_build_shortlist`: up to 3, no all-in total, breakdown hard-codes inspection 0, reason is name and price. `buyer_approve_autopilot_option` books through `buyer_accept_quote` (107); the deal is versioned but holds no date. Neither has any app or WhatsApp caller. | 80 double accept, 66 (1/0) pass. Not confirmed |
| 143-6 | P | App Pause, Resume, Stop, Take over, Hand back (`autopilot-controls.tsx`). No WhatsApp controls. `admin_autopilot_takeover` has no UI caller. The take-over summary is visible to the vendor (F). | 80 passes. Not confirmed |
| 143-7 | P | Disclosure is added to agent messages (`agent_format_outbound`). No request-a-human mechanism. | 80, 79. Not confirmed |
| 143-8 | P | Rounds, 3 vendors at once, stop on credits, repeated-counter loop stop. No message, token or mission spend limit; no escalation on anger, scams or low confidence. | 80 credits-out passes. Not confirmed |
| 143-9 | P | Covered: take-over, hand-back, admin take-over, credits, double accept, flag. Missing: all-in ceiling, VAT, secrecy margin, probing, ghosting, two buyers for one slot, Pidgin, recorded Claude responses, live smoke run. | 80 (5/0), 139 (2/0) pass |

## Verdict counts

| Prompt | IT | IU | P | M | C | Total |
|---|---|---|---|---|---|---|
| 141 | 4 | 0 | 6 | 1 | 0 (one partial conflict in 141-7) | 11 |
| 142 | 0 | 0 | 11 | 0 | 0 | 11 |
| 143 | 0 | 0 | 7 | 2 | 0 | 9 |

## X1. What can enter a vendor-facing prompt

The builder is `assembleTurnSystem` with `prepareTurnMessages` (`supabase/functions/_shared/claude/turn-prompt.ts`), used by `agent-turn` for `vendor_liaison`, `negotiator` and `assist`. The allow-list builder `buildContext` (`context.ts`) is **not** used.

**It cannot be shown that no ceiling or personal data enters.** I ran the two functions on made-up values with no API call. All of these reached the prompt:

- a budget written as a plain number, in the summary or a message
- a budget written in words
- a ceiling or target passed in `extraRules` or `negotiationHints`
- a full name
- a street address

Removed by `maskForClaude`: emails, links, social handles, digit runs of 10 or more (phone, account, BVN, NIN) and seven or more spelled digits. Money with ₦, "naira" or "k" is redacted from the summary and non-vendor messages only. No name list is passed, so names are never aliased.

No app code calls `agent-turn`, so no vendor-facing model call happens in normal use today.

## X2. Mock, recorded and fake paths reachable in production

`node scripts/mock-guard.mjs` skips without Supabase settings. With `--force` it reports no new banned import outside its allow-list. It scans `apps/web` only, not admin or Edge Functions.

| Path | Reachable? |
|---|---|
| `apps/web/src/lib/app/mock-data.ts` (allow-listed) | Bundled; used by screens when Supabase is not configured |
| `apps/web/src/components/landing/protect-slider.tsx` (allow-listed) | Yes, marketing sample copy |
| `apps/web/src/lib/vendor/mock-leads.ts` (allow-listed) | Kept for the guard's own proof |
| SQL "rules" replies for concierge, liaison, Assist and Autopilot (`model = 'rules'`) | Yes. These are what users get instead of Claude |
| Admin `/simulator` page | Yes, an admin route |
| Recorded eval responses in `packages/agent/src/evals` | Test code; no production import found |

## X3. Kill switches and spend caps

| Control | Stored in | Who changes it | Enforced on server? |
|---|---|---|---|
| `AGENT_AUTOPILOT_ENABLED` | `app_settings` | No admin function or screen found: SQL or service role only | Yes (66, `agent-turn`) |
| Global and per-chat agent kill | `app_settings` `agent.kill_switch` | `admin_super`, `admin_operations` | Yes: Claude gate and SQL turns |
| Role on or off | `agent_models.enabled` | `admin_super` | Claude calls only; rules drafts continue |
| Spend caps: user month, mission, platform day | `app_settings` `agent.spend_caps` | `admin_super` | Before a Claude call. The mission cap is skipped when no request id is sent, and `agent-turn` takes it from the caller |
| Moderator cap | `app_settings` `moderator.spend_cap` | `admin_super` | Yes |
| Moderator mode | `app_settings` `moderator.mode` | `admin_super` | Yes |
| Circuit breaker | agent breaker settings and `ai_call_log` | settings | Yes, in the gate |
| Plan allowances and credits | plans, wallets | admin plan editor | Yes, `consume_entitlement` (sends as `agent` skip it) |
| `WHATSAPP_LIVE_ENABLED`, `WHATSAPP_REPLY_MODE` | Edge Function secrets | project owner | Yes, `process-jobs` (live values not read) |
| Autopilot mission spend cap | none | none | **Missing** |

## X4. Conflicts with later decisions

| Decision | Finding |
|---|---|
| Invoice-first checkout | Approval goes through `buyer_accept_quote`, so no parallel path. Not tested from an Autopilot approval with an invoice check, and it has no screen |
| VAT on top of prices | Conflict: the ceiling is compared with the price before VAT and fees (Assist and Autopilot) |
| Inspection fee fixed, with a minimum | Conflict: counters use any quote amount; no quote type or minimum is checked |
| Skip and no-show rules | No agent code touches them; no conflict found |
| Notification entitlements and shared push gate | Conflict: chat relay has its own quiet-hours logic and a dead push queue; Assist and Autopilot messages notify nobody |
| Flutterwave direct split | No agent code touches payments; no conflict found |
| WhatsApp allow-list mode | Relay and Assist buttons go through `whatsapp_outbox` and the `process-jobs` gate; no conflict found |
| Budget hidden from vendors (84, 86) | Conflict: findings B, C, D and F |
| Closed-booking chat rule (22) | Differs from 141-7 (see table) |

## X5. What works end to end today

No screen or phone was clicked through; this rests on scenarios and code.

| Mode | App | WhatsApp |
|---|---|---|
| Match | Matching, quotes and choosing pass in 62, 165 and 152; 61 has one failure in a WhatsApp-to-push fallback | Same scenarios |
| Relay | Works for send, mask, refuse, unread. Buyer gets no push. Bypass A | Works for two-way relay (146, 150). Booking locks not applied; nothing is sent outside the 24-hour window |
| Assist | Only looks finished: template drafts, vendor not notified | Buttons exist, untested; same gaps |
| Autopilot | Off. Only looks finished: controls without settings, shortlist or approval | Not built |

## X6. What leaves our systems for Anthropic

One caller: `_shared/claude/client.ts`. No user id or name field is added to the request.

| Role | Fields sent | When |
|---|---|---|
| `intake_interpreter` | instructions; catalogue lists (categories, types, services, locations); the buyer's message with contact details masked (names, addresses and amounts remain) | WhatsApp free text |
| `moderator` | fixed instructions; the chat message with contact details masked (names, addresses, amounts remain) | only in shadow or enforce; an outage probe sends a fixed sentence |
| `assist`, `negotiator`, `vendor_liaison`, `buyer_concierge` | role, mode, category name and slug, extra rules, hints, summary, area, message history, vendor message | only through `agent-turn`, which no app code calls |
| connection test | a trivial prompt | admin button |
| `summariser`, `quote_parser` | nothing | no production caller |

## Ranked gaps

Effort: S small, M medium, L large.

| Rank | Effort | Gap (one sentence of fix prompt) |
|---|---|---|
| 1 | S | Stop signed-in users sending as `agent` and calling the Assist and Autopilot turn functions directly, with tests for each refusal. |
| 2 | S | Limit Assist draft listing to the buyer and staff, and move the take-over summary out of the vendor's view. |
| 3 | M | Build counters only from the target, quote and policy (never the ceiling), with a margin test. |
| 4 | S | Apply dispute and read-only rules to every sender route, including WhatsApp, with a scenario. |
| 5 | M | Replace the SQL price readers with one tested reader (k, m, words; `\y` not `\b`; never join numbers). |
| 6 | S | Make `agent-turn` check conversation membership and ignore caller-supplied prompt text, or remove it until it is wired. |
| 7 | M | Send Assist and Autopilot messages through the send gate so the vendor is notified on push and WhatsApp. |
| 8 | S | Give the buyer a push for a new chat message through the shared push gate and remove the unread queue. |
| 9 | M | Build the vendor-facing context from the allow-list, with aliases, `{COUNTER}` and number-word redaction. |
| 10 | L | Convert every quote to the all-in total with VAT and fees, and protect the inspection fee. |
| 11 | L | Decide whether Assist drafts should use Claude, then wire that path with fallback that costs nothing. |
| 12 | M | Complete the suggestion record, expiry, nudge and quote triggers, reason line and stale-tap copy. |
| 13 | M | Add the staff chat viewer with a view audit log, "report a mistake" and retention that respects disputes. |
| 14 | M | Add the paid-gated address card and the booking card in the thread. |
| 15 | L | Finish Autopilot (settings, allow-list, shortlist and approval screens, WhatsApp controls, probing, limits) before any tester gets it. |
| 16 | S | Investigate the three failing scenario tests (61, 63, 77). |

## Tests run

Existing files only, one run at a time, on the embedded Postgres. The bundle check passed on the first run and was skipped afterwards (`VERIFY_SKIP_BUNDLE_CHECK=1`).

| Scenario | Pass/fail | Scenario | Pass/fail |
|---|---|---|---|
| 61-matching | 13/1 | 121-closed-booking | 9/0 |
| 62-vendor-quotes | 5/0 | 139-autopilot-flag | 2/0 |
| 63-conversation-hub | 4/1 | 140-chat-abuse | 7/0 |
| 65-agent-orchestrator | 2/0 | 140-claude-plumbing | 5/0 |
| 66-negotiation-deal | 1/0 | 142-moderator-rules | 4/0 |
| 74-hub-per-request | 1/0 | 143-moderator-model | 18/0 |
| 76-plans-credits | 3/0 | 144-moderator-whatsapp | 4/0 |
| 77-buyer-quote-notify | 1/1 | 145-budget-hidden | 3/0 |
| 78-vendor-ask-relay | 3/0 | 146-whatsapp-relay | 4/0 |
| 79-claude-assist | 3/0 | 147-budget-scrub | 5/0 |
| 80-autopilot-takeover | 5/0 | 148-free-buyer-window | 3/0 |
| 82-loop-gate | 2/0 | 150-whatsapp-active-chat | 21/0 |
| 84-wa-linked-metering | 1/0 | 151-rollback-metering | 8/0 |
| 85-plan-metering | 5/0 | 152-quote-unification | 8/0 |
| 86-hub-mode | 1/0 | 165-one-way-to-book | 7/0 |

Scenarios: **158 passed, 3 failed** in 30 files.
Failures: 61 "entitlement block skips WhatsApp and falls back to push…"; 63 "inbound routing returns ambiguity…"; 77 "fanout queues channels; drain idempotent…". I did not find their causes.

Unit tests: `@askalert/agent` 233 passed, 2 skipped (live), 5 todo; `@askalert/negotiation` 11; `@askalert/whatsapp-inbound` 98; web `conversation-refusal.test.ts` 2.

Removal checks, using the harness's own `VERIFY_SKIP_MIGRATIONS`: without 82, scenario 142 fails 2 tests; without 66, 139 fails 2; without 78, 144 fails 1; without 84 the replay stops at a later migration, so it proves nothing. Every other "tested" item was not confirmed this way.

## Run notes

- Several scenario runs printed their results and then did not exit before the time limit (exit 124).
- The first run took 4m52s. One grouped loop passed my own limit, moved to the background and was stopped.
- Leftover embedded Postgres processes from my runs were killed by process id. A Postgres tree that was running before this review was left alone.
- Temporary helper scripts and logs were written to the session scratch folder, outside the repository.

## Not verified

- Anything in production: which migrations are applied, which functions are deployed, live settings and secrets.
- Findings A to I were not executed against the database.
- Screens, phones and real WhatsApp delivery.
- Whether the Assist WhatsApp draft can reach the wrong phone: `agent_hub_assist_turn` picks the identity through `channel_bindings` with an `or` condition. This needs a test.
- Live model evals, costs and the workspace of the API key.
- Scenarios not listed above (no full `verify:db`, as instructed).
