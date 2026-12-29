# WhatsApp messages and Meta templates

Every WhatsApp message the system can send, read from the code. Nothing here has been submitted to Meta, and the live database and the
Meta account were not read.

WhatsApp allows normal text only within 24 hours of the person's last message. After that only a template that Meta approved can go.

| | Messages |
|---|---|
| Sent only as an answer, inside 24 hours | 20 |
| Can go later, and has a template | 22 |
| Can go later, template MISSING | 20 |
| Has a template but nothing sends it on WhatsApp | 4 |
| **Total** | **66** |

The 20 MISSING messages need 13 templates, because some share one.

**Approval.** It is recorded in `whatsapp_templates.status` (Admin, WhatsApp templates). In the migrations `askalert_vendor_lead` and
`askalert_request_received` are `submitted` and all others are `draft`. None is `approved`. Check Admin for the live state: until a
row says approved, no message outside the 24 hours is sent.

**Category.** Every template and draft here is Utility, in English (`en`). None is Marketing. None is Authentication: sign-in and number
codes are started by the person on WhatsApp, so no code is ever sent first.

## Problems found while reading

**Problems 1 to 4 were fixed on 29 December 2026** (migration 433, scenario 504) and are kept here as they were found. The tables below still
describe the state before the fix: payout alerts and the free quote notice now go as normal text inside 24 hours, the STOP confirmation
arrives, and a notice the sender drops is recorded as skipped with the reason. A dropped notice still does not reach WhatsApp until its template is approved.

**Problems 5 and 6 were fixed the same day** (migration 434, scenarios 505 and 506). Booking and chat messages in quiet hours wait until those
hours end, and are dropped with a reason after the longest wait set in Usage costs and limits (12 hours). A message with no approved template
is now marked failed with the reason `no_template` (the tables below still say `skipped_no_template`), and Admin, Health shows how many messages
were not delivered, by reason. People without an account still get nothing until the templates in rows 32 to 35 are approved.

1. **A template ignores the test settings.** The check for the 24 hours comes before the check for live, shadow or allowlist. With an
   approved template, a message outside the 24 hours goes to a real person even when `WHATSAPP_REPLY_MODE` is `shadow` or `allowlist`, or
   `WHATSAPP_LIVE_ENABLED` is false. Leads and quotes check the settings earlier, but booking, plan, account and payout-account messages do not.
   Confirmed with a fake Meta. **Fix this before any template is marked approved.** (`packages/channels/src/whatsapp/send-gate.ts`)
2. **The payout-account alert fails when the vendor wrote in the last 24 hours.** The queued row has `templateName`, but the sender looks
   for `name` and fills it in only outside the window. The row fails with `template_name_invalid`. The one free quote notice for a buyer with
   no allowance left has the same shape. Confirmed for the payout alert with a fake Meta.
3. **The STOP confirmation never arrives.** The opt-out is saved first, then the sender skips the confirmation as `opted_out`. The opt-out
   itself works.
4. **Silently dropped, but recorded as sent.** Request and job updates are queued as normal text with no template. The delivery is marked
   `sent` when it is queued, then the sender skips it as `skipped_no_template`. Rows with "finding 4" below are affected, and so is the quotes
   notice while its template is not approved.
5. **Quiet hours.** Quotes and request updates wait until morning. Booking messages that are not urgent, and chat messages, are
   not sent on WhatsApp later: they are skipped, and the person has the app and push notices only.
6. **No other notice at all.** Waiting-request messages and the account link reminder go to people without an account, so when they are skipped
   nobody is told.
7. **Buttons that open the wrong place.** Many registered buttons open `https://www.askalert.com/app`, not the request or booking.

8. **Notices that list WhatsApp but never use it.** `payout.paid` and `payment.refund` name WhatsApp as a channel, and no code sends them there.
   The notice settings also name `askalert_refund`, `askalert_payment_received`, `askalert_booking_paid` and `askalert_plan_active`, which are
   not in the registry.

## Every message

"Yes" means it can be due more than 24 hours after the person last wrote. All of them stop after STOP, and staff taking over a chat stops
automatic messages in it.

### Answers to a message the person has just sent

