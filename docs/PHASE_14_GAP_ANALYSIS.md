# Phase 14 gap analysis (Prompts 147, 148, 149, 150, 167)

Source: `AskAlert-Prompts-Phase 12.md` (the task named it `Phase_12`; it is the only file holding these prompts).
"**V**" = verified by reading the function, table or component named. "**R**" = read only: inferred from names or
a partial read, not traced end to end. Nothing here was run against a live service.

## Found while reading: fix first

**V** `sandbox_complete_plan_purchase(kind, mode)` can be executed by any signed-in user and checks no sandbox
setting. One call grants a ₦1,000 credit balance or a 30-day Starter plan with no payment, as often as wanted
(migration `20261211000189` keeps the grant to `authenticated`). The web only calls it when
`NEXT_PUBLIC_DEV_SANDBOX_CHECKOUT` is set, but the function is reachable without the web.
**Decision:** migration 350 makes it refuse unless a super admin has switched `sandbox_purchases_enabled` on
(default off) **and** the payment provider is in sandbox. Existing balances are not touched.

## Prompt 147: separate plans and wallets per mode

**Asks:** a plan and a credit wallet per mode (buyer, vendor), every record stamped with its mode, the server
(not the client) deciding the active mode, wrong-mode spending refused, migration of old balances, per-mode
screens, admin view and adjustment tool.

**Exists (V):** `subscriptions.mode`; `credit_wallets` keyed by (user_id, mode); `credit_ledger.mode`;
`entitlement_consumptions.mode`; `ensure_plan_assignment`, `ensure_credit_wallet`, `get_my_plan_state(mode)`,
`consume_entitlement(user, mode, action, ...)`; `plans.audience`; `create_payment_invoice(purpose, refs, mode)`
refuses a plan in the wrong mode and stores the mode in `payments.meta`; `service_confirm_plan_payment` credits
that mode's wallet once (key `credit_topup:<payment>`); earned lead alerts are `earn` rows in the vendor wallet.
**Partly:** admin has plan and credit grant/revoke (`usage-admin-view.tsx`, `user-detail.tsx`) (**R**); web
`PlanView` and `CreditsView` take a mode.
**Missing (V):** nothing stops a buyer action being run in vendor mode (`consume_entitlement` takes whatever mode
it is given, and a zero vendor limit then falls through to spending vendor credits); no ledger list per wallet for
staff; no compact two-balance display.

**Out of date / conflicts:** step 4 (migrate old wallets) was done by Prompt 97; there is nothing to migrate.
"Mode comes from the server session": there is no server-side session mode; the app's mode is a screen choice.
Vendor Pro has no purchase button on the web (**V**: `PurchaseKind` is only Starter or credit pack).

**Decisions:** keep the tables. The mode stays the screen's mode; the server refuses an action that does not
belong to the mode, and refuses vendor mode to someone with no vendor profile. No Vendor Pro purchase button is
added. Both balances shown in the account screen.

## Prompt 148: credit packs

**Asks:** four editable packs per mode (₦500, ₦1,000, ₦3,000, ₦5,000), a picker with VAT note, invoice-first
checkout, processor-fee economics, low-balance nudges.

**Exists (V):** one pack, `app_settings.credit_pack_minor` (₦1,000), bought through `create_payment_invoice` →
`/checkout/` → Flutterwave → `service_confirm_plan_payment`; VAT added by `rate_settings`; ledger group
`write_plan_payment_ledger_group` (VAT at sale or at use); processing-fee settings include `credit_topup`;
`admin_vat_report` labels credits and plans.
**Missing (V):** packs, pack choice, per-mode packs, disable by id. `write_plan_payment_ledger_group` records no
processor fee, so **plan and credit purchases are missing from the Fees report**.

**Out of date / conflicts:** the prompt assumes "1 credit per naira". **V:** the stored unit is **kobo**: a
₦1,000 pack credits 100,000 units, the screen shows the balance as naira, and costs are in the same unit (a
request costs 100 = ₦1, a relay message 5). "About 10 Assist suggestions" lines would read "about 10,000" for
₦1,000. Changing the unit would change testers' balances and prices.

**Decisions:** keep the unit and the cost table. A pack is (price, bonus); it credits price + bonus and the screen
says naira. Switch `credit_packs_enabled` (default off): off, today's single top-up is unchanged. Price, credits
and VAT are computed on the server from the pack id, never from the browser. Record the processor fee for
purchases. "Report the real sandbox fee" needs a live call: **not done**. Custom amount: not built.
Spend confirmation before using credits: not built (it would change how spending works today).

## Prompt 149: usage and billing history (data)

**Asks:** one read model per user and mode, preset and custom ranges in Lagos time, summary with meters, backfill,
reconciliation, paging and CSV.

**Exists (V):** `credit_ledger`, `usage_events` (with mode), `subscriptions`, `payments`, `usage_count_for_meter`,
`get_my_plan_state`; admin `admin_list_usage_events`.
**Missing:** `get_usage_history`, `get_usage_summary`, ranges, export, reconciliation.

