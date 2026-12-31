# WhatsApp template pack

Written 30 December 2026. **Nothing was submitted, and nothing here changes a template.**

**On 31 December the owner fixed the final wording.** The only copy sheet is [META_TEMPLATE_SUBMISSION.md](META_TEMPLATE_SUBMISSION.md): 14 templates and 6 vendor copies, with the link on a button. The texts that were in parts 4 and 5 here are taken out, so there is one version. Which message uses which template is in [META_TEMPLATES.md](META_TEMPLATES.md).

**How sure the "exists in Meta" column is.** Meta was not read. "Exists" means: on the list copied from WhatsApp Manager on 29 December 2026.
To confirm, open Admin, WhatsApp templates, press **Sync now**, and compare the names. Buttons are the ones in our registry: the copied list
did not show Meta's buttons, so check them after the sync too.

**When a template is sent.** Only when the person's 24-hour window is closed. This is one rule in the shared sender
(`packages/channels/src/whatsapp/send-gate.ts` and `outbox-worker.ts`): inside 24 hours the same words go as a normal message. The pilot list, STOP and
quiet hours still apply.

**A dynamic button** has one variable at the end of its link: the id of the request or the booking. Sample for every one of them: `d4a6f0c2-1b2e-4c7a-9e11-0a5b6c7d8e9f`.
A path under `/app` opens the buyer's side and one under `/vendor` opens the vendor's side.

| | Count |
|---|---|
| Exist in Meta, and a message uses them | 21 |
| Exist in Meta, no message uses them | 11 |
| Exist in Meta, unknown to the code | 10 |
| Exists in Meta, stopped because Meta made it Marketing | 1 |
| Drafts, not in Meta | 12 |
| New proposals in this pack | 3 |

## Wording to fix first

| Template | Problem |
|---|---|
| `askalert_vendor_lead` | In use. Offers a rate card on WhatsApp, which does not work |
| `askalert_booking_confirmed` | In use. Shows no real date or place |
| `askalert_quotes_ready` | In use. "1 vendors have replied" |
| `askalert_inspection_fee_receipt` | In use. Reads badly when no time is set, and ends with loose words |
| `askalert_vendor_document_expiring` | Not used. Says leads stop, and they do not |
| `askalert_request_received`, `askalert_signin_link`, `askalert_balance_due`, `askalert_request_expired` | Not used. Keep them unused |
| `askalert_staff_reply` | Draft. Needs code before its sentence is true |

## 1. Exist in Meta and in use

### `askalert_bank_changed`

```
Hi {{1}}, the payout account on your AskAlert profile was changed to one ending {{2}}. Payouts are paused until {{3}} as a safety check. If this was not you, open AskAlert now to review it.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | vendor, Utility, English (en) |
| Variables and samples | {{1}} name: Chidi<br>{{2}} last4: 4821<br>{{3}} until: 14 Dec, 10:00 AM |
| Buttons | Static URL "Review account" to `https://www.askalert.com/vendor/account/payout/` |
| Code | packages/channels/src/whatsapp/vendor-alert-wa.ts, process-jobs/vendor-alert-deliveries.ts |
| When sent | Closed window only; inside 24 hours the same words go as normal text. When the payout account changes. |
| Is the wording true? | True today: payouts pause 48 hours (setting `bank_change_pause_hours`). |

### `askalert_booking_confirmed`

```
Booking {{1}} is confirmed: {{2}} on {{3}} in {{4}}. Open your booking for details.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} booking_ref: BK-100<br>{{2}} service: catering<br>{{3}} date: 20 Dec<br>{{4}} location: Lekki Phase 1 |
| Buttons | Dynamic URL "View booking" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | packages/channels/src/whatsapp/booking-wa.ts, sent by process-jobs/booking-deliveries.ts |
| When sent | Closed window only. When the buyer pays for the job. |
| Is the wording true? | **Vague.** The code always fills {{3}} with "the date you agree with the vendor" and {{4}} with "Lagos", so it reads as confirmed "on the date you agree with the vendor in Lagos". Nothing false, but it confirms no date. Replacement in part 4. |

### `askalert_change_request`

```
Hi {{1}}, {{2}} asks for {{3}} more for extra work on {{4}}. Open the request to approve or decline.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} vendor_first_name: Chidi<br>{{3}} amount: NGN 8,000<br>{{4}} service: AC servicing |
| Buttons | Dynamic URL "Review request" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | packages/channels/src/whatsapp/booking-wa.ts, sent by process-jobs/booking-deliveries.ts |
| When sent | Closed window only. When the vendor asks for more money for extra work. |
| Is the wording true? | True today. |

