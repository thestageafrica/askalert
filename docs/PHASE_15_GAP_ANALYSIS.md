# Phase 15 gap analysis: AskAlert Ivy Business Club (Prompts 151 to 158)

"**V**" = verified in code. "**R**" = read only (names or a partial read).

## The two-sides rule (owner, during analysis)

**Import is buyer mode. Export is vendor mode.** It overrides the prompts where they differ:

| Prompt says | Now |
|---|---|
| 151: one page in buyer mode with Import and Export tabs, a segmented control, `?tab=` | **Two pages**: `/app/club/` (Import, buyer mode) and `/vendor/club/` (Export, vendor mode). No tab control for members |
| 151: Export interest from "a buyer sourcing from Nigeria, or a Nigerian producer" | Producers and exporters only, from vendor mode. A sourcing buyer is not an exporter member (**open question**) |
| 156: one "Ivy Club Member" level | A level per side; only Import can earn it today (Export ships nothing) |
| 151: one club settings page | One admin **Club** area with Import and Export tabs, same filters and layout |

Every club function takes the side from the page and refuses the other: import functions never read a vendor wallet or
plan, export functions never a buyer one. The prompts define **no membership fee or paid benefit**, so joining is free.
A super admin may set a joining fee per side (default 0); it is spent from **that mode's** Phase 14 wallet and shows in
that mode's usage. There is no second wallet.

## What exists

**V** (search of `apps`, `packages`, `supabase`, `tools/verify`): nothing named club, ivy, membership, pre-order or
export interest. The earlier Prompt 49 left no code. Reusable:

| Piece | Where (V unless marked) |
|---|---|
| Invoice-first checkout | `create_payment_invoice`, `payments`, `initiate-payment`, `/checkout/` |
| Confirmation dispatch | `service_confirm_payment_verified` (an unknown purpose would be booked as a job payment) |
| Refunds | `refunds` rows in `processing` appear in `admin_refund_queue`; a person sends them (`admin_claim_refund_send`); no booking is needed (**R** for the ledger labels) |
| Wallets, usage | Phase 14: `credit_ledger_apply`, `get_usage_history` |
| Switches | `feature_switches`, `feature_on`, admin Features panel |
| Notices | `notify(user, mode, event_key, params, link, dedupe)` with `notification_templates` |
| Staff reads | `staff_read_record`, `audit_log` |
| Roles | five, `docs/ADMIN_ROLES.md` |

## Prompt by prompt

| Prompt | Asks | Missing | Conflicts and decisions |
|---|---|---|---|
| 151 | Club shell, Export page, early interest, allowlist, editable Export text | all of it | Two pages (above). "Flag admin-togglable" = switch `club_enabled` (off) plus a tester list. Off: no menu item and the page says it is not available (static export: there is no server "not found"). The FAQ must not ask "Is payment protected?" (banned wording): it asks "When do I pay?" |
| 152 | Products, suppliers, batches, states, price card, cost sheets, demo batch | all of it | One SQL price function (no second copy in the browser). Members see unit price, VAT and the total, never cost or margin. **VAT:** today's rule, VAT on AskAlert's fee line only; VAT on the goods themselves needs your accountant. The exchange rate is typed by an admin with a source; nothing is fetched. No photo uploads: image address only |
| 153 | Interest, counts, notify me, product requests, business profile | all of it | The verified phone is the account's own. "Highest price I would pay" goes to AskAlert only: no vendor or other member sees it. No photo on a product request. Counts hidden unless an admin turns them on |
| 154 | Gate, window, reservation, atomic lock, under-target rules | all of it | Same checkout. **Money is sandbox only in the database**: a club invoice is refused unless `club_payments` is on **and** the payment provider is in sandbox. Opening real pre-orders therefore needs a code change after your lawyer's review. Late or surplus payments get an **approved refund in the refund queue**; a person sends it, as for every refund today |
| 155 | Club ledger, automatic refunds, queue, evidence pack, credit notes | all of it | "Automatic" = created automatically, **sent by super admin or finance**. The existing refund queue is the queue. No daily Flutterwave reconciliation (needs live calls): the batch view compares the ledger with payment rows. Evidence pack is a data view an admin can print |
| 156 | Tracking, pickup code, claims, invoices, member level | all of it | No WhatsApp templates are sent (they need Meta approval): in-app and push notices only. No photo on milestones or claims. Invoices are today's payment receipts plus business name |
| 157 | Reference rate, reprice, dollar payment and conversion | all of it | **Dollar payment and conversion are not built**: `payments.currency` allows only NGN, the provider's dollar features are unconfirmed (live), and the lawyer's and bank's views are a precondition. Rate history and repricing unpaid prices are built |
| 158 | Metrics, legal drafts, pilot attestation | all of it | Metrics from the club tables. Drafts go to `docs/`. Attestation says what was run in tests; no screenshots |