**Out of date / conflicts:** "refunded/expired" credit rows do not happen today (no credit refund path, no
expiry). Backfill is unnecessary: the history can be read from the existing rows. Old rows have no naira snapshot;
because the unit is kobo the credit amount is the value.

**Decisions:** a read-only function over the existing tables, no new copy of the data. A user reads only their own
rows. Descriptions are template keys plus ids. CSV is built in the browser from the same function's rows (static
export; no server stream). A reconciliation function reports wallets whose ledger does not add up.

## Prompt 167: chat photos and assistant photo reading (before 150)

**Asks:** switches, limits, safe upload, scanning, WhatsApp media, no number leakage, retention, assistant photo
reading with consent, cost and history rows.

**Exists (V):** `chat_attachments`, private bucket `chat-media` (5 MB, JPEG/PNG/WebP), `chat_start_photo`
(rate limits, participant check), `chat_submit_photo`, scan job `scan_case_photo`, `chat_attachment_visible`
(others see only clean files; staff reads recorded), web composer and `admin-chat-photos.tsx`. The browser redraws
the picture on a canvas, which drops location data (**V**, client only). WhatsApp image download exists behind
`WHATSAPP_MEDIA_DOWNLOAD` (off) with a **stub** virus scan (**V**), 30-day retention in `message_media`.
**Missing:** admin switches, server-side type and metadata checks, retention for chat photos, delete own photo,
photo reading.

**Out of date / conflicts:** 90-day retention in the prompt; the house rule is **30 days unless a claim is open**.
The sender text must be "Being checked". Server re-encoding, thumbnails and HEIC conversion need an image library
(a new dependency, which needs the owner's yes). The OCR leakage check can only run when reading is allowed.

**Decisions:** photo attach is already live, so its switches default **on**; reading defaults **off**. Retention 30
days after upload, not while a claim is open, behind a switch that starts off (it deletes files). The server checks the file's first bytes and strips
metadata from JPEG without a new library; no HEIC conversion, no server re-encode. Photo reading is **not built** (changed during
Part B): it needs consent and provider wording from a lawyer first, so no switch pretends to offer it. WhatsApp media download stays off until it has a real
scanner.

## Prompt 150: usage screens

**Asks:** `/app/usage` and `/vendor/usage` with plan, balance, meters, range chips, chart and list.
**Exists (V):** plan and credits screens; no usage screen.
**Conflicts:** "Autopilot sessions" meter shows a parked feature.
**Decisions:** build both on the 149 functions behind `usage_history_enabled` (default off); leave out the
Autopilot meter; chart drawn with plain elements, no library.

## Where a new purchase must appear

| Place | Today for a plan or credit purchase | Change |
|---|---|---|
| Buyer receipt and invoice | **V** `get_payment_receipt`, invoices view labels "Credit top-up" | pack name on the line |
| Buyer and vendor notices | **V** sent by `service_confirm_plan_payment` | none |
| Admin payment details page | **R** `admin_payment_page` handles a payment with no booking | covered by a scenario |
| Fees report | **V** missing: no processor fee row | record it (migration 351) |
| VAT report | **V** included | none |
| Provider settlements | **V** built from payouts, so purchases never appear | not changed: no vendor is paid. Money-in matching for purchases is an open item |
| Refunds | **V** refunds are for bookings only | no in-app refund of credits; open question |
| Admin usage and user pages | grants and revokes | ledger per wallet |

## Migrations, functions, screens, scenarios

| # | Migration | Scenario |
|---|---|---|
| 350 | sandbox purchase locked; wrong-mode actions refused | 380 |
| 351 | `credit_packs`, pack purchase, processor fee for purchases | 381 |
| 352 | `get_usage_history`, `get_usage_summary`, `admin_wallet_mismatches` | 382 |
| 353 | chat photo switches, retention, delete | 383 |

Screens: web plan and credits (pack picker), account (two balances), usage (buyer and vendor), chat composer and
photo states; admin packs, switches, wallet ledger.

**Risks:** the unit of a credit (above); the sandbox hole may already have been used (check `credit_ledger` for
reason "Sandbox credit pack" and `subscriptions` without a paid payment); changing the wrong-mode behaviour could
refuse a caller that passes the wrong mode today.

**Assist / Autopilot:** Assist suggestion and Autopilot session costs exist in the cost table. Nothing here
enables either.

## Open questions for the owner (default used)

| Question | Default | Why |
|---|---|---|
| What is a credit worth? | 1 unit = 1 kobo, as today; screens show naira | changes nobody's balance |
| Are today's action costs (₦1 a request) intended? | unchanged | pricing is yours |
| Do credits expire? | no | expiry needs terms first |
| Are credit purchases refundable? | not in the app; support decides | needs legal wording |
| Bonus credits on larger packs? | 0 | no promise made |
| Show a confirmation before spending credits? | unchanged behaviour | separate change |
| Photo reading price per photo and monthly cap | 2,000 (₦20), 20 a month, ₦5,000 a day platform cap | off anyway until set |
| May a photo go to the AI provider? | no, until you switch reading on after legal wording | privacy |

Money and privacy wording for the lawyer goes to `docs/LEGAL_WORDING_NEEDED.md`. Published Privacy and Terms pages
are not edited.