### `askalert_inspection_choice`

```
Hi {{1}}, about your {{2}} booking: the inspection step can be skipped if you both agree. Open the request to answer.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} service: AC servicing |
| Buttons | Dynamic URL "Open request" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | packages/channels/src/whatsapp/booking-wa.ts, sent by process-jobs/booking-deliveries.ts |
| When sent | Closed window only. When either side asks to skip the inspection. |
| Is the wording true? | True today. |

### `askalert_inspection_choice_vendor`

```
Hi {{1}}, about the {{2}} booking: the inspection step can be skipped if you both agree. Open the booking to answer.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | vendor, Utility, English (en) |
| Variables and samples | {{1}} name: Fakecool Services<br>{{2}} service: AC servicing |
| Buttons | Dynamic URL "Open booking" to `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` |
| Code | packages/channels/src/whatsapp/booking-wa.ts, sent by process-jobs/booking-deliveries.ts |
| When sent | Closed window only. Same event, vendor side, only while its switch is on. |
| Is the wording true? | True today. |

### `askalert_inspection_fee_receipt`

```
Hi {{1}}, we received your inspection fee of {{2}} for booking {{3}} ({{4}}). Your inspection with {{5}} is set for {{6}}. Review booking
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} amount: NGN 5,000<br>{{3}} booking_ref: BK-936324<br>{{4}} service: AC servicing<br>{{5}} vendor_first_name: Chidi<br>{{6}} visit_when: 13 Dec at 10:00 AM |
| Buttons | Dynamic URL "View booking" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | packages/channels/src/whatsapp/booking-wa.ts, sent by process-jobs/booking-deliveries.ts |
| When sent | Closed window only. When the inspection fee is paid. |
| Is the wording true? | True when a time is set. With no time it reads "is set for a time to be agreed with the vendor". It also ends with the loose words "Review booking". |

### `askalert_inspection_reminder`

```
Hi {{1}}, a reminder: your inspection for {{2}} is on {{3}} at {{4}}. See details.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} service: AC servicing<br>{{3}} visit_date: 10 Dec<br>{{4}} visit_time: 10:00 AM |
| Buttons | Dynamic URL "Open request" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | packages/channels/src/whatsapp/booking-wa.ts, sent by process-jobs/booking-deliveries.ts |
| When sent | Closed window only. When a visit is set or moved; 24 h, 2 h and 1 h before, and at the time. |
| Is the wording true? | True today. |

### `askalert_inspection_reminder_vendor`

```
Hi {{1}}, a reminder: you have an inspection for {{2}} on {{3}} at {{4}}. Review Now!
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | vendor, Utility, English (en) |
| Variables and samples | {{1}} name: Fakecool Services<br>{{2}} service: AC servicing<br>{{3}} visit_date: 10 Dec<br>{{4}} visit_time: 10:00 AM |
| Buttons | Dynamic URL "Open booking" to `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` |
| Code | packages/channels/src/whatsapp/booking-wa.ts, sent by process-jobs/booking-deliveries.ts |
| When sent | Closed window only. Same events, vendor side, only while its switch is on. |
| Is the wording true? | True today. "Review Now!" sounds like an advert, which can make Meta move it to Marketing. |

### `askalert_job_done_confirm`

```
Hi {{1}}, {{2}} marked your {{3}} job as done. Please confirm it, or report an issue, in the app.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} vendor_first_name: Chidi<br>{{3}} service: AC servicing |
| Buttons | Dynamic URL "Confirm or report" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | packages/channels/src/whatsapp/booking-wa.ts, sent by process-jobs/booking-deliveries.ts |
| When sent | Closed window only. When the vendor marks the job done, and the reminder. |
| Is the wording true? | True today. |

### `askalert_job_price_ready`

