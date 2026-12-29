# WhatsApp messages and Meta templates

What is live in Meta, what is missing, and which message uses which template. The live list is the one copied from WhatsApp Manager on
29 December 2026: **43 templates, all Active** (42 named `askalert_` and `hello_world`). WhatsApp Manager was not read by a program.

WhatsApp allows normal text only within 24 hours of the person's last message. After that only a template that Meta approved can go.

| | Templates |
|---|---|
| Live, and a message uses it | 21 |
| Live and in our registry, but no message uses it yet | 11 |
| Live, stopped: Meta changed its category to Marketing | 1 (`askalert_account_link_reminder`) |
| Live, unknown to the code | 10 |
| **Live in total** | **43** |
| Not live, to submit | 12 |

## How a live template is filled

The live texts use numbered variables. The registry (`whatsapp_templates`) keeps the same text with a name in each place, and
`variable_names` gives the order: the first name is `{{1}}`, the second `{{2}}`. The sender builds the list in that order and sends it by
position, with no parameter names. Extra values are ignored, and a missing one stops the send. A template with *named* variables in Meta
would be refused, so **always submit numbered variables**.

- Buttons: the paste does not show them. After the first **Sync now** the sender follows the buttons Meta has. Until then it uses ours.
- A value may be 60 characters. A link to one of our own pages may be 200.

## Checks that run by themselves (migration 499)

- **Sync now** (Admin, WA templates) stores each live text, category, status, buttons and variable style. The page shows them next to ours, with
  "Differs from our text" and a category flag, and lists the live templates the code does not use.
- If the live category is not ours, the template is switched off, nobody can switch it on by hand, and Admin, Health turns red. When Meta puts the
  category back, the next sync switches it on again.
- After a full sync, a template Meta no longer has goes back to draft.
- An approved template still obeys the pilot settings: with `WHATSAPP_REPLY_MODE=allowlist` it goes only to numbers on `WHATSAPP_ALLOWLIST`
  (scenario 587).

## Missing: the submit-only list

Submit these 12 and nothing else. Texts and samples are in [META_TEMPLATE_SUBMISSION.md](META_TEMPLATE_SUBMISSION.md).

- In the registry: `askalert_chat_media`, `askalert_plan_ending`, `askalert_plan_ended`, `askalert_security_notice`, and
  `askalert_request_saved`, the Utility replacement for `askalert_account_link_reminder`.
- Not in the registry yet, so each also needs a registry row and code: `askalert_chat_message`, `askalert_booking_update`, `askalert_booking_cancelled`, `askalert_refund_update`, `askalert_waiting_detail`, `askalert_staff_reply`, `askalert_request_update`.

Do not redraft or submit again anything that is live.

## Every message that can be due after 24 hours

The answers to a message someone just sent (menu, questions, codes, STOP and START) are normal text and need no template. They are rows 1 to 20
of the earlier list and are left out here.

### Requests and quotes, to the buyer

| # | Message | Who gets it | What triggers it | Template | State |
|---|---|---|---|---|---|
| 21 | First quote, several quotes, shortlist ready, counter-offer update | Buyer | A quote or a counter-offer comes in | `askalert_quotes_ready` | **Live** and used |
| 22 | A vendor sent a quote, an updated quote or an inspection offer | Buyer | Vendor sends or changes an offer | `askalert_vendor_offer` | **Live** and used |
| 23 | Request received | Buyer | Request created | `askalert_request_received` | **Live**, but no message uses it yet: needs code |
| 24 | Vendors contacted | Buyer | Request sent to vendors | `askalert_request_update` | Not live. Submit, then a registry row and code |
| 25 | Deal agreed | Buyer | Buyer accepts a quote | `askalert_request_update` | Not live. Submit, then a registry row and code |
| 26 | On-site quote ready to approve | Buyer | Vendor sends the on-site quote | `askalert_inspection_quote_ready` | **Live**, but no message uses it yet: needs code |
| 27 | Inspection scheduled | Buyer | Visit time set on a request | `askalert_inspection_scheduled` | **Live**, but no message uses it yet: needs code |
| 28 | Check-in code ready | Buyer | Visit code created | `askalert_booking_update` | Not live. Submit, then a registry row and code |
| 29 | Job started; job completed | Buyer | Vendor starts or ends the job | `askalert_booking_update` | Not live. Submit, then a registry row and code |
| 30 | Review request | Buyer | Job completed | `askalert_review_request` | **Live**, but no message uses it yet: needs code |
| 31 | Claim update | Buyer | Staff change the state of a claim | `askalert_claim_update` | **Live**, but no message uses it yet: needs code |
| 32 | Waiting request: one detail is still needed | Buyer | Account linked, but the service is not known | `askalert_waiting_detail` | Not live. Submit, then a registry row and code |
| 33 | Waiting request: should we still send it? | Buyer | Account linked more than 48 hours after the request | `askalert_waiting_confirm` | **Live** and used |
| 34 | Waiting request expired | Buyer | No account linked in time | `askalert_waiting_expired` | **Live** and used |
| 35 | Account link reminder | Buyer | 24 and 72 hours after a request with no account | `askalert_request_saved` | Not live. Submit; the code is ready |