| # | Message | Who gets it | What triggers it | After 24 hours? | Template | Today, with no approved template |
|---|---|---|---|---|---|---|
| 1 | Welcome and menu | Anyone | First message, or "menu" | No: it answers a message | Not needed | Sent as normal text |
| 2 | Guided request: each question and the summary | Buyer | Answers to the assistant | No: it answers a message | Not needed | Sent as normal text |
| 3 | Vendor sign-up questions | Vendor | "I offer a service" | No: it answers a message | Not needed | Sent as normal text |
| 4 | Offer to create or link an account | Buyer | Finishing a request without an account | No: it answers a message | Not needed | Sent as normal text |
| 5 | Phone number check: result of the code | Buyer, vendor | Sending a verification code | No: it answers a message | Not needed | Sent as normal text |
| 6 | Sign-in check ("Reply 1 to allow, 2 to block") and its answers | Buyer, vendor | Sending a sign-in code | No: it answers a message | Not needed | Sent as normal text |
| 7 | Password reset steps and link | Buyer, vendor | Asking to reset a password in WhatsApp | No: it answers a message | Not needed | Sent as normal text |
| 8 | Voice note read back ("I heard ...") | Buyer | Sending a voice note | No: it answers a message | Not needed | Sent as normal text |
| 9 | Which chat or lead is this about? | Buyer, vendor | A message that fits more than one chat | No: it answers a message | Not needed | Sent as normal text |
| 10 | "Sent" confirmation for a chat message, photo or voice note, with what it used | Buyer, vendor | Sending in a chat | No: it answers a message | Not needed | Sent as normal text |
| 11 | "Being checked", delivered or not accepted, for a photo or voice note | Buyer, vendor | The check of a photo or voice note ends | No: it answers a message | Not needed | Sent as normal text |
| 12 | A photo on a request was not accepted | Buyer | The check of a request photo | No: it answers a message | Not needed | Sent as normal text |
| 13 | Chat message could not reach the other side on WhatsApp | Buyer, vendor | The other side cannot get WhatsApp now | No: it answers a message | Not needed | Sent as normal text |
| 14 | Vendor quote steps: price, what is included, confirmation | Vendor | Tapping Quote, Ask or Decline | No: it answers a message | Not needed | Sent as normal text |
| 15 | Bank account steps ("add bank") | Vendor | Sending bank details to set up payouts | No: it answers a message | Not needed | Sent as normal text |
| 16 | Booking buttons: the answer after a tap | Buyer, vendor | Tapping a booking button | No: it answers a message | Not needed | Sent as normal text |
| 17 | Waiting for a person; too many messages; not understood | Anyone | HUMAN, many messages, or unclear text | No: it answers a message | Not needed | Sent as normal text |
| 18 | Out-of-hours reply from the desk | Buyer, vendor | A chat waits for staff while the desk is closed | No: it answers a message | Not needed | Sent as normal text |
| 19 | STOP confirmation | Anyone | STOP or UNSUBSCRIBE | No: it answers a message | Not needed | **Never delivered.** The person is marked as opted out first, then the sender skips opted-out people. See finding 3. |
| 20 | START confirmation | Anyone | START or SUBSCRIBE | No: it answers a message | Not needed | Sent as normal text |

### Requests and quotes, to the buyer