```
Hi {{1}}, {{2}} sent a job price of {{3}} for {{4}}. Open the request to accept, negotiate or decline.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} vendor_first_name: Chidi<br>{{3}} amount: NGN 45,000<br>{{4}} service: AC servicing |
| Buttons | Dynamic URL "See job price" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | packages/channels/src/whatsapp/booking-wa.ts, sent by process-jobs/booking-deliveries.ts |
| When sent | Closed window only. When the vendor sends a job price or a fixed price. |
| Is the wording true? | True today. |

### `askalert_job_price_ready_vendor`

```
Hi {{1}}, the customer replied about your job price for {{2}}. Open the booking to review it.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | vendor, Utility, English (en) |
| Variables and samples | {{1}} name: Fakecool Services<br>{{2}} service: AC servicing |
| Buttons | Dynamic URL "Open booking" to `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` |
| Code | packages/channels/src/whatsapp/booking-wa.ts, sent by process-jobs/booking-deliveries.ts |
| When sent | Closed window only. When the buyer answers the job price, only while its switch is on. |
| Is the wording true? | True today. |

### `askalert_payment_due`

```
Hi {{1}}, a payment of {{2}} for {{3}} is due. Check the breakdown and pay on AskAlert.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} amount: NGN 5,000<br>{{3}} service: AC servicing |
| Buttons | Dynamic URL "Pay now" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | packages/channels/src/whatsapp/booking-wa.ts, sent by process-jobs/booking-deliveries.ts |
| When sent | Closed window only. When a booking opens, or a fee is still unpaid. |
| Is the wording true? | True today. |

### `askalert_payment_received_vendor`

```
Payment received for booking {{1}} ({{2}}). Open your vendor hub to view the booking schedule and next steps.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | vendor, Utility, English (en) |
| Variables and samples | {{1}} booking_ref: BK-100<br>{{2}} amount: NGN 45,000 |
| Buttons | Dynamic URL "View booking" to `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` |
| Code | packages/channels/src/whatsapp/booking-wa.ts, sent by process-jobs/booking-deliveries.ts |
| When sent | Closed window only. When the buyer pays. |
| Is the wording true? | True today. |

### `askalert_quotes_ready`

```
Hi {{1}}, {{2}} vendors have replied to your request {{3}}. Review and compare their quotes in the app.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} count: 3<br>{{3}} request_ref: WA-99YVPZ |
| Buttons | Dynamic URL "Review quotes" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | packages/channels/src/whatsapp/buyer-quote-delivery.ts, process-jobs/buyer-deliveries.ts |
| When sent | Closed window only (also the one free alert a buyer without WhatsApp in their plan gets). When a quote or counter-offer arrives. |
| Is the wording true? | True, but with one quote it says "1 vendors have replied". |

### `askalert_vendor_lead`

```
New AskAlert lead {{1}}: a buyer needs {{2}} for {{3}} in {{4}}. Please reply below to quote, use your rate card, or decline this lead.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | vendor, Utility, English (en) |
| Variables and samples | {{1}} lead_ref: LEAD-100<br>{{2}} service: catering<br>{{3}} quantity_text: 250 guests<br>{{4}} location: Lekki Phase 1 |
| Buttons | Quick reply "Quote"<br>Quick reply "Use my rate card"<br>Quick reply "Decline" |
| Code | packages/channels/src/whatsapp/vendor-lead-delivery.ts, process-jobs/outbox-store.ts, SQL `request_enqueue_vendor_lead_whatsapp` |
| When sent | Closed window only. When a request reaches the vendor. |
| Is the wording true? | **Not true today.** It offers "use your rate card". The bot answers "Quotes from your rate card are not available on WhatsApp yet". Replacement in part 4. |

### `askalert_vendor_offer`

