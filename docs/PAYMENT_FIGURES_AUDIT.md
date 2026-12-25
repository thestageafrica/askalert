# Payment figures audit

Date: 2026-12-25. Read from the code in this repository. No live calls were made. "Today" means before migrations 270 onwards.

## 1. Figures and where they live

| Figure | Where it lives | Admin-editable today | Used by |
|---|---|---|---|
| Collection (provider) fee, local | Not held anywhere. `rate_settings.processor_fee_minor` exists (flat kobo, default 0) but no screen sets it | No | `split_payment` |
| International fee | Nowhere | No | Nothing |
| VAT on provider fees | Nowhere | No | Nothing |
| Who bears the collection fee | `rate_settings.processor_fee_bearer` (default `platform`) | Yes, super admin (Rates & fees) | `split_payment` (only the flat fee above, so no effect at 0) |
| VAT on AskAlert's fee | `rate_settings.vat_enabled`, `vat_pct` 7.5, `prices_include_vat`, `buyer_pays_booking_vat` | Yes, super admin | `split_payment`, `create_payment_invoice`, `create_booking_payment`, `get_booking_payment_summary`, receipts, checkout |
| Staged payment fee | `rate_settings.staged_fee_pct` 1, `staged_fee_min_minor`, `staged_fee_max_minor` | Yes, super admin (sandbox only) | `compute_staged_fee`, staged ledger |
| Commission | `rate_settings.commission_pct` 10; visit fee: `insp_fee_platform_share_pct` 20, `insp_fee_platform_min_minor` | Yes, super admin | `split_payment`, ledger, vendor screens, payouts |
| Minimum commission per payment | Only the visit-fee minimum above | Partly | `split_payment` |
| Minimum and maximum inspection fee | `inspection_fee_tier_limits` (per category or service) | Yes (`admin_set_fee_limit`) | Vendor price entry, choose flow, WhatsApp |
| Inspection fee | Set by each vendor on the quote or rate card, inside the limits | Vendor | Booking invoice, WhatsApp, emails |
| Refund and cancellation windows | `booking_policy_settings.cancel_free_hours`, `late_cancel_refund_pct`, `no_job_price_days`, `job_auto_confirm_hours` | Yes, super admin (Booking rules) | `refund_booking_payment`, `get_refund_rules`, timers |
| Payout fee | `processor_fees` rows of kind `payout`; `rate_settings.payout_fee_bearer` (default `vendor`) | Bearer only | **Nothing calls `record_payout_fee`.** The transfer sends the whole payout |
| Stamp duty | Nowhere | No | Nothing |
| Buyer Starter, Vendor Pro, credit pack prices | `app_settings` `buyer_starter_price_minor`, `vendor_pro_price_minor`, `credit_pack_minor` | **No screen** (database only) | `create_payment_invoice`, plan screens |
| Plan version prices | `plan_versions.price_minor` | Through plan administration | Plan screens |

Messages that carry an amount: the WhatsApp payment message (`packages/whatsapp-inbound/src/booking-inbound.ts`), in-app, push and email notices `payment.confirmed`, `payment.failed`, `payment.refund` (from `service_confirm_plan_payment`, `service_apply_flutterwave_charge`, `service_complete_refund`), and booking event lines (`process-jobs/booking-deliveries.ts`). Screens: web checkout, the payment pop-up, the quote sheet, invoices and receipts, the booking summary.

## 2. Payment purposes and how the amount is built

| Purpose | Created by | Amount sent to Flutterwave today |
|---|---|---|
| `buyer_starter`, `vendor_pro`, `credit_topup` | `create_payment_invoice` | Price setting, plus VAT if VAT is on and prices exclude it |
| `inspection_fee` | `create_booking_payment` or `create_payment_invoice` | Vendor's fee, plus VAT on AskAlert's share when the buyer pays it |
| `inspection_balance` | same | Job price less the visit fee, plus VAT on the remaining commission |
| `service_payment`, `change_order` | same | Stage amount, plus VAT on commission |
| `booking_fee` | `create_payment_invoice` | Booking amount |
| `staged_fee` | Not buyer initiated | Sandbox only |
| `booking`, `job_balance`, `milestone`, `plan` | Older rows | `payments.amount_minor` |