| # | Message | Who gets it | What triggers it | After 24 hours? | Template | Today, with no approved template |
|---|---|---|---|---|---|---|
| 21 | First quote, several quotes, shortlist ready, counter-offer update | Buyer | A quote or a counter-offer comes in | Yes: something else starts it | `askalert_quotes_ready` | Not sent. In the app, push and email have their own notices. The delivery is still recorded as sent (finding 4). |
| 22 | A vendor sent a quote, an updated quote or an inspection offer | Buyer | Vendor sends or changes an offer | Yes: something else starts it | `askalert_vendor_offer` | Not sent, with the reason `template_not_approved` on the delivery. App and push notices still go. |
| 23 | Request received | Buyer | Request created | Yes: something else starts it | **MISSING**: [draft](#askalert_request_update) | Silently dropped (finding 4). In-app notice only. |
| 24 | Vendors contacted | Buyer | Request sent to vendors | Yes: something else starts it | **MISSING**: [draft](#askalert_request_update) | Silently dropped (finding 4). App, push and email go. |
| 25 | Deal agreed | Buyer | Buyer accepts a quote | Yes: something else starts it | **MISSING**: [draft](#askalert_request_update) | Silently dropped (finding 4). App, push and email go. |
| 26 | On-site quote ready to approve | Buyer | Vendor sends the on-site quote | Yes: something else starts it | **MISSING**: [draft](#askalert_inspection_quote_ready) | Silently dropped (finding 4). App, push and email go. |
| 27 | Inspection scheduled | Buyer | Visit time set on a request | Yes: something else starts it | **MISSING**: [draft](#askalert_inspection_scheduled) | Silently dropped (finding 4). App, push and email go. |
| 28 | Check-in code ready | Buyer | Visit code created | Yes: something else starts it | **MISSING**: [draft](#askalert_booking_update) | Silently dropped (finding 4). App, push and email go. |
| 29 | Job started; job completed | Buyer | Vendor starts or ends the job | Yes: something else starts it | **MISSING**: [draft](#askalert_booking_update) | Silently dropped (finding 4). App, push and email go. |
| 30 | Review request | Buyer | Job completed | Yes: something else starts it | **MISSING**: [draft](#askalert_review_request) | Silently dropped (finding 4). App, push and email go. |
| 31 | Claim update | Buyer | Staff change the state of a claim | Yes: something else starts it | **MISSING**: [draft](#askalert_claim_update) | Silently dropped (finding 4). App, push and email go. |
| 32 | Waiting request: one detail is still needed | Buyer | Account linked, but the service is not known | Yes: something else starts it | **MISSING**: [draft](#askalert_waiting_detail) | Not sent; the send is marked `skipped_no_template`. Nothing else tells the buyer, and the request keeps waiting. |
| 33 | Waiting request: should we still send it? | Buyer | Account linked more than 48 hours after the request | Yes: something else starts it | `askalert_waiting_confirm` | Not sent, marked `skipped_no_template`. Nothing else tells the buyer. |
| 34 | Waiting request expired | Buyer | No account linked in time | Yes: something else starts it | `askalert_waiting_expired` | Not sent, marked `skipped_no_template`. Nothing else tells the buyer: there is no account to notify. |
| 35 | Account link reminder | Buyer | 24 and 72 hours after a request with no account | Yes: something else starts it | `askalert_account_link_reminder` | Not sent, marked `skipped_no_template`. Almost every one falls outside the window, so in practice none arrive. |

### Leads and quotes, to the vendor

| # | Message | Who gets it | What triggers it | After 24 hours? | Template | Today, with no approved template |
|---|---|---|---|---|---|---|
| 36 | New lead | Vendor | A request matches the vendor | Yes: something else starts it | `askalert_vendor_lead` | Not queued (`no_approved_template`). Push, then email, are used instead. |
| 37 | Quote accepted | Vendor | Buyer accepts a quote | Never sent on WhatsApp | Registered but unused: `askalert_quote_accepted` | In-app, push or email notices only |
| 38 | Lead reminder; daily list of open leads | Vendor | None in the code | Never sent on WhatsApp | Registered but unused: `askalert_vendor_lead_reminder`, `askalert_vendor_lead_digest` | In-app, push or email notices only |

### Chat between buyer and vendor

| # | Message | Who gets it | What triggers it | After 24 hours? | Template | Today, with no approved template |
|---|---|---|---|---|---|---|
| 39 | Chat message or vendor question | Buyer, vendor | The other side writes in the chat | Yes: something else starts it | **MISSING**: [draft](#askalert_chat_message) | Not queued (`window_closed_or_unavailable`). The person sees it in the app and by push. Someone who wrote from WhatsApp is told their message waits in the app. |
| 40 | Photo or voice note in a chat | Buyer, vendor | The other side sends a photo or voice note | Yes: something else starts it | `askalert_chat_media` | Not queued. App and push notices go. |
| 41 | A reply typed by staff in the WhatsApp desk | Buyer, vendor | Staff press Send | Yes: something else starts it | **MISSING**: [draft](#askalert_staff_reply) | The reply is marked `skipped_no_template` in the desk. Staff see it only if they look at the message state. |

### Bookings and payments

| # | Message | Who gets it | What triggers it | After 24 hours? | Template | Today, with no approved template |
|---|---|---|---|---|---|---|
| 42 | Payment due (inspection fee, job price, next payment) | Buyer | Booking opened, price agreed, or fee unpaid | Yes: something else starts it | `askalert_payment_due` | Marked `skipped_no_template`. App and push have their own notices. |
| 43 | Inspection can be skipped: your answer | Buyer, vendor | Either side asks to skip the inspection | Yes: something else starts it | `askalert_inspection_choice` (vendor copy `askalert_inspection_choice_vendor`) | Marked `skipped_no_template`. App and push go. |
| 44 | Job price, fixed price or counter-offer to answer | Buyer, vendor | Price sent, or countered | Yes: something else starts it | `askalert_job_price_ready` (vendor copy `askalert_job_price_ready_vendor`) | Marked `skipped_no_template`. App and push go. |
| 45 | Inspection fee received | Buyer | Inspection fee paid | Yes: something else starts it | `askalert_inspection_fee_receipt` | Marked `skipped_no_template`. App and push go. |
| 46 | Job payment received, booking confirmed | Buyer | Job paid | Yes: something else starts it | `askalert_booking_confirmed` | Marked `skipped_no_template`. App and push go. |
| 47 | Booking paid | Vendor | Buyer pays | Yes: something else starts it | `askalert_payment_received_vendor` | Marked `skipped_no_template`. App and push go. |
| 48 | Extra work to approve | Buyer | Vendor asks for more money for extra work | Yes: something else starts it | `askalert_change_request` | Marked `skipped_no_template`. App and push go. |
| 49 | Job marked done: please confirm | Buyer | Vendor marks the job done, and the reminder | Yes: something else starts it | `askalert_job_done_confirm` | Marked `skipped_no_template`. App and push go. |
| 50 | Inspection reminder and new visit time | Buyer, vendor | Visit set or moved; 24 h, 2 h, 1 h before and at the time | Yes: something else starts it | `askalert_inspection_reminder` (vendor copy `askalert_inspection_reminder_vendor`) | Marked `skipped_no_template`. App and push go. |
| 51 | The visit is late | Buyer | Vendor has not checked in | Yes: something else starts it | `askalert_visit_late_buyer` | Marked `skipped_no_template`. App and push go. |
| 52 | The buyer is waiting for you | Vendor | Vendor has not checked in | Yes: something else starts it | `askalert_visit_late_vendor` | Marked `skipped_no_template`. App and push go. |
| 53 | Photo of who is coming | Buyer | Vendor sends the visit photo | Yes: something else starts it | `askalert_visit_photo_ready` | Marked `skipped_no_template`. App and push go. |
| 54 | Refund notice | Buyer | A payment is refunded | Yes: something else starts it | **MISSING**: [draft](#askalert_refund_update) | Not queued: "info" messages are skipped outside the window. App and push go. |
| 55 | Booking cancelled | Buyer, vendor | Booking cancelled | Yes: something else starts it | **MISSING**: [draft](#askalert_booking_cancelled) | Not queued. Only the in-app notice goes, with no push. |
| 56 | Missed visit, or a visit under review | Buyer, vendor | No-show, no evidence, or two different accounts | Yes: something else starts it | **MISSING**: [draft](#askalert_booking_update) | Not queued. App and push go. |
| 57 | Visit change asked for or declined; vendor arrived; viewing marked; new date offered | Buyer, vendor | Those booking steps | Yes: something else starts it | **MISSING**: [draft](#askalert_booking_update) | Not queued. App and push go. |
| 58 | Extra work approved or declined; visit done; buyer ready; photo needed or refused | Vendor | Those booking steps | Yes: something else starts it | **MISSING**: [draft](#askalert_booking_update) | Not queued. App and push go. |
| 59 | Payout sent | Vendor | Payout paid to the bank | Never sent on WhatsApp | Registered but unused: `askalert_payout_sent` | In-app, push or email notices only |
| 60 | Payout account changed | Vendor | Bank account changed | Yes: something else starts it | `askalert_bank_changed` | Marked `skipped_no_template`; the alert itself is recorded as done. App and push go. **Inside** the window it fails too (finding 2). |
| 61 | Result of the bank account check | Vendor | Staff approve or refuse an account sent on WhatsApp | Yes: something else starts it | **MISSING**: [draft](#askalert_bank_review_result) | Waits until the vendor writes again, then goes. App and push go at once. |

### Account and plan

| # | Message | Who gets it | What triggers it | After 24 hours? | Template | Today, with no approved template |
|---|---|---|---|---|---|---|
| 62 | Plan ends soon | Buyer, vendor | Plan reminder days | Yes: something else starts it | `askalert_plan_ending` | Not queued. App and email go. |
| 63 | Plan ended | Buyer, vendor | Plan end date passes | Yes: something else starts it | `askalert_plan_ended` | Not queued. App and email go. |
| 64 | Two-factor turned on or off; two-factor reset waiting | Buyer, vendor, staff | Security change | Yes: something else starts it | **MISSING**: [draft](#askalert_security_notice) | Not queued. Email goes. |
| 65 | Password changed ("Not you? Reply BLOCK") | Buyer, vendor | Password reset completed on WhatsApp | Yes: something else starts it | **MISSING**: [draft](#askalert_security_notice) | Not queued. Email goes. |
| 66 | Number verified; vendor approved; more details needed; document expires soon; referral reward | Buyer, vendor | None on WhatsApp | Never sent on WhatsApp | Registered but unused: `askalert_account_verified`, `askalert_vendor_approved`, `askalert_vendor_needs_info`, `askalert_vendor_document_expiring`, `askalert_plug_reward_earned` | In-app, push or email notices only |

## Drafts for the MISSING messages

Ready to submit: category Utility, language `en`, named variables, no header or footer. After approval each new one also needs a row in the
registry and a code change to use it. No draft shows a budget or a commission rate.

### `askalert_chat_message`
<a id="askalert_chat_message"></a>
For: Buyer, vendor. Status: new. Used by 1 row above.

```
{{name}} sent you a message on AskAlert about {{topic}}. Open the chat to read it and reply: {{chat_url}}. Reply STOP to stop messages.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `topic` | AC servicing |
| `chat_url` | https://www.askalert.com/app/chat/open/?id=3f1c2a4e-0000-4000-8000-000000000000 |

Buttons: None.

One template for buyers and vendors. The message text itself is left out: it can hold anything, and Meta may refuse it.

### `askalert_staff_reply`
<a id="askalert_staff_reply"></a>
For: Buyer, vendor. Status: new. Used by 1 row above.

```
Hi {{name}}, the AskAlert team has replied to the question you sent us. Reply YES here to read the answer.
```

| Variable | Sample |
|---|---|
| `name` | Ada |

Buttons: Quick reply: "Yes, show me".

Once the person answers, the 24 hours open again and the staff reply can go.

### `askalert_request_update`
<a id="askalert_request_update"></a>
For: Buyer. Status: new. Used by 3 rows above.

```
Hi {{name}}, an update on your AskAlert request {{request_ref}}: {{update}}. Open it here: {{request_url}}. Reply STOP to stop messages.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `request_ref` | WA-99YVPZ |
| `update` | we asked vendors for quotes |
| `request_url` | https://www.askalert.com/app/request/open/?id=3f1c2a4e-0000-4000-8000-000000000000 |

Buttons: None.

`update` is one of three fixed texts: "we received it", "we asked vendors for quotes", "you agreed a deal with a vendor". `askalert_request_received` exists in the registry (marked submitted) and can serve the first one if it is approved.

### `askalert_booking_update`
<a id="askalert_booking_update"></a>
For: Buyer, vendor. Status: new. Used by 5 rows above.

```
Hi {{name}}, an update on booking {{booking_ref}} for {{service}}: {{update}}. Open it here: {{booking_url}}. Reply STOP to stop messages.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `booking_ref` | BK-936324 |
| `service` | AC servicing |
| `update` | the vendor asked to change the visit time |
| `booking_url` | https://www.askalert.com/app/requests/detail/?id=3f1c2a4e-0000-4000-8000-000000000000 |

Buttons: None.

`update` is always one of our own fixed texts, never something a person typed. It covers six rows of the table.

### `askalert_booking_cancelled`
<a id="askalert_booking_cancelled"></a>
For: Buyer, vendor. Status: new. Used by 1 row above.

```
Hi {{name}}, booking {{booking_ref}} for {{service}} was cancelled. If a payment was made, the booking page shows what happens next: {{booking_url}}. Reply STOP to stop messages.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `booking_ref` | BK-936324 |
| `service` | AC servicing |
| `booking_url` | https://www.askalert.com/app/requests/detail/?id=3f1c2a4e-0000-4000-8000-000000000000 |

Buttons: None.

### `askalert_refund_update`
<a id="askalert_refund_update"></a>
For: Buyer. Status: new. Used by 1 row above.

```
Hi {{name}}, a refund of {{amount}} for booking {{booking_ref}} was started. Banks can take a few working days. See the details here: {{booking_url}}. Reply STOP to stop messages.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `amount` | NGN 5,000 |
| `booking_ref` | BK-936324 |
| `booking_url` | https://www.askalert.com/app/requests/detail/?id=3f1c2a4e-0000-4000-8000-000000000000 |

Buttons: None.

The amount is what goes back to this buyer.

### `askalert_waiting_detail`
<a id="askalert_waiting_detail"></a>
For: Buyer. Status: new. Used by 1 row above.

```
Hi {{name}}, your AskAlert account is linked. One detail is still needed before request {{request_ref}} can go to vendors: which {{category}} service do you need? Reply here with the service.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `request_ref` | WA-99YVPZ |
| `category` | cleaning |

Buttons: None.

### `askalert_security_notice`
<a id="askalert_security_notice"></a>
For: Buyer, vendor, staff. Status: registered, not used by the code. Used by 2 rows above.

```
Hi {{name}}, {{change}} on your AskAlert account. If this was not you, reset your password now: {{reset_url}}. Reply STOP to stop messages.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `change` | two-factor authentication was turned off |
| `reset_url` | https://www.askalert.com/auth/forgot-password/ |

Buttons: None.

`change` is one of four fixed texts: two-factor turned on, turned off, reset asked for, password changed.

### `askalert_bank_review_result`
<a id="askalert_bank_review_result"></a>
For: Vendor. Status: registered, not used by the code. Used by 1 row above.

```
Hi {{name}}, we checked the payout account ending {{last4}} that you sent on WhatsApp. The result is: {{result}}. Open AskAlert to finish setting it up or to try another account.
```

| Variable | Sample |
|---|---|
| `name` | Chidi |
| `last4` | 0004 |
| `result` | approved, you can finish setup now |

Buttons: Link: "Finish setup", https://www.askalert.com/vendor/account/payout/.

### `askalert_inspection_scheduled`
<a id="askalert_inspection_scheduled"></a>
For: Buyer. Status: registered, not used by the code. Used by 1 row above.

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

Buttons: Link: "View inspection", https://www.askalert.com/app.

### `askalert_inspection_quote_ready`
<a id="askalert_inspection_quote_ready"></a>
For: Buyer. Status: registered, not used by the code. Used by 1 row above.

```
Hi {{name}}, {{vendor_first_name}} has submitted the on-site quote of {{amount}} for request {{request_ref}}. Review and approve or decline it in the app.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `vendor_first_name` | Chidi |
| `amount` | NGN 45,000 |
| `request_ref` | WA-99YVPZ |

Buttons: Link: "Review quote", https://www.askalert.com/app.

### `askalert_review_request`
<a id="askalert_review_request"></a>
For: Buyer. Status: registered, not used by the code. Used by 1 row above.

```
Hi {{name}}, how did {{vendor_first_name}} do on booking {{booking_ref}}? Tap below to leave a quick rating.
```

| Variable | Sample |
|---|---|
| `name` | Ada |
| `vendor_first_name` | Chidi |
| `booking_ref` | BK-100 |

Buttons: Link: "Rate job", https://www.askalert.com/app.

The registered text ends with "and help other buyers". It is left out here because Meta may read it as marketing. Change the row in the registry the same way.

### `askalert_claim_update`
<a id="askalert_claim_update"></a>
For: Buyer. Status: registered, not used by the code. Used by 1 row above.

```
Update on claim {{claim_ref}}: {{status_text}}. Open the claim for next steps.
```

| Variable | Sample |
|---|---|
| `claim_ref` | CL-100 |
| `status_text` | Under review |

Buttons: Link: "View claim", https://www.askalert.com/app.

## Templates the code uses today

| Template | For | Status in the code | Body | Samples | Buttons |
|---|---|---|---|---|---|
| `askalert_account_link_reminder` | buyer | draft | Hi {{name}}, request {{request_ref}} is saved and will go to vendors once your account is linked. Create your account: {{claim_url}}. Reply STOP to stop messages. | name: Ada; claim_url: https://www.askalert.com/auth/claim/?token=example; request_ref: WA-99YVPZ | None |
| `askalert_bank_changed` | vendor | draft | Hi {{name}}, the payout account on your AskAlert profile was changed to one ending {{last4}}. Payouts are paused until {{until}} as a safety check. If this was not you, open AskAlert now to review it. | name: Chidi; last4: 4821; until: 14 Dec, 10:00 AM | Link: "Review account", https://www.askalert.com/vendor/account/payout |
| `askalert_booking_confirmed` | buyer | draft | Booking {{booking_ref}} is confirmed: {{service}} on {{date}} in {{location}}. Open your booking for details. | date: 20 Dec; service: catering; location: Lekki Phase 1; booking_ref: BK-100 | Link: "View booking", https://www.askalert.com/app |
| `askalert_change_request` | buyer | draft | Hi {{name}}, {{vendor_first_name}} asks for {{amount}} more for extra work on {{service}}. Open the request to approve or decline. | name: Ada; amount: NGN 8,000; service: AC servicing; vendor_first_name: Chidi | Link: "Review request", https://www.askalert.com/app |
| `askalert_chat_media` | both | draft | {{name}} sent you a {{kind}} in your AskAlert chat. Open it here: {{chat_url}} | kind: photo; name: Ada; chat_url: https://www.askalert.com/app/chat/open/?id=3f1c2a4e-0000-4000-8000-000000000000 | None |
| `askalert_inspection_choice` | both | draft | Hi {{name}}, about your {{service}} booking: the inspection step can be skipped if you both agree. Open the request to answer. | name: Ada; service: AC servicing | Link: "Open request", https://www.askalert.com/app |
| `askalert_inspection_choice_vendor` | vendor | draft | Hi {{name}}, about the {{service}} booking: the inspection step can be skipped if you both agree. Open the booking to answer. | name: Fakecool Services; service: AC servicing | Link: "Open booking", https://www.askalert.com/vendor/bookings/detail/?id={{1}} |
| `askalert_inspection_fee_receipt` | buyer | draft | Hi {{name}}, we received your inspection fee of {{amount}} for booking {{booking_ref}} ({{service}}). Your inspection with {{vendor_first_name}} is set for {{visit_when}}. | name: Ada; amount: NGN 5,000; service: AC servicing; visit_when: 13 Dec at 10:00 AM; booking_ref: BK-936324; vendor_first_name: Chidi | Link: "View booking", https://www.askalert.com/app/requests |
| `askalert_inspection_reminder` | both | draft | Hi {{name}}, a reminder: your inspection for {{service}} is on {{visit_date}} at {{visit_time}}. | name: Ada; service: AC servicing; visit_date: 10 Dec; visit_time: 10:00 AM | Link: "Open request", https://www.askalert.com/app |
| `askalert_inspection_reminder_vendor` | vendor | draft | Hi {{name}}, a reminder: you have an inspection for {{service}} on {{visit_date}} at {{visit_time}}. | name: Fakecool Services; service: AC servicing; visit_date: 10 Dec; visit_time: 10:00 AM | Link: "Open booking", https://www.askalert.com/vendor/bookings/detail/?id={{1}} |
| `askalert_job_done_confirm` | buyer | draft | Hi {{name}}, {{vendor_first_name}} marked your {{service}} job as done. Please confirm it, or report an issue, in the app. | name: Ada; service: AC servicing; vendor_first_name: Chidi | Link: "Confirm or report", https://www.askalert.com/app |
| `askalert_job_price_ready` | buyer | draft | Hi {{name}}, {{vendor_first_name}} sent a job price of {{amount}} for {{service}}. Open the request to accept, negotiate or decline. | name: Ada; amount: NGN 45,000; service: AC servicing; vendor_first_name: Chidi | Link: "See job price", https://www.askalert.com/app |
| `askalert_job_price_ready_vendor` | vendor | draft | Hi {{name}}, the customer replied about your job price for {{service}}. Open the booking to review it. | name: Fakecool Services; service: AC servicing | Link: "Open booking", https://www.askalert.com/vendor/bookings/detail/?id={{1}} |
| `askalert_payment_due` | buyer | draft | Hi {{name}}, a payment of {{amount}} for {{service}} is due. Check the breakdown and pay on AskAlert. | name: Ada; amount: NGN 5,000; service: AC servicing | Link: "Pay now", https://www.askalert.com/app |
| `askalert_payment_received_vendor` | vendor | draft | Payment received for booking {{booking_ref}} ({{amount}}). Open your vendor hub to view the booking schedule and next steps. | amount: NGN 45,000; booking_ref: BK-100 | Link: "View booking", https://www.askalert.com/vendor |
| `askalert_plan_ended` | both | draft | Hi {{name}}, your AskAlert {{plan_name}} plan ended on {{end_date}}. To renew, open {{plan_url}}. Reply STOP to stop messages. | name: Ada; end_date: 12 Jan 2027; plan_url: https://www.askalert.com/app/plan/; plan_name: Starter | None |
| `askalert_plan_ending` | both | draft | Hi {{name}}, your AskAlert {{plan_name}} plan ends on {{end_date}}. It does not renew automatically. To renew, open {{plan_url}}. Reply STOP to stop messages. | name: Ada; end_date: 12 Jan 2027; plan_url: https://www.askalert.com/app/plan/; plan_name: Starter | None |
| `askalert_quotes_ready` | buyer | draft | Hi {{name}}, {{count}} vendors have replied to your request {{request_ref}}. Review and compare their quotes in the app. | name: Ada; count: 3; request_ref: WA-99YVPZ | Link: "Review quotes", https://www.askalert.com/app |
| `askalert_vendor_lead` | vendor | submitted | New AskAlert lead {{lead_ref}}: a buyer needs {{service}} for {{quantity_text}} in {{location}}. Please reply below to quote, use your rate card, or decline this lead. | service: catering; lead_ref: LEAD-100; location: Lekki Phase 1; quantity_text: 250 guests | Quick reply: "Quote"; Quick reply: "Use my rate card"; Quick reply: "Decline" |
| `askalert_vendor_offer` | buyer | draft | Update on your AskAlert request {{request_title}}: {{vendor_name}} has sent a {{offer_kind}} for {{total}}. Open AskAlert to review it. | total: ₦45,000; offer_kind: quote; vendor_name: Fakecool Services; request_title: Generator repair | Link: "View request", https://www.askalert.com/app/request/open/?id={{1}} |
| `askalert_visit_late_buyer` | buyer | draft | Hi {{name}}, {{vendor_first_name}} has not checked in yet for your {{service}} inspection set for {{visit_time}}. You can ask them where they are on AskAlert chat. Nothing is cancelled automatically. | name: Ada; service: AC servicing; visit_time: 10:00 AM; vendor_first_name: Chidi | Link: "Open request", https://www.askalert.com/app/requests |
| `askalert_visit_late_vendor` | vendor | draft | Hi {{name}}, the buyer is waiting for your {{service}} inspection that was set for {{visit_time}}. Please check in on AskAlert, or message the buyer to say when you will arrive. | name: Chidi; service: AC servicing; visit_time: 10:00 AM | Link: "Open booking", https://www.askalert.com/vendor/bookings |
| `askalert_visit_photo_ready` | buyer | draft | Hi {{name}}, {{vendor_first_name}} sent a photo of who is coming for {{service}}, booking {{booking_ref}}. Open the booking to check it before they arrive. | name: Ada; service: AC servicing; booking_ref: BK-936324; vendor_first_name: Chidi | Link: "See who is coming", https://www.askalert.com/app/requests |
| `askalert_waiting_confirm` | buyer | draft | Hi {{name}}, your AskAlert account is linked. Request {{request_ref}} has been saved for a while. Should we still send it to vendors? Reply YES or NO. | name: Ada; request_ref: WA-99YVPZ | None |
| `askalert_waiting_expired` | buyer | draft | Hi {{name}}, request {{request_ref}} was not sent to vendors because no account was linked in time, so it has expired. Message us again if you still need it. | name: Ada; request_ref: WA-99YVPZ | None |

`askalert_chat_media` ends with a variable, which Meta often refuses. If it does, add a short closing sentence and change the row the same
way. The vendor copies are used only after a super admin marks them approved: see `docs/vendor-whatsapp-template-copies.md`.

## Registered, but no WhatsApp message uses them

| Template | For | Status in the code | Body | Samples | Buttons |
|---|---|---|---|---|---|
| `askalert_account_verified` | buyer | draft | Hi {{name}}, your WhatsApp number is now verified on AskAlert. Open the app to track your requests or start a new one. | name: Ada | Link: "Open AskAlert", https://www.askalert.com/app |
| `askalert_balance_due` | buyer | draft | Hi {{name}}, a balance payment of {{amount}} is due for booking {{booking_ref}} ({{service}}) by {{due_date}}. Complete it safely in the app. | name: Ada; amount: NGN 30,000; service: catering; due_date: 18 Dec; booking_ref: BK-100 | Link: "Pay balance", https://www.askalert.com/app |
| `askalert_job_reminder` | buyer | draft | Reminder: your {{service}} is scheduled for {{date}} at {{time}}. Booking {{booking_ref}}. | date: 20 Dec; time: 14:00; service: catering; booking_ref: BK-100 | None |
| `askalert_payment_update` | buyer | draft | Update on booking {{booking_ref}}: {{status_text}}. | booking_ref: BK-100; status_text: Payment received | Link: "View booking", https://www.askalert.com/app |
| `askalert_payout_sent` | vendor | draft | A payout of {{amount}} for booking {{booking_ref}} has been sent to your bank account ending in {{bank_last4}}. | amount: NGN 40,500; bank_last4: 4321; booking_ref: BK-100 | Link: "View payouts", https://www.askalert.com/vendor |
| `askalert_plug_reward_earned` | both | draft | Hi {{name}}, your referral reward of {{reward_text}} has been credited to your AskAlert account. Open the app to view your balance. | name: Ada; reward_text: NGN 2,000 credit | Link: "View balance", https://www.askalert.com/app |
| `askalert_plug_reward_earned_vendor` | vendor | draft | Hi {{name}}, a referral reward has been credited to your AskAlert account. Open AskAlert to view your balance. | name: Fakecool Services | Link: "View balance", https://www.askalert.com/vendor/account/ |
| `askalert_quote_accepted` | vendor | draft | Good news {{business_name}}, your quote for {{service}} was accepted. Booking reference: {{booking_ref}} for {{date}} in {{location}}. | date: 20 Dec; service: plumbing; location: Lekki Phase 1; booking_ref: BK-100; business_name: Lekki Rapid Plumbers | Link: "View booking", https://www.askalert.com/vendor |
| `askalert_request_expired` | buyer | draft | Hi {{name}}, we did not receive vendor replies yet for request {{request_ref}} ({{service}}). You can widen your search area or edit the request in the app. | name: Ada; service: plumbing; request_ref: WA-99YVPZ | Link: "Update request", https://www.askalert.com/app |
| `askalert_request_received` | buyer | submitted | Hi {{name}}, we have received your request {{request_ref}} for {{service}} in {{location}}. We are contacting vendors now and will update you here. | name: Ada; service: catering; location: Lekki Phase 1; request_ref: WA-99YVPZ | Link: "View request", https://www.askalert.com/app |
| `askalert_signin_link` | buyer | draft | Update on your AskAlert account request {{request_ref}}: your access link is ready for {{name}}. Open the app to view your account details. | name: Ada; request_ref: ACC-1042 | Link: "View account", https://www.askalert.com/app |
| `askalert_vendor_approved` | vendor | draft | Congratulations {{business_name}}, your AskAlert vendor profile is approved. You can now receive buyer leads in {{area}}. | area: Lekki; business_name: Lekki Rapid Plumbers | Link: "Open vendor hub", https://www.askalert.com/vendor |
| `askalert_vendor_document_expiring` | vendor | draft | Hi {{business_name}}, your {{document_label}} on AskAlert expires on {{expiry_date}}. Upload a renewed copy to keep receiving leads. | expiry_date: 31 Dec 2026; business_name: Lekki Rapid Plumbers; document_label: Trade licence | Link: "Update document", https://www.askalert.com/vendor/onboarding |
| `askalert_vendor_lead_digest` | vendor | draft | AskAlert vendor status update for {{business_name}}: you have {{count}} assigned open tickets in {{area}} pending a response. Check your active queue in the vendor portal. | area: Lekki; count: 4; business_name: Lekki Rapid Plumbers | Link: "Open vendor portal", https://www.askalert.com/vendor |
| `askalert_vendor_lead_reminder` | vendor | draft | Reminder: lead {{lead_ref}} ({{service}}, {{location}}) is still open. Quote by {{deadline}} to stay in the running. | service: catering; deadline: 6pm; lead_ref: LEAD-100; location: Lekki Phase 1 | Quick reply: "Quote"; Quick reply: "Decline" |
| `askalert_vendor_needs_info` | vendor | draft | Hi {{business_name}}, we need one more detail to finish reviewing your AskAlert vendor profile: {{item_label}}. Open your onboarding checklist to update it. | item_label: ID document; business_name: Lekki Rapid Plumbers | Link: "Fix item", https://www.askalert.com/vendor/onboarding |