```
Update on your AskAlert request {{1}}: {{2}} has sent a {{3}} for {{4}}. Open AskAlert to review it.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} request_title: Generator repair<br>{{2}} vendor_name: Fakecool Services<br>{{3}} offer_kind: quote<br>{{4}} total: ₦45,000 |
| Buttons | Dynamic URL "View request" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | process-jobs/vendor-offer-template.ts, buyer-deliveries.ts |
| When sent | Closed window only. When a vendor sends or changes a quote or an inspection offer. At most one per vendor and request in 10 minutes. |
| Is the wording true? | True today. |

### `askalert_visit_late_buyer`

```
Hi {{1}}, {{2}} has not checked in yet for your {{3}} inspection set for {{4}}. You can ask them where they are on AskAlert chat. Nothing is cancelled automatically.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} vendor_first_name: Chidi<br>{{3}} service: AC servicing<br>{{4}} visit_time: 10:00 AM |
| Buttons | Dynamic URL "Open request" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | packages/channels/src/whatsapp/booking-wa.ts, sent by process-jobs/booking-deliveries.ts |
| When sent | Closed window only. 30 minutes after the visit time, when the vendor has not checked in. |
| Is the wording true? | True today: a missed visit becomes a case for staff. It becomes false if automatic cancelling is ever built again. |

### `askalert_visit_late_vendor`

```
Hi {{1}}, the buyer is waiting for your {{2}} inspection that was set for {{3}}. Please check in on AskAlert, or message the buyer to say when you will arrive.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | vendor, Utility, English (en) |
| Variables and samples | {{1}} name: Chidi<br>{{2}} service: AC servicing<br>{{3}} visit_time: 10:00 AM |
| Buttons | Dynamic URL "Open booking" to `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` |
| Code | packages/channels/src/whatsapp/booking-wa.ts, sent by process-jobs/booking-deliveries.ts |
| When sent | Closed window only. Same event, vendor side. |
| Is the wording true? | True today. |

### `askalert_visit_photo_ready`

```
Hi {{1}}, {{2}} sent a photo of who is coming for {{3}}, booking {{4}}. Open the booking to check it before they arrive.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} vendor_first_name: Chidi<br>{{3}} service: AC servicing<br>{{4}} booking_ref: BK-936324 |
| Buttons | Dynamic URL "See who is coming" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | packages/channels/src/whatsapp/booking-wa.ts, sent by process-jobs/booking-deliveries.ts |
| When sent | Closed window only. When the vendor sends the visit photo. |
| Is the wording true? | True today. |

### `askalert_waiting_confirm`

```
Your account is linked. Request {{1}} was saved on {{2}}. Should we still send it to vendors?
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} request_ref: WA-99YVPZ<br>{{2}} saved_on: 12 Dec |
| Buttons | None |
| Code | SQL `request_activate_waiting` (migrations 312 and 499) |
| When sent | Closed window only. When an account is linked more than 48 hours after the request. |
| Is the wording true? | True today. The person answers by typing. |

### `askalert_waiting_expired`

```
Your request {{1}} has expired and was not sent to vendors, because no account was linked in time.
```

| | |
|---|---|
| State | Exists in Meta |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} request_ref: WA-99YVPZ |
| Buttons | None |
| Code | SQL `request_run_waiting` (migrations 312 and 499) |
| When sent | Closed window only. When no account was linked in time. |
| Is the wording true? | True today. |

## 2. Exist in Meta, not in use

### Registered, but no code sends them

#### `askalert_balance_due`

```
Hi {{1}}, a balance payment of {{2}} is due for booking {{3}} ({{4}}) by {{5}}. Complete it safely in the app.
```

| | |
|---|---|
| State | Exists in Meta, not used |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} amount: NGN 30,000<br>{{3}} booking_ref: BK-100<br>{{4}} service: catering<br>{{5}} due_date: 18 Dec |
| Buttons | Dynamic URL "Pay balance" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | No code sends it |
| When sent | Never |
| Is the wording true? | "Complete it safely in the app" gives a safety assurance we should not make. Do not use: `askalert_payment_due` covers it. |

#### `askalert_bank_review_result`

```
Hi {{1}}, we checked the payout account ending {{2}} that you sent on WhatsApp. Result: {{3}}. Open AskAlert to finish setting it up or to try another account.
```

| | |
|---|---|
| State | Exists in Meta, not used |
| For, category, language | vendor, Utility, English (en) |
| Variables and samples | {{1}} name: Chidi<br>{{2}} last4: 0004<br>{{3}} result: approved, you can finish setup now |
| Buttons | Static URL "Finish setup" to `https://www.askalert.com/vendor/account/payout/` |
| Code | No code sends it |
| When sent | Never |
| Is the wording true? | True if sent when staff decide. "Finish setting it up" is wrong when the result is a refusal. |

