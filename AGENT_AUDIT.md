# Agent and Claude API audit (Prompt 138)

Date: 2026-12-17. Read-only: no code was changed. No secret was found or printed.

**Since this audit (later the same day):** it is a snapshot from before the work on Prompts 139 to 143. In particular, the `AGENT_AUTOPILOT_ENABLED` flag it reports as missing is added by migration 66 (default off, and `agent-turn` refuses Autopilot while it is off). Check the code before acting on any other row.

**Scope and honesty note.** This is a code-reading audit. I read the two Claude call sites in full, the agent package layout, and the signatures and key parts of the p85, p86, p102 and p103 migrations. I did not read every line of the large SQL functions (`agent_hub_assist_turn`, `agent_hub_autopilot_turn`, `negotiation_propose_counter`). Rows marked "check" need a second look. **Step 7 (10 live calls per role, 2,000 naira cap) was NOT run**: no `ANTHROPIC_API_KEY` is available in this environment, and I will not print or handle the key. The cost table below is therefore empty.

## 1. Where Claude is called

| # | Function | Role | Model and where set | Timeout / retries | Max tokens | Key |
|---|---|---|---|---|---|---|
| 1 | `supabase/functions/agent-turn/index.ts` (Anthropic SDK 0.52) | buyer concierge, vendor liaison, assist, negotiator (one function, role from the request body) | `AGENT_ROUTINE_MODEL` (default `claude-haiku-4-5-20251001`) or `AGENT_HARD_MODEL` (default `claude-sonnet-4-5-20250929`) for `hard_negotiation` and `ranking`; env vars with hard-coded defaults | SDK defaults only (no explicit timeout, SDK retries); no backoff or `retry-after` handling of its own | 1024 | `ANTHROPIC_API_KEY`, Edge Function secret |
| 2 | `supabase/functions/process-jobs/claude-client.ts` (raw `fetch`) | free-text interpreter for messy WhatsApp intake | `AGENT_ROUTINE_MODEL`, default Haiku 4.5 | **None**: no timeout, no retry; returns null on any failure | 512 | same secret |
| 3 | `packages/agent` (`run-turn.ts`) | full tool-using turn | model tiers from `DEFAULT_AGENT_MODEL_CONFIG` (`types.ts`), same two old model ids | takes an injected `LlmClient` | n/a | **No Anthropic client exists in the package, and nothing outside the package calls `runAgentTurn`.** |

Findings:
- **Two different clients, not one module.** The doc (Prompt 139) requires a single client module. Today: one SDK client, one raw-`fetch` client, and one interface with no implementation.
- **Models are hard-coded** in three places (two default strings in the functions, one in `types.ts`) and are the 4.5 generation. There is no `agent_models` table.
- **The key never reaches a browser.** It is read only inside Edge Functions. `agent-turn` is callable from a browser with a signed-in user's JWT (CORS is `*`), so the endpoint is browser-reachable but the key is not. `.env.example` files hold only a commented placeholder.
- **Nothing in the repo calls `agent-turn`.** I found no caller in `apps`, `packages` or other functions; migration p102 mentions it only in a comment. The Claude path for Assist and Autopilot is therefore **unreachable from the product today** (check: it could be invoked by an external cron or by hand).
- **`process-jobs` free-text is the only live Claude use.** It runs only when the rules parser is unsure (`process-job.ts` ~line 598).

## 2. Modes

- **Stored:** `requests.need_payload->>'involvement'`, one of `match | relay | assist | autopilot`, default `assist` (p81 migration, validated in SQL). Note: the **default is `assist`, but the doc says Match is the default.**
- **Autopilot state:** `autopilot_runs` table (p103) with `ceiling_minor`, target, priorities, max rounds; `buyer_confirm_autopilot`, `buyer_autopilot_control` (pause, stop, take over), `admin_autopilot_takeover`.
- **Who can change it:** buyer RPCs; admin take-over RPC. Plan gating lives in `packages/agent/src/modes.ts` (`resolveAgentMode`), which is **not called from anywhere**, so gating is enforced only by the SQL budget functions (check).
- **What each mode really does today:** Match works. Relay: moderation goes through the `agent_moderate_relay` RPC (rules and regex, no Claude). Assist: `agent_hub_assist_turn` builds a rule-based draft unless a Claude draft is passed in (it is not, because nothing calls `agent-turn`). Autopilot: `agent_hub_autopilot_turn` and the negotiation functions run on rules.

## 3. Components

| Component | Status |
|---|---|
| Tool layer (`tools.ts`, `tool-handlers.ts`) | Built, unit-tested in the package; **not wired** to any Claude call |
| Policy engine / negotiation state machine (`negotiation_*` SQL, p86) | Built; ceiling check in SQL (`above_ceiling`); **works on `budget_max_minor`, not the all-in total** |
| Deal record (`deals`) | Built (p86) |
| `agent_suggestions` | Built (p102): one pending draft per conversation, others cancelled |
| Send gate | Exists in the platform; agent drafts go through `conversation_send` (check that Assist and Autopilot sends use the WhatsApp send gate) |
| Kill switch | **Global and per-conversation only** (`app_settings` key `agent.kill_switch`). No per-mode, per-role or per-request switch |
| Budgets | `consume_entitlement` with `ai_call`, `assist_suggestion`; autopilot cost estimate (p103). In `agent-turn` the metering runs **only when a user JWT is present**; service or cron calls skip it |
| `usage_events` | Written for some agent actions (p85 lines ~166, 177) with an estimated cost; **no per-call record with model, input, output and cached tokens, latency and cost in kobo** |
| Circuit breaker | Built, **global (not per role)**; threshold 3 failures, 15-minute cooldown, in `app_settings`; no half-open probe |
| Evals | `packages/agent/src/evals`: a generated list of at least 80 **deterministic vendor-message scenarios**, no live model, no prompt versioning, no model comparison |
| Admin Agent page | Exists (`apps/admin/src/app/agent`): decisions list and kill switch. No cost view, no model or price tables, no per-mode switches, no flag queue (check the page for details) |
| Prompt registry / versions | Missing |
| `agent_models`, price table, spend caps (user, mission, day), 80% alerts | Missing |
| `AGENT_AUTOPILOT_ENABLED` flag | **Missing**: no occurrence anywhere in the repo |

