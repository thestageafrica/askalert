## Phase 6 (Prompts 55–59)

- **55** — implemented (messages transcript, scroll, poll, honest send state). Run checks before 56.
- **56–59** — not started. Order: 56 → 57 → 58 → 59. Stay on **allowlist** until 55–57 pass.

## Prompt 54 (WhatsApp templates) — deployed

- Migration `20260341000001_whatsapp_templates` pushed; `process-jobs` redeployed
- `WHATSAPP_WABA_ID` set (from inbound webhook `entry.id`)
- Registry seeded (`askalert_request_received` + `askalert_vendor_lead` = `submitted`)
- Admin `/templates` + `WHATSAPP_TEMPLATES.md`; quiet hours / routing / Meta sync
- **Next:** wait for Meta **Approved** → admin Templates → **Sync now**
- Stay on **allowlist** — do not switch to `live` yet

## Prompt 53 (WhatsApp E2E capture) — implemented

- Submit → `requests` (`request_source=whatsapp`) + confirmation outbox
- Commands MENU/HELP/RESTART/CANCEL/HUMAN; stale taps; 24h resume; catalog_gaps
- Admin Live WhatsApp `/whatsapp` + RUNBOOK_WHATSAPP.md
- Optional Claude free-text when `ANTHROPIC_API_KEY` set

## Prompt 51–52 — live checks PASSED

- Inbound + Cloud send under allowlist (`whatsapp_outbox.status=sent`)
- Cron auth fixed (`functions_auth_bearer`)

---

Prompt 48 payment sandbox tooling is now complete on our side. Honest status below.

## Payments status (Prompt 48)

### Done
- Flutterwave direct provider (checkout, verify, refund, subaccounts, transfer, balances, FX)
- Escrow layer + gated Flutterwave escrow strategies
- Worker `/flutterwave` + ingest allowlist
- Live sandbox checkout + webhook ingest
- `DIRECT_SPLIT` mapper + sandbox script
- Refund + payout sandbox scripts (`769ca90`, pushed)

### Sandbox API calls blocked by Flutterwave account settings (not code)
- **Refund** → `Insufficient Wallet Balance` on TEST wallet
- **Transfer** → `Please enable IP Whitelisting`

Fix in Flutterwave dashboard:
1. fund/ensure TEST balance (or refund a fresh successful charge)
2. enable IP whitelisting for transfers, then re-run:
   - `node scripts/flutterwave-sandbox-refund.mjs --txn=<id>`
   - `node scripts/flutterwave-sandbox-transfer.mjs`

### Still remaining (product persistence, not provider API)
These are the next payment **product** prompts, not missing Flutterwave client methods:
- `payments` / `payment_events` / `ledger_entries` tables
- verify-before-paid job handler (ingest currently only dedupes/enqueues)
- real admin Payments console (not localStorage draft)
- reconciliation job
- booking checkout wired to live Flutterwave (web still mock)

So: **provider/sandbox layer is done**; **marketplace payment persistence/UI is not**.

---

## Claude API (Prompt 29 is already built)

AskAlert already has:
- `packages/agent`
- `supabase/functions/agent-turn` (uses Anthropic SDK server-side)