#### `askalert_claim_update`

```
Update on claim {{1}}: {{2}}. Open the claim for next steps.
```

| | |
|---|---|
| State | Exists in Meta, not used |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} claim_ref: CL-100<br>{{2}} status_text: Under review |
| Buttons | Static URL "View claim" to `https://www.askalert.com/app/disputes/` |
| Code | No code sends it |
| When sent | Never |
| Is the wording true? | True today. |

#### `askalert_inspection_quote_ready`

```
Hi {{1}}, {{2}} has submitted the on-site quote of {{3}} for request {{4}}. Review and approve or decline it in the app.
```

| | |
|---|---|
| State | Exists in Meta, not used |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} vendor_first_name: Chidi<br>{{3}} amount: NGN 45,000<br>{{4}} request_ref: WA-99YVPZ |
| Buttons | Dynamic URL "Review quote" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | No code sends it |
| When sent | Never |
| Is the wording true? | True today. |

#### `askalert_inspection_scheduled`

```
Hi {{1}}, your site inspection with {{2}} for {{3}} is scheduled for {{4}} at {{5}}. Share your check-in code in the app when they arrive.
```

| | |
|---|---|
| State | Exists in Meta, not used |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} vendor_first_name: Chidi<br>{{3}} service: AC repair<br>{{4}} visit_date: 14 Dec<br>{{5}} visit_time: 10:00 AM |
| Buttons | Dynamic URL "View inspection" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | No code sends it |
| When sent | Never |
| Is the wording true? | True today. |

#### `askalert_job_reminder`

```
Reminder from AskAlert: your {{1}} job is scheduled for {{2}} at {{3}}. Your booking reference is {{4}}. Follow up.
```

| | |
|---|---|
| State | Exists in Meta, not used |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} service: catering<br>{{2}} date: 20 Dec<br>{{3}} time: 14:00<br>{{4}} booking_ref: BK-100 |
| Buttons | None |
| Code | No code sends it |
| When sent | Never |
| Is the wording true? | True, but "Follow up." means nothing. No job reminder is built. |

#### `askalert_payment_update`

```
Update on your AskAlert booking {{1}}: {{2}}. Open the booking in the app for the latest details.
```

| | |
|---|---|
| State | Exists in Meta, not used |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} booking_ref: BK-100<br>{{2}} status_text: Payment received |
| Buttons | Dynamic URL "View booking" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | No code sends it |
| When sent | Never |
| Is the wording true? | True today. |

#### `askalert_request_expired`

```
Hi {{1}}, we did not receive vendor replies yet for request {{2}} ({{3}}). You can widen your search area or edit the request in the app.
```

| | |
|---|---|
| State | Exists in Meta, not used |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} request_ref: WA-99YVPZ<br>{{3}} service: plumbing |
| Buttons | Dynamic URL "Update request" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | No code sends it |
| When sent | Never |
| Is the wording true? | "We did not receive vendor replies yet" does not say the request expired. The app has no "widen your search area". Do not use. |

#### `askalert_request_received`

```
Hi {{1}}, we have received your request {{2}} for {{3}} in {{4}}. We are contacting vendors now and will update you here.
```

| | |
|---|---|
| State | Exists in Meta, not used |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} request_ref: WA-99YVPZ<br>{{3}} service: catering<br>{{4}} location: Lekki Phase 1 |
| Buttons | Dynamic URL "View request" to `https://www.askalert.com/app/request/open/?id={{1}}` |
| Code | No code sends it |
| When sent | Never |
| Is the wording true? | **Not always true.** "We are contacting vendors now" is wrong while a request waits for an account. "Will update you here" is wrong when WhatsApp is closed or the number is not on the pilot list. Do not use. |

#### `askalert_review_request`

```
Hi {{1}}, how did {{2}} do on booking {{3}}? Tap below to leave a quick rating and help other buyers.
```