### Leads and quotes, to the vendor

| # | Message | Who gets it | What triggers it | Template | State |
|---|---|---|---|---|---|
| 36 | New lead | Vendor | A request matches the vendor | `askalert_vendor_lead` | **Live** and used |
| 37 | Quote accepted | Vendor | Buyer accepts a quote | None | Never sent on WhatsApp |
| 38 | Lead reminder; daily list of open leads | Vendor | None in the code | None | Never sent on WhatsApp |

### Chat between buyer and vendor

| # | Message | Who gets it | What triggers it | Template | State |
|---|---|---|---|---|---|
| 39 | Chat message or vendor question | Buyer, vendor | The other side writes in the chat | `askalert_chat_message` | Not live. Submit, then a registry row and code |
| 40 | Photo or voice note in a chat | Buyer, vendor | The other side sends a photo or voice note | `askalert_chat_media` | Not live. Submit; the code is ready |
| 41 | A reply typed by staff in the WhatsApp desk | Buyer, vendor | Staff press Send | `askalert_staff_reply` | Not live. Submit, then a registry row and code |

### Bookings and payments

| # | Message | Who gets it | What triggers it | Template | State |
|---|---|---|---|---|---|
| 42 | Payment due (inspection fee, job price, next payment) | Buyer | Booking opened, price agreed, or fee unpaid | `askalert_payment_due` | **Live** and used |
| 43 | Inspection can be skipped: your answer | Buyer, vendor | Either side asks to skip the inspection | `askalert_inspection_choice` (vendor copy `askalert_inspection_choice_vendor`) | **Live** and used |
| 44 | Job price, fixed price or counter-offer to answer | Buyer, vendor | Price sent, or countered | `askalert_job_price_ready` (vendor copy `askalert_job_price_ready_vendor`) | **Live** and used |
| 45 | Inspection fee received | Buyer | Inspection fee paid | `askalert_inspection_fee_receipt` | **Live** and used |
| 46 | Job payment received, booking confirmed | Buyer | Job paid | `askalert_booking_confirmed` | **Live** and used |
| 47 | Booking paid | Vendor | Buyer pays | `askalert_payment_received_vendor` | **Live** and used |
| 48 | Extra work to approve | Buyer | Vendor asks for more money for extra work | `askalert_change_request` | **Live** and used |
| 49 | Job marked done: please confirm | Buyer | Vendor marks the job done, and the reminder | `askalert_job_done_confirm` | **Live** and used |
| 50 | Inspection reminder and new visit time | Buyer, vendor | Visit set or moved; 24 h, 2 h, 1 h before and at the time | `askalert_inspection_reminder` (vendor copy `askalert_inspection_reminder_vendor`) | **Live** and used |
| 51 | The visit is late | Buyer | Vendor has not checked in | `askalert_visit_late_buyer` | **Live** and used |
| 52 | The buyer is waiting for you | Vendor | Vendor has not checked in | `askalert_visit_late_vendor` | **Live** and used |
| 53 | Photo of who is coming | Buyer | Vendor sends the visit photo | `askalert_visit_photo_ready` | **Live** and used |
| 54 | Refund notice | Buyer | A payment is refunded | `askalert_refund_update` | Not live. Submit, then a registry row and code |
| 55 | Booking cancelled | Buyer, vendor | Booking cancelled | `askalert_booking_cancelled` | Not live. Submit, then a registry row and code |
| 56 | Missed visit, or a visit under review | Buyer, vendor | No-show, no evidence, or two different accounts | `askalert_booking_update` | Not live. Submit, then a registry row and code |
| 57 | Visit change asked for or declined; vendor arrived; viewing marked; new date offered | Buyer, vendor | Those booking steps | `askalert_booking_update` | Not live. Submit, then a registry row and code |
| 58 | Extra work approved or declined; visit done; buyer ready; photo needed or refused | Vendor | Those booking steps | `askalert_booking_update` | Not live. Submit, then a registry row and code |
| 59 | Payout sent | Vendor | Payout paid to the bank | None | Never sent on WhatsApp |
| 60 | Payout account changed | Vendor | Bank account changed | `askalert_bank_changed` | **Live** and used |
| 61 | Result of the bank account check | Vendor | Staff approve or refuse an account sent on WhatsApp | `askalert_bank_review_result` | **Live**, but no message uses it yet: needs code |