## 4. Mocks and fake paths reachable in production

- The eval runner is deterministic and not in a production route. I did not find a recorded-response path reachable from a production route in the agent code. `scripts/mock-guard.mjs` only scans **`apps/web`** production routes for banned mock imports; it does not cover Edge Functions or `packages/agent`. Run `pnpm mock-guard` for the current result (not run for this audit).
- `agent-turn` returns rules-based results (`model: 'rules'`) when the key is missing or the circuit is open. That is a designed fallback, not a mock.

## 5. Data check: what goes into Claude prompts

**agent-turn** (the system prompt is built from the request body, which the caller controls):
- `summary`, `categoryName`, `categorySlug`, `areaSlug`, `publicBudgetHint`, `extraRules[]`, `negotiationHints[]`, and the full `messages[]` (buyer and vendor text).
- **Risk:** these fields are passed straight from the request. A signed-in buyer, or any caller with a service key, can put arbitrary text there, including a ceiling or contact details, and nothing in the function strips or checks them. The ceiling is not read by this function, so a leak depends entirely on the caller. The function does not mask phone numbers, emails or account numbers in `messages` before sending, does not replace names with aliases, and does not scan the output for numbers, URLs or contact details.
- The only vendor-injection defence is one regex for "ignore previous instructions"; vendor text is labelled "untrusted" in the prompt.
- Everything above leaves our systems for Anthropic. The vendor message and buyer messages may contain names and contact details because nothing is masked first.

**process-jobs free-text:** the raw WhatsApp text of the user goes to Claude unmasked (it may include names, numbers, addresses).

**Confirmed absent from any prompt:** I found no place that adds `ceiling_minor` or `budget_max_minor` to a prompt. The SQL ceiling comparison happens in the database. I did not verify the p102 `agent_hub_assist_turn` prompt text in full (check).

## 6. Conflicts with decisions made since

| Decision | Current state |
|---|---|
| Ceiling and counters on the all-in total (price, VAT, fees) | **Conflict.** `negotiation_propose_counter` compares the counter with `budget_max_minor` and does no VAT conversion; I found no `vat` or `all_in` in the p86 or p103 migrations |
| Inspection fee not negotiable, with a minimum | Not found in the negotiation functions (check) |
| Match is the default mode | **Conflict.** Default is `assist` in the request payload |
| Prices exclude VAT, invoice-first checkout | Deal-to-booking path (`negotiation_agree_deal`, `autopilot_present_shortlist`) predates this; whether it goes through invoice-first checkout needs a check |
| Notification entitlements, send gate | Drafts go through `conversation_send`; needs a check that the gate and `usage_event` apply |
| Copy-lint (no escrow, hold) | No banned words found in the p102 and p103 SQL text I searched |
| Flutterwave direct split | Not touched by the agent code |

## 7. Live sample calls and cost

**Not run** (see the note at the top). To run it I need an `ANTHROPIC_API_KEY` set as an environment variable for the session or a test Supabase secret, plus your go-ahead for the 2,000 naira cap. Per-role token and cost table: empty.

## 8. Ranked gap list

| # | Gap | Effort | Fixed by |
|---|---|---|---|
| 1 | Ceiling and counters ignore VAT and fees (all-in total) | M | 143 |
| 2 | No single, hardened Claude client: two clients, no explicit timeout or retries on one, nothing in the package | M | 139 |
| 3 | Model names hard-coded and old; no `agent_models` or price table | S | 139 |
| 4 | Prompt context not allow-listed or masked; caller-controlled free text in the system prompt; no output guards (numbers, URLs, contact details) | M | 139 |
| 5 | No per-call usage record with tokens and cost in kobo; no caps or 80% alerts | M | 139, 145 |
| 6 | Kill switch only global and per conversation; breaker not per role | S | 139, 145 |
| 7 | `agent-turn` not called by anything; Assist drafts and Autopilot phrasing never use Claude | M | 142, 143 |
| 8 | No `AGENT_AUTOPILOT_ENABLED` flag or allowlist | S | 143 |
| 9 | Evals are deterministic only; no 120-scenario set, versioning or live mode | M | 140 |
| 10 | Default mode is Assist, not Match | S | 144 |
| 11 | `resolveAgentMode` gating not used by the product | S | 144 |
| 12 | Admin Agent page lacks cost, models, switches and flag queue | M | 145 |
| 13 | Relay masking is regex only and unmetered; freeze-on-dispute and read-only-after-cancel not verified | M | 141 |
| 14 | Free-text WhatsApp interpreter sends raw user text to Claude without masking or timeout | S | 139 |
| 15 | Live cost per role not measured | S | re-run 138 step 7 |

## Which modes work end to end today

- **Match:** works.
- **Relay:** works on rules (masking and routing); Claude is not involved; gaps in item 13.
- **Assist:** works on **rule-based drafts**; the Claude drafting path exists but is not connected.
- **Autopilot:** the rules-based state machine, confirm, pause, take-over and shortlist exist, but it **negotiates against the pre-VAT budget** and has no off switch for the public. It should be treated as "looks finished".