`initiate-payment` sends `payments.amount_minor` in naira, currency from the row, and **no `payment_options`**. Every method switched on in the Flutterwave dashboard is offered. There is no `subaccounts` split and no fee option in the payload.

## 3. The Flutterwave integration

Confirmed from the repository:

* Standard checkout, `POST /v3/payments` with `tx_ref`, `amount`, `currency`, `redirect_url`, `customer`, `meta`, `customizations`.
* Verify by id or by reference. The code reads `status`, `amount`, `currency`, `tx_ref`, `flw_ref`, `id`, `app_fee`, `merchant_fee`, `amount_settled` (`supabase/functions/_shared/flw-verify.ts`).
* `app_fee`, `merchant_fee` and `amount_settled` are stored as evidence (`processor_fee_actuals`, `payments.provider_*`).
* Card country, card type, `payment_type`, `is_local` and `stampduty_charge` are **not read** today.
* There is no settlement sync. Nothing in the repository learns that money has reached the bank.

Not found in the repository, so **the owner must get these from Flutterwave in writing**:

1. Is there a per-charge "customer pays the fee" option for Standard checkout? None is used or documented here.
2. The exact local and international percentages for this account, any cap or flat part (local NGN pricing has had a cap), and whether bank transfer, USSD, Apple Pay and Google Pay differ.
3. Whether `app_fee` already includes VAT, and whether `merchant_fee` is charged to the merchant on top.
4. Whether `amount_settled` is final at verification time, and whether stamp duty is taken out of it.
5. The format of `card.country` in the verify response, and where `is_local` and `stampduty_charge` appear.
6. The `payment_options` values accepted (`card`, `banktransfer`, `ussd`, `applepay`, `googlepay`) and that they restrict the checkout page.
7. The largest single bank transfer (500,000 naira is assumed).
8. Whether the fee is returned when a transaction is refunded, the chargeback fee, and the transfer (payout) fee schedule.
9. A settlements feed (webhook or API) that says when a payment is settled.

## 4. Money-loss map

Sizes use 2% local and 4.8% international, each plus 7.5% VAT on the fee (2.15% and 5.16% of the amount charged).

| Point | Today | Size | Control |
|---|---|---|---|
| Provider fee | AskAlert receives the price less the fee; the vendor's share is computed on the full price | 2.15% local, 5.16% international of every payment, against a 10% commission | Fee line grossed up and paid by the buyer (Part 2) |
| VAT on provider fees | Not modelled | 7.5% of the fee | Inside the gross-up divisor |
| Foreign card priced as local | Every card pays nothing extra | About 3% of the amount | Card class checked after payment; shortfall state (Part 2) |
| Stamp duty | Not recorded | A flat charge per qualifying transaction if Flutterwave passes it on | Recorded when reported and shown in margin. **Not recovered**: amount and incidence unconfirmed |
| Refunds where the provider keeps its fee | Full price refunded | The whole fee on each refund | Processing fee not refunded by default, per reason |
| Refunds with no fee line (existing invoices) | Same | Same | Old invoices keep their figures |
| Chargebacks and their fees | Not recorded | Payment amount plus fee | Chargeback record; counted in margin. Not preventable |
| Failed or returned payouts | Retried with a new reference | A transfer fee per attempt, if Flutterwave charges failures | Unsettled payouts are flagged. Fee **not tracked** |
| Payout fee | Decision is that the vendor bears it, but **no code deducts or records it**, so AskAlert pays it | Flutterwave's transfer fee on every payout | **Open.** Needs the fee schedule and a decision to deduct it at transfer |
| Paying a vendor before the money settles | Payout depends on stage only | The whole payout if the charge fails to settle | Payout waits for settlement (Part 2) |
| Rounding | Half-up per line | Under 1 kobo per line | Fee line is rounded up |
| Double charge (two checkout links paid) | The second success is absorbed silently as already paid | The whole second charge is owed back, and its fee is lost | Detected, admins told, recorded (Part 2) |
| Underpayment or amount mismatch | Refused (`amount_mismatch`); the money stays with the provider, unallocated | Fee on that charge if refunded | Refused as today; visible in payment events |
| Currency mismatch | Refused; all invoices are NGN | As above | As above |