### Account and plan

| # | Message | Who gets it | What triggers it | Template | State |
|---|---|---|---|---|---|
| 62 | Plan ends soon | Buyer, vendor | Plan reminder days | `askalert_plan_ending` | Not live. Submit; the code is ready |
| 63 | Plan ended | Buyer, vendor | Plan end date passes | `askalert_plan_ended` | Not live. Submit; the code is ready |
| 64 | Two-factor turned on or off; two-factor reset waiting | Buyer, vendor, staff | Security change | `askalert_security_notice` | Not live. Submit, then code |
| 65 | Password changed ("Not you? Reply BLOCK") | Buyer, vendor | Password reset completed on WhatsApp | `askalert_security_notice` | Not live. Submit, then code |
| 66 | Number verified; vendor approved; more details needed; document expires soon; referral reward | Buyer, vendor | None on WhatsApp | None | Never sent on WhatsApp |

## Live and used

| Template | For | Live text | Variables, in order |
|---|---|---|---|
| `askalert_bank_changed` | vendor | Hi {{1}}, the payout account on your AskAlert profile was changed to one ending {{2}}. Payouts are paused until {{3}} as a safety check. If this was not you, open AskAlert now to review it. | 1 name, 2 last4, 3 until |
| `askalert_booking_confirmed` | buyer | Booking {{1}} is confirmed: {{2}} on {{3}} in {{4}}. Open your booking for details. | 1 booking_ref, 2 service, 3 date, 4 location |
| `askalert_change_request` | buyer | Hi {{1}}, {{2}} asks for {{3}} more for extra work on {{4}}. Open the request to approve or decline. | 1 name, 2 vendor_first_name, 3 amount, 4 service |
| `askalert_inspection_choice` | buyer | Hi {{1}}, about your {{2}} booking: the inspection step can be skipped if you both agree. Open the request to answer. | 1 name, 2 service |
| `askalert_inspection_choice_vendor` | vendor | Hi {{1}}, about the {{2}} booking: the inspection step can be skipped if you both agree. Open the booking to answer. | 1 name, 2 service |
| `askalert_inspection_fee_receipt` | buyer | Hi {{1}}, we received your inspection fee of {{2}} for booking {{3}} ({{4}}). Your inspection with {{5}} is set for {{6}}. Review booking | 1 name, 2 amount, 3 booking_ref, 4 service, 5 vendor_first_name, 6 visit_when |
| `askalert_inspection_reminder` | buyer | Hi {{1}}, a reminder: your inspection for {{2}} is on {{3}} at {{4}}. See details. | 1 name, 2 service, 3 visit_date, 4 visit_time |
| `askalert_inspection_reminder_vendor` | vendor | Hi {{1}}, a reminder: you have an inspection for {{2}} on {{3}} at {{4}}. Review Now! | 1 name, 2 service, 3 visit_date, 4 visit_time |
| `askalert_job_done_confirm` | buyer | Hi {{1}}, {{2}} marked your {{3}} job as done. Please confirm it, or report an issue, in the app. | 1 name, 2 vendor_first_name, 3 service |
| `askalert_job_price_ready` | buyer | Hi {{1}}, {{2}} sent a job price of {{3}} for {{4}}. Open the request to accept, negotiate or decline. | 1 name, 2 vendor_first_name, 3 amount, 4 service |
| `askalert_job_price_ready_vendor` | vendor | Hi {{1}}, the customer replied about your job price for {{2}}. Open the booking to review it. | 1 name, 2 service |
| `askalert_payment_due` | buyer | Hi {{1}}, a payment of {{2}} for {{3}} is due. Check the breakdown and pay on AskAlert. | 1 name, 2 amount, 3 service |
| `askalert_payment_received_vendor` | vendor | Payment received for booking {{1}} ({{2}}). Open your vendor hub to view the booking schedule and next steps. | 1 booking_ref, 2 amount |
| `askalert_quotes_ready` | buyer | Hi {{1}}, {{2}} vendors have replied to your request {{3}}. Review and compare their quotes in the app. | 1 name, 2 count, 3 request_ref |
| `askalert_vendor_lead` | vendor | New AskAlert lead {{1}}: a buyer needs {{2}} for {{3}} in {{4}}. Please reply below to quote, use your rate card, or decline this lead. | 1 lead_ref, 2 service, 3 quantity_text, 4 location |
| `askalert_vendor_offer` | buyer | Update on your AskAlert request {{1}}: {{2}} has sent a {{3}} for {{4}}. Open AskAlert to review it. | 1 request_title, 2 vendor_name, 3 offer_kind, 4 total |
| `askalert_visit_late_buyer` | buyer | Hi {{1}}, {{2}} has not checked in yet for your {{3}} inspection set for {{4}}. You can ask them where they are on AskAlert chat. Nothing is cancelled automatically. | 1 name, 2 vendor_first_name, 3 service, 4 visit_time |
| `askalert_visit_late_vendor` | vendor | Hi {{1}}, the buyer is waiting for your {{2}} inspection that was set for {{3}}. Please check in on AskAlert, or message the buyer to say when you will arrive. | 1 name, 2 service, 3 visit_time |
| `askalert_visit_photo_ready` | buyer | Hi {{1}}, {{2}} sent a photo of who is coming for {{3}}, booking {{4}}. Open the booking to check it before they arrive. | 1 name, 2 vendor_first_name, 3 service, 4 booking_ref |
| `askalert_waiting_confirm` | buyer | Your account is linked. Request {{1}} was saved on {{2}}. Should we still send it to vendors? | 1 request_ref, 2 saved_on |
| `askalert_waiting_expired` | buyer | Your request {{1}} has expired and was not sent to vendors, because no account was linked in time. | 1 request_ref |