| | |
|---|---|
| State | Exists in Meta, not used |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} name: Ada<br>{{2}} vendor_first_name: Chidi<br>{{3}} booking_ref: BK-100 |
| Buttons | Dynamic URL "Rate job" to `https://www.askalert.com/app/request/done/?id={{1}}` |
| Code | No code sends it |
| When sent | Never |
| Is the wording true? | True. "Help other buyers" can make Meta call it Marketing. |

#### `askalert_signin_link`

```
Update on your AskAlert account request {{1}}: your access link is ready for {{2}}. Open the app to view your account details.
```

| | |
|---|---|
| State | Exists in Meta, not used |
| For, category, language | buyer, Utility, English (en) |
| Variables and samples | {{1}} request_ref: ACC-1042<br>{{2}} name: Ada |
| Buttons | Static URL "View account" to `https://www.askalert.com/app/account/` |
| Code | No code sends it |
| When sent | Never |
| Is the wording true? | **Not true.** It says "your access link is ready" and no such link is made. Do not use. |

#### `askalert_account_link_reminder`

```
Your request {{1}} is saved and will go to vendors once your account is linked.
```

| | |
|---|---|
| State | Exists in Meta, stopped |
| For, category, language | buyer, **Marketing**, English (en) |
| Variables and samples | {{1}} request_ref: WA-99YVPZ |
| Buttons | None |
| Code | Blocked by the registry (`do_not_use`) |
| When sent | Never |
| Is the wording true? | Replaced by the draft `askalert_request_saved`. |

### Unknown to the code

No registry row, so we have no record of their buttons, variable names or samples: read them in WhatsApp Manager. Nothing sends them.

| Template | Category, language | Live text | Is the wording true? |
|---|---|---|---|
| `askalert_vendor_document_expiring` | Utility, en | Hi {{1}}, your {{2}} on AskAlert expires on {{3}}. Upload a renewed copy to keep receiving leads. | **Not true today.** See part 3. |
| `askalert_vendor_lead_digest` | Utility, en | AskAlert vendor status update for {{1}}: you have {{2}} assigned open tickets in {{3}} pending a response. Check your active queue in the vendor portal. | No daily digest exists. |
| `askalert_plug_reward_earned` | Utility, en | Hi {{1}}, your referral reward of {{2}} has been credited to your AskAlert account. Open the app to view your balance. | Plug Track is off. A reward message is likely to be Marketing. |
| `askalert_payout_sent` | Utility, en | A payout of {{1}} for booking {{2}} has been sent to your bank account ending in {{3}}. Tap below to view payouts. | Would be true if sent after a paid payout. App, push and email cover it. |
| `askalert_quote_accepted` | Utility, en | Good news {{1}}, your quote for {{2}} was accepted. Booking reference: {{3}} for {{4}} in {{5}}. Tap below to view booking. | Would be true. App, push and email cover it. |
| `askalert_vendor_needs_info` | Utility, en | Hi {{1}}, we need one more detail to finish reviewing your AskAlert vendor profile: {{2}}. Open your onboarding checklist to update it. | Would be true. App and email cover it. |
| `askalert_vendor_approved` | Utility, en | Congratulations {{1}}, your AskAlert vendor profile is approved. You can now receive buyer leads in {{2}} and nearby. | Would be true. "Congratulations" can make it Marketing. App and email cover it. |
| `askalert_account_verified` | Utility, en | Hi {{1}}, your WhatsApp number is now verified on AskAlert. Open the app to track your requests or start a new one. | Not needed: the bot answers in the same chat, inside 24 hours. |
| `askalert_vendor_lead_reminder` | Utility, en | Update on your open AskAlert lead {{1}}: the buyer still needs {{2}} in {{3}}. This lead remains open until {{4}}. Reply below to send a quote or decline. | No second lead reminder exists. |
| `hello_world` | Utility, en_US | Welcome and congratulations!! This message demonstrates your ability to send a WhatsApp message notification from the Cloud API, hosted by Meta. Thank you for taking the time to test with us. | Meta's own test message. |

## 3. The ones you asked about

### The three vendor copies

All three are on the live list and approved. Each is sent only when **both** are true: Meta shows it approved, and a super admin has switched on "Use for vendors" in Admin,
WhatsApp templates. The switches start **off** (migration 155). I cannot see how they stand in production. While one is off, a vendor whose
window is closed gets no WhatsApp for that message, because the original opens a buyer page. They still get the app notice.

