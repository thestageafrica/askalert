# WhatsApp templates to submit to Meta

Written 29 December 2026. **Nothing here has been submitted.** This is the list to copy from, in the order to submit.

- Every template: category **Utility**, language **English (`en`)**, named variables, no header and no footer.
- Copy the body exactly. The code looks a template up by its name, and Meta refuses a send whose variables differ.
- `{{1}}` in a button link is the id of the request or booking. The code fills it in. It is never a name or a number.
- "Rows" are the numbers of the messages in `docs/META_TEMPLATES.md`. "Redraft" is a registered template whose text was changed.
- **New** means the name is not in our registry yet. After Meta approves it, it needs a registry row and a code change before it is used.
  The others are in the registry: those marked "code change" are not used by any message yet.
- After Meta approves one, set its status in Admin → Templates. Until then nothing is sent with it.

## The pre-check

A script checked every body, sample and button in this file for: a variable at the very start or end (a full stop after it does not help),
two variables next to each other, too few words for the number of variables, selling words, missing or made-up samples, button text over 25
letters, and the words you do not allow (budget, commission, escrow, hold, protected, staged). A text that promises more messages must say how to stop them.
Meta's own review can still refuse or re-class a template; these are the usual reasons, not a guarantee.

| # | Template | Group | Rows | State |
|---|---|---|---|---|
| 1 | [`askalert_chat_message`](#askalert_chat_message) | Must have for the pilot | 39 | New: registry row and code change |
| 2 | [`askalert_booking_update`](#askalert_booking_update) | Must have for the pilot | 28, 29, 56, 57, 58 | New: registry row and code change |
| 3 | [`askalert_inspection_quote_ready`](#askalert_inspection_quote_ready) | Must have for the pilot | 26 | Registered, code change |
| 4 | [`askalert_booking_cancelled`](#askalert_booking_cancelled) | Must have for the pilot | 55 | New: registry row and code change |
| 5 | [`askalert_refund_update`](#askalert_refund_update) | Must have for the pilot | 54 | New: registry row and code change |
| 6 | [`askalert_security_notice`](#askalert_security_notice) | Must have for the pilot | 64, 65 | Registered, code change |
| 7 | [`askalert_waiting_detail`](#askalert_waiting_detail) | Must have for the pilot | 32 | New: registry row and code change |
| 8 | [`askalert_staff_reply`](#askalert_staff_reply) | Must have for the pilot | 41 | New: registry row and code change |
| 9 | [`askalert_inspection_reminder`](#askalert_inspection_reminder) | Must have for the pilot | redraft | Registered, used today |
| 10 | [`askalert_inspection_reminder_vendor`](#askalert_inspection_reminder_vendor) | Must have for the pilot | redraft | Registered, used today |
| 11 | [`askalert_inspection_fee_receipt`](#askalert_inspection_fee_receipt) | Must have for the pilot | redraft | Registered, used today |
| 12 | [`askalert_booking_confirmed`](#askalert_booking_confirmed) | Must have for the pilot | redraft | Registered, used today |
| 13 | [`askalert_chat_media`](#askalert_chat_media) | Must have for the pilot | redraft | Registered, used today |
| 14 | [`askalert_request_received`](#askalert_request_received) | Should have | 23 | Registered, code change |
| 15 | [`askalert_request_update`](#askalert_request_update) | Should have | 24, 25 | New: registry row and code change |
| 16 | [`askalert_inspection_scheduled`](#askalert_inspection_scheduled) | Should have | 27 | Registered, code change |
| 17 | [`askalert_bank_review_result`](#askalert_bank_review_result) | Should have | 61 | Registered, code change |
| 18 | [`askalert_claim_update`](#askalert_claim_update) | Should have | 31 | Registered, code change |
| 19 | [`askalert_review_request`](#askalert_review_request) | Later | 30 | Registered, code change |
| 20 | [`askalert_job_reminder`](#askalert_job_reminder) | Later | redraft | Registered, code change |
| 21 | [`askalert_payment_update`](#askalert_payment_update) | Later | redraft | Registered, code change |

## Must have for the pilot

Without these a person misses something they are waiting for, or money, a visit or the safety of the account is involved.

### 1. `askalert_chat_message`
<a id="askalert_chat_message"></a>
Rows: 39. For: Buyer, vendor. Category: Utility. New: registry row and code change. The most used message of the pilot: every chat between two people who last wrote more than 24 hours ago.

```
You have a new message from {{name}} on AskAlert about {{topic}}. Open the chat to read it and reply: {{chat_url}}. Reply STOP to stop messages.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `topic` | AC servicing |
| `chat_url` | https://www.askalert.com/app/chat/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

Buttons: none.

Pre-check: passed. The message itself is left out: it can hold anything. For a vendor the link is `/vendor/chat/open/?id=`.

### 2. `askalert_booking_update`
<a id="askalert_booking_update"></a>
Rows: 28, 29, 56, 57, 58. For: Buyer, vendor. Category: Utility. New: registry row and code change. One text covers the check-in code, visit changes, missed visits and job progress.

```
Hi {{name}}, an update on booking {{booking_ref}} for {{service}}: {{update}}. Open it here: {{booking_url}}. Reply STOP to stop messages.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `booking_ref` | BK-936324 |
| `service` | AC servicing |
| `update` | the vendor asked to change the visit time |
| `booking_url` | https://www.askalert.com/app/request/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

Buttons: none.

Pre-check: passed. `update` is always one of our own fixed texts. For a vendor the link is `/vendor/bookings/detail/?id=`.

### 3. `askalert_inspection_quote_ready`
<a id="askalert_inspection_quote_ready"></a>
Rows: 26. For: Buyer. Category: Utility. Registered, code change. The job stops until the buyer answers the price.

```
Hi {{name}}, {{vendor_first_name}} has submitted the on-site quote of {{amount}} for request {{request_ref}}. Review and approve or decline it in the app.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `vendor_first_name` | Chidi |
| `amount` | NGN 45,000 |
| `request_ref` | WA-99YVPZ |

Buttons: link "Review quote" to `https://www.askalert.com/app/request/open/?id={{1}}` (sample for `{{1}}`: `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`).

Pre-check: passed.

### 4. `askalert_booking_cancelled`
<a id="askalert_booking_cancelled"></a>
Rows: 55. For: Buyer, vendor. Category: Utility. New: registry row and code change. Today only the in-app notice goes, with no push.

```
Hi {{name}}, booking {{booking_ref}} for {{service}} was cancelled. If a payment was made, this page shows what happens next: {{booking_url}}. Reply STOP to stop messages.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `booking_ref` | BK-936324 |
| `service` | AC servicing |
| `booking_url` | https://www.askalert.com/app/request/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

Buttons: none.

Pre-check: passed. For a vendor the link is `/vendor/bookings/detail/?id=`.

### 5. `askalert_refund_update`
<a id="askalert_refund_update"></a>
Rows: 54. For: Buyer. Category: Utility. New: registry row and code change. Money: people ask support when they hear nothing.

```
Hi {{name}}, a refund of {{amount}} for booking {{booking_ref}} was started. Banks can take a few working days. See the details here: {{booking_url}}. Reply STOP to stop messages.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `amount` | NGN 5,000 |
| `booking_ref` | BK-936324 |
| `booking_url` | https://www.askalert.com/app/request/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

Buttons: none.

Pre-check: passed. The amount is what goes back to this buyer.

### 6. `askalert_security_notice`
<a id="askalert_security_notice"></a>
Rows: 64, 65. For: Buyer. Category: Utility. Registered, code change. Safety of the account.

```
Hi {{name}}, {{change}} on your AskAlert account. If this was not you, reset your password now: {{reset_url}}. Reply STOP to stop messages.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `change` | two-factor authentication was turned off |
| `reset_url` | https://www.askalert.com/auth/forgot-password/ |

Buttons: none.

Pre-check: passed.

### 7. `askalert_waiting_detail`
<a id="askalert_waiting_detail"></a>
Rows: 32. For: Buyer. Category: Utility. New: registry row and code change. Nothing else tells the buyer, and the request keeps waiting.

```
Hi {{name}}, your AskAlert account is linked. One detail is still needed before request {{request_ref}} can go to vendors: which {{category}} service do you need? Reply here with the service.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `request_ref` | WA-99YVPZ |
| `category` | cleaning |

Buttons: none.

Pre-check: passed.

### 8. `askalert_staff_reply`
<a id="askalert_staff_reply"></a>
Rows: 41. For: Buyer, vendor. Category: Utility. New: registry row and code change. Staff answers to people who wrote the day before are lost today.

```
Hi {{name}}, the AskAlert team has replied to the question you sent us. Reply YES here to read the answer.
```

| Variable | Sample |
|---|---|
| `name` | Ada |

Buttons: quick reply "Yes, show me".

Pre-check: passed. When the person answers, the 24 hours open again and the staff reply can go.

### 9. `askalert_inspection_reminder`
<a id="askalert_inspection_reminder"></a>
Rows: redraft. For: Buyer. Category: Utility. Registered, used today. Used today. The old text ended with a variable.

```
Hi {{name}}, a reminder: your inspection for {{service}} is on {{visit_date}} at {{visit_time}}. Open the request to see the details.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `service` | AC servicing |
| `visit_date` | 10 Dec |
| `visit_time` | 10:00 AM |

Buttons: link "Open request" to `https://www.askalert.com/app/request/open/?id={{1}}` (sample for `{{1}}`: `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`).

Pre-check: passed.

### 10. `askalert_inspection_reminder_vendor`
<a id="askalert_inspection_reminder_vendor"></a>
Rows: redraft. For: Vendor. Category: Utility. Registered, used today. Used today. The old text ended with a variable.

```
Hi {{name}}, a reminder: you have an inspection for {{service}} on {{visit_date}} at {{visit_time}}. Open the booking to see the details.
```

| Variable | Sample |
|---|---|
| `name` | Fakecool Services |
| `service` | AC servicing |
| `visit_date` | 10 Dec |
| `visit_time` | 10:00 AM |

Buttons: link "Open booking" to `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` (sample for `{{1}}`: `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`).

Pre-check: passed.

### 11. `askalert_inspection_fee_receipt`
<a id="askalert_inspection_fee_receipt"></a>
Rows: redraft. For: Buyer. Category: Utility. Registered, used today. Used today. The old text ended with a variable.

```
Hi {{name}}, we received your inspection fee of {{amount}} for booking {{booking_ref}} ({{service}}). Your inspection with {{vendor_first_name}} is set for {{visit_when}}. Open the request to see the details.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `amount` | NGN 5,000 |
| `booking_ref` | BK-936324 |
| `service` | AC servicing |
| `vendor_first_name` | Chidi |
| `visit_when` | 13 Dec at 10:00 AM |

Buttons: link "View booking" to `https://www.askalert.com/app/request/open/?id={{1}}` (sample for `{{1}}`: `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`).

Pre-check: passed.

### 12. `askalert_booking_confirmed`
<a id="askalert_booking_confirmed"></a>
Rows: redraft. For: Buyer. Category: Utility. Registered, used today. Used today. The old text was too short for its four variables.

```
Your AskAlert booking {{booking_ref}} is confirmed: {{service}} on {{date}} in {{location}}. Open the request to see the details and what happens next.
```

| Variable | Sample |
|---|---|
| `booking_ref` | BK-936324 |
| `service` | catering |
| `date` | 20 Dec |
| `location` | Lekki Phase 1 |

Buttons: link "View booking" to `https://www.askalert.com/app/request/open/?id={{1}}` (sample for `{{1}}`: `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`).

Pre-check: passed.

### 13. `askalert_chat_media`
<a id="askalert_chat_media"></a>
Rows: redraft. For: Buyer, vendor. Category: Utility. Registered, used today. Used today. The old text started and ended with a variable.

```
You have a new {{kind}} from {{name}} in your AskAlert chat. Open it here: {{chat_url}}. Reply STOP to stop messages.
```

| Variable | Sample |
|---|---|
| `kind` | photo |
| `name` | Ada |
| `chat_url` | https://www.askalert.com/app/chat/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

Buttons: none.

Pre-check: passed.

## Should have

The person is told in the app, by push or by email, so nothing is lost.

### 14. `askalert_request_received`
<a id="askalert_request_received"></a>
Rows: 23. For: Buyer. Category: Utility. Registered, code change. Was submitted with an old link. Submit it again with this link and text.

```
Hi {{name}}, we have received your request {{request_ref}} for {{service}} in {{location}}. We are contacting vendors now and will update you here. Reply STOP to stop messages.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `request_ref` | WA-99YVPZ |
| `service` | catering |
| `location` | Lekki Phase 1 |

Buttons: link "View request" to `https://www.askalert.com/app/request/open/?id={{1}}` (sample for `{{1}}`: `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`).

Pre-check: passed.

### 15. `askalert_request_update`
<a id="askalert_request_update"></a>
Rows: 24, 25. For: Buyer. Category: Utility. New: registry row and code change. Vendors asked; price agreed.

```
Hi {{name}}, an update on your AskAlert request {{request_ref}}: {{update}}. Open it here: {{request_url}}. Reply STOP to stop messages.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `request_ref` | WA-99YVPZ |
| `update` | we asked vendors for quotes |
| `request_url` | https://www.askalert.com/app/request/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

Buttons: none.

Pre-check: passed. `update` is one of our own fixed texts: "we asked vendors for quotes" or "you agreed a price with a vendor".

### 16. `askalert_inspection_scheduled`
<a id="askalert_inspection_scheduled"></a>
Rows: 27. For: Buyer. Category: Utility. Registered, code change. The visit reminder also covers this.

```
Hi {{name}}, your site inspection with {{vendor_first_name}} for {{service}} is scheduled for {{visit_date}} at {{visit_time}}. Share your check-in code in the app when they arrive.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `vendor_first_name` | Chidi |
| `service` | AC repair |
| `visit_date` | 14 Dec |
| `visit_time` | 10:00 AM |

Buttons: link "View inspection" to `https://www.askalert.com/app/request/open/?id={{1}}` (sample for `{{1}}`: `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`).

Pre-check: passed.

### 17. `askalert_bank_review_result`
<a id="askalert_bank_review_result"></a>
Rows: 61. For: Vendor. Category: Utility. Registered, code change. Waits until the vendor writes again, then goes.

```
Hi {{name}}, we checked the payout account ending {{last4}} that you sent on WhatsApp. The result is: {{result}}. Open AskAlert to finish setting it up or to try another account.
```

| Variable | Sample |
|---|---|
| `name` | Chidi |
| `last4` | 0004 |
| `result` | approved, you can finish setup now |

Buttons: link "Finish setup" to `https://www.askalert.com/vendor/account/payout/`.

Pre-check: passed.

### 18. `askalert_claim_update`
<a id="askalert_claim_update"></a>
Rows: 31. For: Buyer. Category: Utility. Registered, code change. App, push and email go.

```
Update on claim {{claim_ref}}: {{status_text}}. Open the claim for next steps.
```

| Variable | Sample |
|---|---|
| `claim_ref` | CL-482913 |
| `status_text` | Under review |

Buttons: link "View claim" to `https://www.askalert.com/app/disputes/`.

Pre-check: passed.

## Later

Not needed for the pilot.

### 19. `askalert_review_request`
<a id="askalert_review_request"></a>
Rows: 30. For: Buyer. Category: Utility. Registered, code change. The words "and help other buyers" were removed. Meta may still call a rating request Marketing.

```
Hi {{name}}, how did {{vendor_first_name}} do on booking {{booking_ref}}? Tap below to leave a quick rating.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `vendor_first_name` | Chidi |
| `booking_ref` | BK-936324 |

Buttons: link "Rate job" to `https://www.askalert.com/app/request/done/?id={{1}}` (sample for `{{1}}`: `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`).

Pre-check: passed.

### 20. `askalert_job_reminder`
<a id="askalert_job_reminder"></a>
Rows: redraft. For: Buyer. Category: Utility. Registered, code change. No message uses it yet. The old text ended with a variable.

```
Reminder: your {{service}} is scheduled for {{date}} at {{time}}. The booking number is {{booking_ref}}. Open AskAlert to see the details.
```

| Variable | Sample |
|---|---|
| `service` | catering |
| `date` | 20 Dec |
| `time` | 14:00 |
| `booking_ref` | BK-936324 |

Buttons: none.

Pre-check: passed.

### 21. `askalert_payment_update`
<a id="askalert_payment_update"></a>
Rows: redraft. For: Buyer. Category: Utility. Registered, code change. No message uses it yet. The old text ended with a variable.

```
Update on booking {{booking_ref}}: {{status_text}}. Open the request to see the payment.
```

| Variable | Sample |
|---|---|
| `booking_ref` | BK-936324 |
| `status_text` | Payment received |

Buttons: link "View booking" to `https://www.askalert.com/app/request/open/?id={{1}}` (sample for `{{1}}`: `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`).

Pre-check: passed.

## Already written: no new draft needed

These are in the registry with a text that needs no new draft. They still have to be approved by Meta before they can be used. Their bodies and samples are in
`docs/META_TEMPLATES.md`.

| Template | Status in the registry | Pre-check |
|---|---|---|
| `askalert_account_link_reminder` | draft | passed |
| `askalert_balance_due` | draft | passed |
| `askalert_bank_changed` | draft | passed |
| `askalert_change_request` | draft | passed |
| `askalert_inspection_choice` | draft | passed |
| `askalert_inspection_choice_vendor` | draft | passed |
| `askalert_job_done_confirm` | draft | passed |
| `askalert_job_price_ready` | draft | passed |
| `askalert_job_price_ready_vendor` | draft | passed |
| `askalert_payment_due` | draft | passed |
| `askalert_payment_received_vendor` | draft | passed |
| `askalert_plan_ended` | draft | passed |
| `askalert_plan_ending` | draft | passed |
| `askalert_quotes_ready` | draft | passed |
| `askalert_request_expired` | draft | passed |
| `askalert_signin_link` | draft | passed |
| `askalert_vendor_lead` | submitted | passed |
| `askalert_vendor_offer` | draft | passed |
| `askalert_visit_late_buyer` | draft | passed |
| `askalert_visit_late_vendor` | draft | passed |
| `askalert_visit_photo_ready` | draft | passed |
| `askalert_waiting_confirm` | draft | passed |
| `askalert_waiting_expired` | draft | passed |