The three vendor copies are used only while a super admin has their switch on: see `docs/vendor-whatsapp-template-copies.md`.

## Live and registered, but no message uses it yet

| Template | For | Live text | Variables, in order |
|---|---|---|---|
| `askalert_balance_due` | buyer | Hi {{1}}, a balance payment of {{2}} is due for booking {{3}} ({{4}}) by {{5}}. Complete it safely in the app. | 1 name, 2 amount, 3 booking_ref, 4 service, 5 due_date |
| `askalert_bank_review_result` | vendor | Hi {{1}}, we checked the payout account ending {{2}} that you sent on WhatsApp. Result: {{3}}. Open AskAlert to finish setting it up or to try another account. | 1 name, 2 last4, 3 result |
| `askalert_claim_update` | buyer | Update on claim {{1}}: {{2}}. Open the claim for next steps. | 1 claim_ref, 2 status_text |
| `askalert_inspection_quote_ready` | buyer | Hi {{1}}, {{2}} has submitted the on-site quote of {{3}} for request {{4}}. Review and approve or decline it in the app. | 1 name, 2 vendor_first_name, 3 amount, 4 request_ref |
| `askalert_inspection_scheduled` | buyer | Hi {{1}}, your site inspection with {{2}} for {{3}} is scheduled for {{4}} at {{5}}. Share your check-in code in the app when they arrive. | 1 name, 2 vendor_first_name, 3 service, 4 visit_date, 5 visit_time |
| `askalert_job_reminder` | buyer | Reminder from AskAlert: your {{1}} job is scheduled for {{2}} at {{3}}. Your booking reference is {{4}}. Follow up. | 1 service, 2 date, 3 time, 4 booking_ref |
| `askalert_payment_update` | buyer | Update on your AskAlert booking {{1}}: {{2}}. Open the booking in the app for the latest details. | 1 booking_ref, 2 status_text |
| `askalert_request_expired` | buyer | Hi {{1}}, we did not receive vendor replies yet for request {{2}} ({{3}}). You can widen your search area or edit the request in the app. | 1 name, 2 request_ref, 3 service |
| `askalert_request_received` | buyer | Hi {{1}}, we have received your request {{2}} for {{3}} in {{4}}. We are contacting vendors now and will update you here. | 1 name, 2 request_ref, 3 service, 4 location |
| `askalert_review_request` | buyer | Hi {{1}}, how did {{2}} do on booking {{3}}? Tap below to leave a quick rating and help other buyers. | 1 name, 2 vendor_first_name, 3 booking_ref |
| `askalert_signin_link` | buyer | Update on your AskAlert account request {{1}}: your access link is ready for {{2}}. Open the app to view your account details. | 1 request_ref, 2 name |