| Copy | Switch key | Ready to switch on? |
|---|---|---|
| `askalert_inspection_choice_vendor` | `wa_vendor_template_askalert_inspection_choice_vendor` | Yes, after Sync now shows the button below |
| `askalert_inspection_reminder_vendor` | `wa_vendor_template_askalert_inspection_reminder_vendor` | Yes, same check |
| `askalert_job_price_ready_vendor` | `wa_vendor_template_askalert_job_price_ready_vendor` | Yes, same check |

The button must be a dynamic URL, "Open booking", to `https://www.askalert.com/vendor/bookings/detail/?id={{1}}`. If Meta shows a `/app` link, leave that switch off.

### Document expiry

`askalert_vendor_document_expiring` exists in Meta. No code sends it, it has no registry row, and the reminder is **not built**
([VENDOR_DOCUMENT_EXPIRY.md](VENDOR_DOCUMENT_EXPIRY.md)). Its last sentence, "Upload a renewed copy to keep receiving leads", is false: an expired document changes nothing for an approved vendor.
Do not use it. Part 4 has a replacement that is true whatever you decide about expired documents.

## 4. New templates

**The Channel plan.** I found no document with that name in the repo or in the shared notes. This list covers G1 to G6 only. Send me the plan and I will add to it.

### What G1 to G6 need

| Work | Message | New template? | Why |
|---|---|---|---|
| G1 | "You're all set", "That link has expired", "Sending to...", "Cancelled" | No | Each answers a message the person has just sent, so the window is open |
| G2 | Window card and sheet, second sign-in step | No | On the screen only |
| G3 | Send it again | No | The vendor gets `askalert_vendor_lead` |
| G4 | A request sent to one chosen vendor | No | It is a normal lead: `askalert_vendor_lead` |
| G4 | "<vendor> has not replied yet" | No | You asked for one in-app notice |
| G4 | The chosen vendor's quote | No | `askalert_vendor_offer` |
| G5, G6 | Admin pages | No | Nothing is sent |

So G1 to G6 need **no new template**. A normal message is enough, or a live template already fits.

### The replacements

`askalert_vendor_lead_v2`, `askalert_booking_paid_buyer`, `askalert_quotes_ready_v2` and `askalert_inspection_fee_receipt_v2` are in the copy sheet. Migration 531 has their registry rows, and the sender changes over by itself when Meta approves each one.

### `askalert_vendor_document_ends`

```
Hi {{1}}, the {{2}} on your AskAlert vendor profile expires on {{3}}. Open your profile to upload a renewed copy.
```

| | |
|---|---|
| State | **New proposal**, not in Meta, no code |
| Category, language | Utility, English (en) |
| Variables and samples | {{1}} name: Fakecool Services<br>{{2}} document: licence<br>{{3}} end_date: 12 Jan 2027 |
| Buttons | Static URL: needs the page where an approved vendor replaces a document, which does not exist yet |
| Why a normal message is not enough | A reminder goes 30 and 7 days before the date, when the vendor has rarely just written |
| Before use | The reminder, the upload page and a registry row. **Do not submit before the page exists**: Meta needs the button link |
| Is the wording true? | The date is true. "Upload a renewed copy" is true only once that page exists |

`askalert_quotes_ready` and `askalert_inspection_fee_receipt` need only a small edit of the live text, if you want it:

| Template | Suggested text, same variables |
|---|---|
| `askalert_quotes_ready` | Hi {{1}}, replies from vendors so far: {{2}}, for your request {{3}}. Open the request to review and compare their quotes. |
| `askalert_inspection_fee_receipt` | Hi {{1}}, we received your inspection fee of {{2}} for booking {{3}} ({{4}}). Vendor: {{5}}. Visit: {{6}}. Open your booking for details. |

An edit goes through Meta's review again.

## 5. Drafts, not in Meta

See [META_TEMPLATE_SUBMISSION.md](META_TEMPLATE_SUBMISSION.md). `askalert_waiting_detail` and `askalert_staff_reply` are not in the final copy sheet: do not submit them.