Nothing here depends on Assist or Autopilot.

## Stop conditions

None triggered: one checkout; no commission or vendor fee change; no prize, lottery or cash reward; no ceiling or
contact detail shown to anyone new; no live call needed. The legal question (pre-order terms) is kept from mattering
by the sandbox lock and the switches, so no decision is needed to build.

## Migrations, screens, scenarios

| Prompt | Migration | Scenario | Screens |
|---|---|---|---|
| 151 | 360 | 385 | `/app/club/`, `/vendor/club/`, admin Club |
| 152 | 361 | 386 | admin Club: products and batches |
| 153 | 362 | 387 | `/app/club/`: interest, requests |
| 154 | 363 | 388 | `/app/club/`: pay |
| 155 | 364 | 389 | admin Club: batch money |
| 156 | 365 | 390 | tracking, pickup, claims |
| 157 | 366 | 391 | admin Club: rate |
| 158 | 367 | 392 | admin Club: metrics |
| sides | — | 393 | the mode-separation proof |

**Risks:** AskAlert as seller holds customers' money until goods land (not a problem while sandbox); the ledger
accounts were designed for services, so club money is tracked in its own batch ledger; admin screens are plain.

## Where a club purchase or benefit must appear

| Place | Club order (card) | Joining fee (wallet) |
|---|---|---|
| Receipt | today's receipt, "Ivy Club order" | usage history of that mode |
| Notices | paid, window, lock, refund, milestones | joined |
| Admin payment details | `admin_payment_page` | not a payment |
| Fees report | processor fee row, as Phase 14 purchases | not applicable |
| Refunds | refund queue | admin credit grant |
| Reports | club metrics and batch ledger | usage history |

## Questions for you (default used)

| Question | Default |
|---|---|
| Is there a membership fee or tiers? | free; fee setting per side at 0; one level "Ivy Club Member" |
| Who can join? | anyone signed in, when the switch is on (or on the tester list); Export needs a vendor profile |
| May a buyer abroad register interest in buying Nigerian goods? | not collected; it would belong to buyer mode |
| Priority hours, window, under-target rule | 12 h, 72 h, decided by an admin each time |
| AskAlert's fee on a batch | typed per batch in the cost sheet |
| VAT on goods | only on AskAlert's fee, until your accountant says otherwise |
| Refund reserve percentage | 10 |

## Built (Part B)

| Prompt | Migration | Scenario that shows it | Not built |
|---|---|---|---|
| 151 | 360 | 385, 393 | nothing |
| 152 | 361 | 386 | photo upload; changing a supplier, product or batch means typing its ID and all its fields again |
| 153 | 362 | 386 | photo on a request |
| 154 | 363 | 388 | real money (sandbox lock); a scheduled job that closes a window on its own |
| 155 | 364 | 388 | daily Flutterwave reconciliation |
| 156 | 365 | 390 | WhatsApp templates; photos |
| 157 | 366 | 390 | dollar payment and conversion |
| 158 | 367 | 390 | screenshots |

Scenarios 387, 389, 391 and 392 in the table above were folded into 386, 388 and 390.

**Pilot attestation:** what was run is the scenarios above against a local database. No browser walk-through, no
screenshot, no live or sandbox payment call and no message send was made.