## Live, category changed by Meta, do not use

`askalert_account_link_reminder` is **Marketing** in Meta: "Your request {{1}} is saved and will go to vendors once your account is linked." The code never sends it.
The reminder uses `askalert_request_saved` once that is approved. Until then it goes only inside 24 hours, as normal text.

## In Meta, not used by the code

Nothing sends these, and nothing deletes them. The admin page "WhatsApp templates" lists them under this title, with category, text and the time of the last sync.

| Template | Live text |
|---|---|
| `askalert_vendor_lead_digest` | AskAlert vendor status update for {{1}}: you have {{2}} assigned open tickets in {{3}} pending a response. Check your active queue in the vendor portal. |
| `askalert_plug_reward_earned` | Hi {{1}}, your referral reward of {{2}} has been credited to your AskAlert account. Open the app to view your balance. |
| `askalert_vendor_document_expiring` | Hi {{1}}, your {{2}} on AskAlert expires on {{3}}. Upload a renewed copy to keep receiving leads. |
| `askalert_payout_sent` | A payout of {{1}} for booking {{2}} has been sent to your bank account ending in {{3}}. Tap below to view payouts. |
| `askalert_quote_accepted` | Good news {{1}}, your quote for {{2}} was accepted. Booking reference: {{3}} for {{4}} in {{5}}. Tap below to view booking. |
| `askalert_vendor_needs_info` | Hi {{1}}, we need one more detail to finish reviewing your AskAlert vendor profile: {{2}}. Open your onboarding checklist to update it. |
| `askalert_vendor_approved` | Congratulations {{1}}, your AskAlert vendor profile is approved. You can now receive buyer leads in {{2}} and nearby. |
| `askalert_account_verified` | Hi {{1}}, your WhatsApp number is now verified on AskAlert. Open the app to track your requests or start a new one. |
| `askalert_vendor_lead_reminder` | Update on your open AskAlert lead {{1}}: the buyer still needs {{2}} in {{3}}. This lead remains open until {{4}}. Reply below to send a quote or decline. |
| `hello_world` | Welcome and congratulations!! This message demonstrates your ability to send a WhatsApp message notification from the Cloud API, hosted by Meta. Thank you for taking the time to test with us. |

### Why nine of them were dropped

All nine once had a row in our registry. No sender ever sent one. Migration 435 removed the rows, because each was registered and never sent. The table says what covers each one today.
Eight came with the second template pack; `askalert_vendor_lead_reminder` came earlier, with migration 20260341.

| Template | Ever sent by code | Why it was dropped |
|---|---|---|
| `askalert_vendor_lead_digest` | No | Each lead has its own alert; no daily digest was built |
| `askalert_plug_reward_earned` | No | Plug Track rewards show in the app |
| `askalert_vendor_document_expiring` | No | No expiry reminder was ever built. Nothing warns a vendor today that a document is about to expire |
| `askalert_payout_sent` | No | The vendor is told by app, push and email |
| `askalert_quote_accepted` | No | The vendor is told by app, push and email |
| `askalert_vendor_needs_info` | No | The review result goes to the app and by email |
| `askalert_vendor_approved` | No | The review result goes to the app and by email |
| `askalert_account_verified` | No | The bot answers the code in the same chat, inside 24 hours |
| `askalert_vendor_lead_reminder` | No | The first lead alert covers it; no second reminder was built |

## Not in the registry at all

No code names these seven. They appear only in this document and in META_TEMPLATE_SUBMISSION.md (`staff_reply` is also named in a test). Each is for a message due after 24 hours. None is submitted.

| Template | What it would be used for |
|---|---|
| `askalert_chat_message` | A chat message or a vendor's question |
| `askalert_booking_update` | Check-in code, job started or finished, a missed or changed visit, answers about extra work |
| `askalert_booking_cancelled` | A cancelled booking, to both sides |
| `askalert_refund_update` | A refund, to the buyer |
| `askalert_waiting_detail` | A waiting request that still needs a detail |
| `askalert_staff_reply` | A reply typed by staff in the WhatsApp desk |
| `askalert_request_update` | Vendors contacted, or a price agreed |

The five drafts (`askalert_chat_media`, `askalert_plan_ending`, `askalert_plan_ended`, `askalert_security_notice`, `askalert_request_saved`) stay drafts.