### Where to get the key
1. Go to [https://console.anthropic.com](https://console.anthropic.com)
2. Sign up / sign in
3. **API Keys** → **Create Key**
4. Copy `sk-ant-…` once

### Where to put it
Server-only (Supabase secrets), never Cloudflare Pages / browser:

```powershell
pnpm exec supabase secrets set ANTHROPIC_API_KEY=sk-ant-YOUR_KEY --yes
```

Optional model overrides:

```powershell
pnpm exec supabase secrets set AGENT_ROUTINE_MODEL=claude-haiku-4-5-20251001 AGENT_HARD_MODEL=claude-sonnet-4-5-20250929 --yes
```

### How it integrates
1. Browser/app calls your backend (Edge Function `agent-turn`), not Anthropic directly
2. Function reads `ANTHROPIC_API_KEY` from Deno env
3. Runs Claude with AskAlert tools/guardrails
4. Returns the agent reply to the in-app chat

If `ANTHROPIC_API_KEY` is missing, `agent-turn` returns `503 anthropic_not_configured`.

### Cost note
Claude is billed by Anthropic usage. Keep the key in Supabase secrets only, and keep entitlement/budget checks from Prompt 18 in front of live calls.









Here is a detailed map of where you are and what to do next, in order.

---

## Where you are right now

| Step | Status |
| --- | --- |
| Prompt 51 — inbound WhatsApp | Done |
| Prompt 52 — real send (allowlist) | Done |
| Prompt 53 — full capture → request in DB | Done for the main path (`WA-99YVPZ`) |
| Prompt 54 — templates / outbound outside 24h | **Deployed** — wait Meta Approved, then Sync |
| Switch to `live` (anyone can get replies) | **Do not do this yet** |

You are still in **allowlist** mode: AskAlert only *sends* replies to your test number(s). That is correct.

---

## Part A — Finish Prompt 53 checks (today, ~15–20 min)

You already did the big one (full request + Supabase). Do these remaining checks so Prompt 53 is fully signed off.

### A1. Stale button (“expired”)

1. On WhatsApp, message AskAlert and start a **new** flow (send `RESTART` if needed).
2. When you get a list/buttons (e.g. categories), **do not tap yet**.
3. Send a normal text instead, e.g. `Need catering in Lekki`, so the bot moves on and sends a **new** question.
4. Scroll up and tap an **old** button/list row from the earlier message.
5. **Expect:** a reply like “That option has expired…” and the **current** question again.

### A2. HUMAN handoff

1. In the same chat, send exactly: `HUMAN`
2. **Expect:** a message that a person will take over / bot is paused.
3. Send another normal message like `Need a photographer`.
4. **Expect:** **no** bot capture reply (bot should stay quiet).
5. In Admin → sidebar **WhatsApp** → **Live WhatsApp** (`/whatsapp`): thread should show **human**.
6. In Supabase:

```sql
select action, created_at
from whatsapp_admin_actions
order by created_at desc
limit 5;
```

You should see `human_requested` / take-over style actions.

7. To resume the bot later: in Live WhatsApp click **Resume bot**, or send `RESTART` after you’ve finished testing HUMAN.

### A3. Catalog gap (made-up service)

1. Send `RESTART`, then something nonsense like:  
   `I need a snow-cannon fogger for a wedding in Lekki`
2. In Supabase:

```sql
select term, hit_count, last_seen_at
from catalog_gaps
order by last_seen_at desc
limit 10;
```

You should see a row for that unmatched term (or similar).

### A4. Non-allowlisted number (if you have a second phone)

1. From a **different** WhatsApp number (not in `WHATSAPP_ALLOWLIST`), message AskAlert.
2. **Expect:** no reply on that phone.
3. In Supabase, outbox for that identity should be `skipped` (or not `sent`).

If you only have one phone, skip A4 for now.

---

## Part B — What you do next (Meta, not Cursor yet)

Prompt 54 needs **message templates** approved by Meta. Approval can take hours or days, so start this **now**, before/while we build Prompt 54 in code.

### Why templates?

Inside 24 hours of the user messaging you, AskAlert can send free-form replies (what you have today).  
**Outside** that window, or for business-started messages (e.g. vendor leads), Meta **requires** an approved template.

### B1. Open WhatsApp Manager

1. Go to [https://business.facebook.com](https://business.facebook.com)
2. Open your AskAlert Business portfolio
3. Go to **WhatsApp Manager** → your WABA → **Message templates** (sometimes under **Account tools** → **Message templates**)

### B2. Create the first two templates (do these first)

Use category **Utility** (not Marketing). Language **English (EN)** or **English (UK)** — pick one and stay consistent (Nigeria often uses `en`).

#### Template 1 — `askalert_request_received`

| Field | Value |
| --- | --- |
| Name | `askalert_request_received` |
| Category | **Utility** |
| Body | `Hi {{1}}, we have received your request {{2}} for {{3}} in {{4}}. We are contacting vendors now and will update you here.` |
| Sample {{1}} | `Ada` |
| Sample {{2}} | `WA-99YVPZ` |
| Sample {{3}} | `catering` |
| Sample {{4}} | `Lekki Phase 1` |
| Button | URL — “View request” → `https://www.askalert.com/app/requests` (or with a dynamic suffix if Meta asks for one) |

#### Template 2 — `askalert_vendor_lead`

| Field | Value |
| --- | --- |
| Name | `askalert_vendor_lead` |
| Category | **Utility** |
| Body | `New lead {{1}}: {{2}} for {{3}} in {{4}} on {{5}}. Reply below to respond.` |
| Samples | `LEAD-100` / `catering` / `250 guests` / `Lekki Phase 1` / `20 Dec` |
| Buttons | Quick reply: `Quote`, `Use my rate card`, `Decline` |

### B3. Submit and wait

1. Click **Submit** for each template.
2. Status will go to **Pending** / **In review**.
3. Do **not** wait for approval before asking me to implement Prompt 54 in code — we can build the registry while Meta reviews.
4. When approved, status becomes **Approved** / **Active**.

### B4. Also create later (same Utility rules)

After the first two are submitted, add these when you have time:

- `askalert_quotes_ready`
- `askalert_vendor_lead_reminder`
- `askalert_booking_confirmed`
- `askalert_payment_update`
- `askalert_job_reminder`
- `askalert_claim_update`
- `askalert_signin_link`

Exact wording is in the prompt pack under Prompt 54. Tip: no “discount / sale / free gift / limited time” words, or Meta may reject them as marketing.

---

## Part C — Prompt 54 in code (done)

Prompt 54 is **deployed**. When Meta marks both templates **Approved**:

1. Open admin **Templates** → **Sync now** (or `POST …/process-jobs?sync_templates=1` with service-role)
2. Confirm `askalert_request_received` and `askalert_vendor_lead` show **approved**
3. Run Prompt 54 checks (template send when the 24h window is closed, quiet-hours deferral, etc.)

---

## Part D — What you must not do yet

Do **not** run:

```powershell
# DO NOT run yet
WHATSAPP_REPLY_MODE=live
```

Only move to `live` after:

- Prompt 53 leftover checks (Part A) feel good  
- Prompt 54 templates are approved and syncing  
- Live WhatsApp health looks clean for a few days on allowlist  

---

## Simple “what should I do next?”

1. **Meta:** wait until `askalert_request_received` + `askalert_vendor_lead` are **Approved** (not just In review).  
2. **Admin:** Templates → **Sync now**.  
3. **Optional WhatsApp:** finish Prompt 53 leftover checks (A1 stale tap, A2 HUMAN).  
4. Stay on **allowlist** — do not go `live` yet.

If you want, I can walk you through Meta template screens click-by-click while you have WhatsApp Manager open (you describe what you see, I tell you the next click).









Prompt 54 is live on production.

- Migration `whatsapp_templates` applied  
- `process-jobs` redeployed (template routing + sync)  
- `WHATSAPP_WABA_ID` set  
- Registry seeded — `askalert_request_received` and `askalert_vendor_lead` are `submitted`

**Your next step:** when Meta marks both templates **Approved**, open admin **Templates** → **Sync now**. Stay on allowlist; do not switch to `live`.



























I ran the SQL and the Edge Function for real, and the check found a bug that every earlier test had missed. It's fixed, and the check now passes in full. Nothing is deployed, pushed or committed.

**What I set up**
- `pnpm verify:db` starts a throwaway Postgres on this machine, replays all 48 migrations in order, and runs 51 scenarios. It needs no Docker.
- The Edge Function runs as the real `index.ts` under Deno, against the real database and a fake Bytid, so the function's real calls hit the real SQL.
- I installed an embedded Postgres, `pg` and Deno inside `tools/verify` only. Nothing was added to your app's `package.json` dependencies, and there are two new root scripts. Deno also type-checks the function cleanly.

**The bug it found**
- When anything was missing, `vendor_requirements_met` crashed with "malformed array literal" instead of returning `incomplete:…`.
- This is Postgres behavior. Appending a bare text literal to an array makes Postgres read it as an array.
- It was in two functions, `vendor_requirements_met` in `0361` and `vendor_profile_missing_fields` in `0358`.
- The gate still refused vendors, but nobody would have been told why.
- I fixed both with `::text` casts, and a new test stops it coming back.

**Results**
- All 48 migrations apply, and 51 of 51 scenarios pass.
- The scenarios cover the submit gate with the switch on and off, the retry-once-then-admin flow, and the case where the switch is turned off after a vendor finished.
- They also cover who may call what, the ID number never reaching logs or audit rows, and a vendor being unable to touch another vendor's check.
- The TypeScript tests also pass: 215 in the db package, and the web verification file.

**Two things for you to know**
1. I fixed `0358` in place. If it was already pushed to your live database, the fix wouldn't reach it, so please tell me and I'll add a patch migration.
2. Migration `20260331000001` can't run on a brand new empty database. It needs the Lagos area row that only `seed.sql` creates. Your live project is fine. The check adds that row first, and I noted the gap in `DEPLOY.md`.

**Still not covered:** a real sign-in through the wizard in a browser, and one run against your Bytid sandbox key. I can do the browser walk-through once you have a Supabase project to sign in against.

**Carried to Prompt 75.** I added a "Check before you push (required)" section to `DEPLOY.md`. I also added an always-on rule, `.cursor/rules/pre-deploy-verification.mdc`. It says to rerun this check, and show the result, before any push or deploy. Each new migration also needs its own scenario.

I also found an old Postgres from Nov 29 running on your machine. It isn't mine, so I left it alone. I stopped my own test processes and cleaned up their temp folders.