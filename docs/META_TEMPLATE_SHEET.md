# WhatsApp template sheet for Meta

Written 2 January 2027. **Nothing here has been submitted to Meta, and no code or database was changed.** The words come from the app's own registry (`whatsapp_templates`), read from production without changing it. The Meta side is from your last Sync now.

What is in production: 53 templates. 32 approved, 20 not in Meta yet, and `askalert_account_link_reminder`, which Meta changed to Marketing and the app never sends.

## Read this first

1. **Two live buttons that the app uses open a page that does not exist.** `askalert_booking_confirmed` and `askalert_quotes_ready` go to `https://www.askalert.com/app/request`, which answers "404". A third, `askalert_payment_update`, has it too, but nothing sends that one. **Round 8 has a redirect that cures all three, once it is deployed.** The two new versions, `askalert_quotes_ready_v2` and `askalert_booking_paid_buyer`, open the exact request.
2. **`askalert_visit_late_buyer` sends the buyer to the vendor's booking page.** An approved template is never edited in Meta: a version 2 with a buyer link is planned in [NEXT_BATCH.md](NEXT_BATCH.md).
3. **The Yes and No buttons on `askalert_waiting_confirm` are not understood by the app.** Typing "yes" or "no" works. Tapping does not.
4. **The picture switch is ON in production, not off.** `chat_media_into_whatsapp` was turned on on 1 January 2027, with the reason "For testing". Its own label says it needs approved privacy wording.
5. **The four plan templates are likely to become Marketing** with the words they have now. Choose the words before you submit.

## The list, in the order to submit

Order as you gave it. "Goes by itself" means the app starts to use it after approval and **Sync now**.

| # | Template | For | State | Marketing risk | After approval |
|---|---|---|---|---|---|
| 1 | `askalert_request_saved` | buyer | READY | Medium | Goes by itself |
| 2 | `askalert_plan_ending` | buyer | READY, BUT CHOOSE THE WORDS FIRST | High | Goes by itself |
| 3 | `askalert_plan_ending_vendor` | vendor | READY, BUT CHOOSE THE WORDS FIRST | High | Goes by itself |
| 4 | `askalert_plan_ended` | buyer | READY, BUT CHOOSE THE WORDS FIRST | High | Goes by itself |
| 5 | `askalert_plan_ended_vendor` | vendor | READY, BUT CHOOSE THE WORDS FIRST | High | Goes by itself |
| 6 | `askalert_vendor_lead_v2` | vendor | READY | Medium to low | Goes by itself |
| 7 | `askalert_booking_paid_buyer` | buyer | LAWYER FIRST (money) | Low | Goes by itself |
| 8 | `askalert_quotes_ready_v2` | buyer | READY | Low | Goes by itself |
| 9 | `askalert_inspection_fee_receipt_v2` | buyer | LAWYER FIRST (money) | Low | Goes by itself |
| 10 | `askalert_chat_message` | buyer | READY, NO SENDER YET | Medium | Nothing: needs code |
| 11 | `askalert_chat_message_vendor` | vendor | READY, NO SENDER YET | Medium | Nothing: needs code |
| 12 | `askalert_booking_update` | buyer | READY, NO SENDER YET | Medium to high | Nothing: needs code |
| 13 | `askalert_booking_update_vendor` | vendor | READY, NO SENDER YET | Medium to high | Nothing: needs code |
| 14 | `askalert_booking_cancelled` | buyer | LAWYER FIRST (money) | Low | Nothing: needs code |
| 15 | `askalert_booking_cancelled_vendor` | vendor | LAWYER FIRST (money) | Low | Nothing: needs code |
| 16 | `askalert_refund_update` | buyer | LAWYER FIRST (refund) | Low | Nothing: needs code |
| 17 | `askalert_request_update` | buyer | READY, NO SENDER YET | High | Nothing: needs code |
| 18 | `askalert_security_notice` | both | LAWYER FIRST (account) | Low to medium | Nothing: needs code |
| 19 | `askalert_chat_media` | buyer | HELD | Medium to high | Goes by itself |
| 20 | `askalert_chat_media_vendor` | vendor | HELD | Medium to high | Goes by itself |

**Ready now, and worth sending first (3):** `askalert_request_saved`, `askalert_vendor_lead_v2`, `askalert_quotes_ready_v2`.

**Ready after you choose the words (4):** the four plan templates.

**Ready, but nothing sends them yet (5):** `askalert_chat_message`, `askalert_chat_message_vendor`, `askalert_booking_update`, `askalert_booking_update_vendor`, `askalert_request_update`. They can wait. Meta can warn an account that sends in Marketing texts as Utility, and after that move its other Utility templates too.

**Lawyer first, not in the ready list (6):** `askalert_booking_paid_buyer`, `askalert_inspection_fee_receipt_v2`, `askalert_booking_cancelled`, `askalert_booking_cancelled_vendor`, `askalert_refund_update`, `askalert_security_notice`. This follows your rule strictly (refund, money, account). The two receipts only say "we received your payment", as the live versions do, so the lawyer may clear them quickly.

**Held (2):** `askalert_chat_media`, `askalert_chat_media_vendor`. No other template is held for a legal switch: Plug Track, Prize Draw, Ivy Club and announcements have no template.

## Rules for every one

- Category **Utility**, language **English (`en`)**, variable type **Number**. Named variables would fail.
- A value may be at most 60 characters.
- Every send also needs `WHATSAPP_LIVE_ENABLED` on, and obeys `WHATSAPP_REPLY_MODE`. In `allowlist` mode only numbers on the list get it. STOP always wins.
- "Visit website", dynamic: type the address up to `{{1}}` and choose Dynamic. Static has no variable.

## The 20 templates

### 1. `askalert_request_saved`

**READY.** For: buyer.

- **Name:** `askalert_request_saved`
- **Language:** English, `en`
- **Category:** Utility. It answers a request the person made themselves and names it by reference.
- **Will Meta move it to Marketing?** **Medium.** Meta already moved the older version, `askalert_account_link_reminder`, to Marketing. This text leads with the request and its state, which is better, but it still asks for a sign-up step.
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Update on your AskAlert request {{1}}: it is saved, but it cannot go to vendors until you link your account. Tap below to link it.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the request reference | WA-99YVPZ |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `Link account` | Visit website, dynamic | `https://www.askalert.com/auth/claim/?token={{1}}` | `Qm7xT2vK9dLpR4sW`, which makes `https://www.askalert.com/auth/claim/?token=Qm7xT2vK9dLpR4sW` |

- **Sent by:** Database function `whatsapp_run_account_reminders` (migrations 314, 499, 531), every 15 minutes; `supabase/functions/process-jobs/outbox-store.ts` picks the template.
- **Switch:** No on/off switch of its own. Times: usage settings `account_reminder_1_hours` (24) and `account_reminder_2_hours` (72). Goes 07:00 to 21:00 only. **Starts by itself after approval and Sync now**.
- **Note:** The button suffix is a one-time sign-up token.

### 2. `askalert_plan_ending`

**READY, BUT CHOOSE THE WORDS FIRST.** For: buyer.

- **Name:** `askalert_plan_ending`
- **Language:** English, `en`
- **Category:** Utility. A notice about a plan the person bought.
- **Will Meta move it to Marketing?** **High.** Meta's rules say a Utility notice must not try to secure a renewal, and give "Your subscription will expire on {{date}}! Renew today" as a Marketing example. "Tap below to renew" and the button "Renew plan" are close to that. If Meta moves it, the app refuses to send it.
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, your AskAlert {{2}} plan ends on {{3}}. It does not renew automatically. Tap below to renew.
```

Safer words, same three variables. **This is a suggestion, not what the app has today:**

```
Hi {{1}}, your AskAlert {{2}} plan ends on {{3}}. It does not renew automatically. Open your plan page to see the details.
```

Button label with the safer words: `View plan`. The app would send it correctly without a code change, because it fills by position. Admin would show "Differs from our text" until the registry text is changed in a later migration.

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Ada |
| `{{2}}` | the plan name | Starter |
| `{{3}}` | the day the plan ends | 12 Jan 2027 |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `Renew plan` | Visit website, static | `https://www.askalert.com/app/plan/` | none needed |

- **Sent by:** Database function `plan_tell_whatsapp`, called by `plan_run_reminders` each hour (migrations 374, 377, 531).
- **Switch:** No on/off switch of its own. The person's "Reminders" choice in notification settings; days: usage settings `plan_reminder_1_days` to `_3_days`. **Starts by itself after approval and Sync now**.

### 3. `askalert_plan_ending_vendor`

**READY, BUT CHOOSE THE WORDS FIRST.** For: vendor. The same words as `askalert_plan_ending`, with a button to the vendor's own page.

- **Name:** `askalert_plan_ending_vendor`
- **Language:** English, `en`
- **Category:** Utility. A notice about a plan the person bought.
- **Will Meta move it to Marketing?** **High.** Meta's rules say a Utility notice must not try to secure a renewal, and give "Your subscription will expire on {{date}}! Renew today" as a Marketing example. "Tap below to renew" and the button "Renew plan" are close to that. If Meta moves it, the app refuses to send it.
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, your AskAlert {{2}} plan ends on {{3}}. It does not renew automatically. Tap below to renew.
```

Safer words, same three variables. **This is a suggestion, not what the app has today:**

```
Hi {{1}}, your AskAlert {{2}} plan ends on {{3}}. It does not renew automatically. Open your plan page to see the details.
```

Button label with the safer words: `View plan`. The app would send it correctly without a code change, because it fills by position. Admin would show "Differs from our text" until the registry text is changed in a later migration.

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Chidi |
| `{{2}}` | the plan name | Vendor Pro |
| `{{3}}` | the day the plan ends | 12 Jan 2027 |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `Renew plan` | Visit website, static | `https://www.askalert.com/vendor/plan/` | none needed |

- **Sent by:** Database function `plan_tell_whatsapp`, called by `plan_run_reminders` each hour (migrations 374, 377, 531).
- **Switch:** No on/off switch of its own. The person's "Reminders" choice in notification settings; days: usage settings `plan_reminder_1_days` to `_3_days`. **Starts by itself after approval and Sync now**.

### 4. `askalert_plan_ended`

**READY, BUT CHOOSE THE WORDS FIRST.** For: buyer.

- **Name:** `askalert_plan_ended`
- **Language:** English, `en`
- **Category:** Utility. A notice about a plan the person bought.
- **Will Meta move it to Marketing?** **High.** Meta's rules say a Utility notice must not try to secure a renewal, and give "Your subscription will expire on {{date}}! Renew today" as a Marketing example. "Tap below to renew" and the button "Renew plan" are close to that. If Meta moves it, the app refuses to send it.
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, your AskAlert {{2}} plan ended on {{3}}. Tap below to renew.
```

Safer words, same three variables. **This is a suggestion, not what the app has today:**

```
Hi {{1}}, your AskAlert {{2}} plan ended on {{3}}. Open your plan page to see the details.
```

Button label with the safer words: `View plan`. The app would send it correctly without a code change, because it fills by position. Admin would show "Differs from our text" until the registry text is changed in a later migration.

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Ada |
| `{{2}}` | the plan name | Starter |
| `{{3}}` | the day the plan ends | 12 Jan 2027 |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `Renew plan` | Visit website, static | `https://www.askalert.com/app/plan/` | none needed |

- **Sent by:** The same as `askalert_plan_ending`.
- **Switch:** The person's "Reminders" choice. **Starts by itself after approval and Sync now**.

### 5. `askalert_plan_ended_vendor`

**READY, BUT CHOOSE THE WORDS FIRST.** For: vendor. The same words as `askalert_plan_ended`, with a button to the vendor's own page.

- **Name:** `askalert_plan_ended_vendor`
- **Language:** English, `en`
- **Category:** Utility. A notice about a plan the person bought.
- **Will Meta move it to Marketing?** **High.** Meta's rules say a Utility notice must not try to secure a renewal, and give "Your subscription will expire on {{date}}! Renew today" as a Marketing example. "Tap below to renew" and the button "Renew plan" are close to that. If Meta moves it, the app refuses to send it.
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, your AskAlert {{2}} plan ended on {{3}}. Tap below to renew.
```

Safer words, same three variables. **This is a suggestion, not what the app has today:**

```
Hi {{1}}, your AskAlert {{2}} plan ended on {{3}}. Open your plan page to see the details.
```

Button label with the safer words: `View plan`. The app would send it correctly without a code change, because it fills by position. Admin would show "Differs from our text" until the registry text is changed in a later migration.

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Chidi |
| `{{2}}` | the plan name | Vendor Pro |
| `{{3}}` | the day the plan ends | 12 Jan 2027 |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `Renew plan` | Visit website, static | `https://www.askalert.com/vendor/plan/` | none needed |

- **Sent by:** The same as `askalert_plan_ending`.
- **Switch:** The person's "Reminders" choice. **Starts by itself after approval and Sync now**.

### 6. `askalert_vendor_lead_v2`

**READY.** For: vendor.

- **Name:** `askalert_vendor_lead_v2`
- **Language:** English, `en`
- **Category:** Utility. The vendor signed up to receive leads; each message is one real lead with its reference.
- **Will Meta move it to Marketing?** **Medium to low.** The live `askalert_vendor_lead`, nearly the same words, stayed Utility.
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
New AskAlert lead {{1}}: a buyer needs {{2}} for {{3}} in {{4}}. Reply below to send a quote or decline this lead.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the lead reference | LEAD-100 |
| `{{2}}` | the service | catering |
| `{{3}}` | how much is needed | 250 guests |
| `{{4}}` | the area | Lekki Phase 1 |

| Button label | Type | What the tap does |
|---|---|---|
| `Quote` | Quick reply | Opens the quote steps in the chat for the lead that message was about. If the app cannot tell which lead, it asks the vendor to choose |
| `Decline` | Quick reply | Declines that lead. The vendor gets "Declined. We will not ask you about this request again." |

- **Sent by:** `packages/channels/src/whatsapp/vendor-lead-delivery.ts` and the lead queue function (migrations 54, 531). `outbox-store.ts` puts it in place of `askalert_vendor_lead`.
- **Switch:** No on/off switch of its own. The vendor's lead alert setting and plan allowance. **Takes over by itself after approval and Sync now**.
- **Note:** Meta must keep the two labels exactly: the app recognises the tap by its words.

### 7. `askalert_booking_paid_buyer`

**LAWYER FIRST (money).** For: buyer.

- **Name:** `askalert_booking_paid_buyer`
- **Language:** English, `en`
- **Category:** Utility. Confirms a payment for one booking.
- **Will Meta move it to Marketing?** **Low.** One payment, one booking, no offer.
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, we received your payment for {{2}}, booking {{3}}. Open your booking to see the next steps with your vendor.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Ada |
| `{{2}}` | the service | AC servicing |
| `{{3}}` | the booking reference | BK-936324 |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `View booking` | Visit website, dynamic | `https://www.askalert.com/app/request/open/?id={{1}}` | `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`, which makes `https://www.askalert.com/app/request/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17` |

- **Sent by:** `packages/channels/src/whatsapp/booking-wa.ts` (message kind `payment_received`), queued by `supabase/functions/process-jobs/booking-deliveries.ts`. `outbox-store.ts` puts it in place of `askalert_booking_confirmed`.
- **Switch:** No on/off switch of its own. **Takes over by itself after approval and Sync now**.
- **Note:** **This one is worth asking the lawyer about first.** It replaces a live template whose button opens a page that does not exist (see "Approved templates" below).

### 8. `askalert_quotes_ready_v2`

**READY.** For: buyer.

- **Name:** `askalert_quotes_ready_v2`
- **Language:** English, `en`
- **Category:** Utility. The person asked for quotes; these are the answers to that request.
- **Will Meta move it to Marketing?** **Low.** The live version stayed Utility.
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, vendors have replied to your request {{2}}. Open it to review and compare their quotes.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Ada |
| `{{2}}` | the request reference | WA-99YVPZ |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `Review quotes` | Visit website, dynamic | `https://www.askalert.com/app/request/open/?id={{1}}` | `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`, which makes `https://www.askalert.com/app/request/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17` |

- **Sent by:** `packages/channels/src/whatsapp/buyer-quote-delivery.ts`, queued by `supabase/functions/process-jobs/buyer-deliveries.ts`. `outbox-store.ts` puts it in place of `askalert_quotes_ready`.
- **Switch:** No on/off switch of its own. The buyer's plan allowance for WhatsApp. **Takes over by itself after approval and Sync now**.
- **Note:** **Submit this one early.** It replaces a live template whose button opens a page that does not exist (see "Approved templates" below).

### 9. `askalert_inspection_fee_receipt_v2`

**LAWYER FIRST (money).** For: buyer.

- **Name:** `askalert_inspection_fee_receipt_v2`
- **Language:** English, `en`
- **Category:** Utility. A receipt for one payment on one booking.
- **Will Meta move it to Marketing?** **Low.**
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, we received your inspection fee of {{2}} for booking {{3}} ({{4}}). Vendor: {{5}}. Visit: {{6}}. Open your booking for details.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Ada |
| `{{2}}` | the amount in naira | NGN 5,000 |
| `{{3}}` | the booking reference | BK-936324 |
| `{{4}}` | the service | AC servicing |
| `{{5}}` | the vendor's first name | Chidi |
| `{{6}}` | the visit day and time, or "to be agreed with the vendor" | 13 Dec at 10:00 AM |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `View booking` | Visit website, dynamic | `https://www.askalert.com/app/request/open/?id={{1}}` | `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`, which makes `https://www.askalert.com/app/request/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17` |

- **Sent by:** `packages/channels/src/whatsapp/booking-wa.ts` (message kind `inspection_paid`), queued by `booking-deliveries.ts`. `outbox-store.ts` puts it in place of `askalert_inspection_fee_receipt`.
- **Switch:** No on/off switch of its own. **Takes over by itself after approval and Sync now**.

### 10. `askalert_chat_message`

**READY, NO SENDER YET.** For: buyer.

- **Name:** `askalert_chat_message`
- **Language:** English, `en`
- **Category:** Utility. A reply in a chat the person is part of, about a named job.
- **Will Meta move it to Marketing?** **Medium.** It does not show the message or a reference, and Meta treats vague "come and look" texts as Marketing. `{{3}}` must always name the job.
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, you have a new message from {{2}} on AskAlert about {{3}}. Open the chat to read it and reply.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Ada |
| `{{2}}` | the name of the person who wrote | Chidi |
| `{{3}}` | the service or request the chat is about | AC servicing |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `Open chat` | Visit website, dynamic | `https://www.askalert.com/app/chat/open/?id={{1}}` | `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`, which makes `https://www.askalert.com/app/chat/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17` |

- **Sent by:** **None yet.** It is in the registry only (migration 531). Chat messages go by WhatsApp only inside 24 hours today.
- **Switch:** None yet.
- **Note:** Approval changes nothing until a sender is built.

### 11. `askalert_chat_message_vendor`

**READY, NO SENDER YET.** For: vendor. The same words as `askalert_chat_message`, with a button to the vendor's own page.

- **Name:** `askalert_chat_message_vendor`
- **Language:** English, `en`
- **Category:** Utility. A reply in a chat the person is part of, about a named job.
- **Will Meta move it to Marketing?** **Medium.** It does not show the message or a reference, and Meta treats vague "come and look" texts as Marketing. `{{3}}` must always name the job.
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, you have a new message from {{2}} on AskAlert about {{3}}. Open the chat to read it and reply.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Chidi |
| `{{2}}` | the name of the person who wrote | Ada |
| `{{3}}` | the service or request the chat is about | AC servicing |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `Open chat` | Visit website, dynamic | `https://www.askalert.com/vendor/chat/open/?id={{1}}` | `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`, which makes `https://www.askalert.com/vendor/chat/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17` |

- **Sent by:** **None yet.** It is in the registry only (migration 531). Chat messages go by WhatsApp only inside 24 hours today.
- **Switch:** None yet.
- **Note:** Approval changes nothing until a sender is built.

### 12. `askalert_booking_update`

**READY, NO SENDER YET.** For: buyer.

- **Name:** `askalert_booking_update`
- **Language:** English, `en`
- **Category:** Utility. News about one booking with its reference.
- **Will Meta move it to Marketing?** **Medium to high.** `{{4}}` carries the whole message, so the reviewer cannot see what will be sent. Meta puts unclear content in Marketing. Use the sample below: it is a plain booking fact.
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, an update on booking {{2}} for {{3}}: {{4}}. Open the booking for details.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Ada |
| `{{2}}` | the booking reference | BK-936324 |
| `{{3}}` | the service | AC servicing |
| `{{4}}` | one of our own fixed texts, never free text | the vendor asked to change the visit time |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `View booking` | Visit website, dynamic | `https://www.askalert.com/app/request/open/?id={{1}}` | `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`, which makes `https://www.askalert.com/app/request/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17` |

- **Sent by:** **None yet.** Registry only (migration 531).
- **Switch:** None yet.
- **Note:** `{{4}}` may hold only one of our own fixed texts, never words a buyer, vendor or staff typed.

### 13. `askalert_booking_update_vendor`

**READY, NO SENDER YET.** For: vendor. The same words as `askalert_booking_update`, with a button to the vendor's own page.

- **Name:** `askalert_booking_update_vendor`
- **Language:** English, `en`
- **Category:** Utility. News about one booking with its reference.
- **Will Meta move it to Marketing?** **Medium to high.** `{{4}}` carries the whole message, so the reviewer cannot see what will be sent. Meta puts unclear content in Marketing. Use the sample below: it is a plain booking fact.
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, an update on booking {{2}} for {{3}}: {{4}}. Open the booking for details.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Chidi |
| `{{2}}` | the booking reference | BK-936324 |
| `{{3}}` | the service | AC servicing |
| `{{4}}` | one of our own fixed texts, never free text | the vendor asked to change the visit time |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `View booking` | Visit website, dynamic | `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` | `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`, which makes `https://www.askalert.com/vendor/bookings/detail/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17` |

- **Sent by:** **None yet.** Registry only (migration 531).
- **Switch:** None yet.
- **Note:** `{{4}}` may hold only one of our own fixed texts, never words a buyer, vendor or staff typed.

### 14. `askalert_booking_cancelled`

**LAWYER FIRST (money).** For: buyer.

- **Name:** `askalert_booking_cancelled`
- **Language:** English, `en`
- **Category:** Utility. News about one booking with its reference.
- **Will Meta move it to Marketing?** **Low.**
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, booking {{2}} for {{3}} was cancelled. Open the booking to see what happens next, including any payment.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Ada |
| `{{2}}` | the booking reference | BK-936324 |
| `{{3}}` | the service | AC servicing |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `View booking` | Visit website, dynamic | `https://www.askalert.com/app/request/open/?id={{1}}` | `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`, which makes `https://www.askalert.com/app/request/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17` |

- **Sent by:** **None yet.** Registry only (migration 531).
- **Switch:** None yet.
- **Note:** The lawyer should read "including any payment": it suggests something will happen with the money.

### 15. `askalert_booking_cancelled_vendor`

**LAWYER FIRST (money).** For: vendor. The same words as `askalert_booking_cancelled`, with a button to the vendor's own page.

- **Name:** `askalert_booking_cancelled_vendor`
- **Language:** English, `en`
- **Category:** Utility. News about one booking with its reference.
- **Will Meta move it to Marketing?** **Low.**
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, booking {{2}} for {{3}} was cancelled. Open the booking to see what happens next, including any payment.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Chidi |
| `{{2}}` | the booking reference | BK-936324 |
| `{{3}}` | the service | AC servicing |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `View booking` | Visit website, dynamic | `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` | `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`, which makes `https://www.askalert.com/vendor/bookings/detail/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17` |

- **Sent by:** **None yet.** Registry only (migration 531).
- **Switch:** None yet.
- **Note:** The lawyer should read "including any payment": it suggests something will happen with the money.

### 16. `askalert_refund_update`

**LAWYER FIRST (refund).** For: buyer.

- **Name:** `askalert_refund_update`
- **Language:** English, `en`
- **Category:** Utility. News about one refund on one booking.
- **Will Meta move it to Marketing?** **Low.**
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, a refund of {{2}} for booking {{3}} was started. Banks can take a few working days. Open the booking for the details.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Ada |
| `{{2}}` | the amount in naira | NGN 5,000 |
| `{{3}}` | the booking reference | BK-936324 |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `View booking` | Visit website, dynamic | `https://www.askalert.com/app/request/open/?id={{1}}` | `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`, which makes `https://www.askalert.com/app/request/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17` |

- **Sent by:** **None yet.** Registry only (migration 531).
- **Switch:** None yet.
- **Note:** When it is built it may go only after `payment_refunded` is recorded, never when a refund is only asked for. The lawyer should read "Banks can take a few working days".

### 17. `askalert_request_update`

**READY, NO SENDER YET.** For: buyer.

- **Name:** `askalert_request_update`
- **Language:** English, `en`
- **Category:** Utility. News about one request with its reference.
- **Will Meta move it to Marketing?** **High.** `{{3}}` carries the whole message and the ending "Open it to see more" says nothing. This is the weakest of the 20.
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, an update on your AskAlert request {{2}}: {{3}}. Open it to see more.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Ada |
| `{{2}}` | the request reference | WA-99YVPZ |
| `{{3}}` | one of our own fixed texts, never free text | we asked vendors for quotes |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `View request` | Visit website, dynamic | `https://www.askalert.com/app/request/open/?id={{1}}` | `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`, which makes `https://www.askalert.com/app/request/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17` |

- **Sent by:** **None yet.** Registry only (migration 531).
- **Switch:** None yet.
- **Note:** `{{3}}` may hold only one of our own fixed texts.

### 18. `askalert_security_notice`

**LAWYER FIRST (account).** For: buyer and vendor.

- **Name:** `askalert_security_notice`
- **Language:** English, `en`
- **Category:** Utility. A security change on the person's own account.
- **Will Meta move it to Marketing?** **Low to medium.** Account alerts are Utility when they are specific, so the sample for `{{2}}` must be a clear fact.
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
Hi {{1}}, {{2}} on your AskAlert account. If this was not you, reset your password now.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | the person's first name ("there" when we have none) | Ada |
| `{{2}}` | one of our own fixed texts: what changed | two-factor authentication was turned off |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `Reset password` | Visit website, static | `https://www.askalert.com/auth/forgot-password/` | none needed |

- **Sent by:** **None yet.** Registry only (migration 531). Today these changes go by app and email.
- **Switch:** None yet.
- **Note:** `{{2}}` may hold only one of our own fixed texts. One page for buyers and vendors.

### 19. `askalert_chat_media`

**HELD.** For: buyer.

- **Name:** `askalert_chat_media`
- **Language:** English, `en`
- **Category:** Utility. A reply in a chat the person is part of.
- **Will Meta move it to Marketing?** **Medium to high.** No job or reference is named, only "a new photo from Ada".
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
You have a new {{1}} from {{2}} in your AskAlert chat. Open the chat to view it.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | "photo" or "voice note" | photo |
| `{{2}}` | the name of the person who sent it | Ada |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `Open chat` | Visit website, dynamic | `https://www.askalert.com/app/chat/open/?id={{1}}` | `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`, which makes `https://www.askalert.com/app/chat/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17` |

- **Sent by:** Database function `chat_media_template`, called by the chat notice function `conversation_notify_relay` (migrations 404, 508, 531).
- **Switch:** **No switch stops it after approval.** See "Held" below.

### 20. `askalert_chat_media_vendor`

**HELD.** For: vendor. The same words as `askalert_chat_media`, with a button to the vendor's own page.

- **Name:** `askalert_chat_media_vendor`
- **Language:** English, `en`
- **Category:** Utility. A reply in a chat the person is part of.
- **Will Meta move it to Marketing?** **Medium to high.** No job or reference is named, only "a new photo from Ada".
- **Header:** none
- **Footer:** `Reply STOP to stop messages`

Body:

```
You have a new {{1}} from {{2}} in your AskAlert chat. Open the chat to view it.
```

| Variable | What it is | Sample for Meta |
|---|---|---|
| `{{1}}` | "photo" or "voice note" | photo |
| `{{2}}` | the name of the person who sent it | Ada |

| Button label | Type | Address | Sample |
|---|---|---|---|
| `Open chat` | Visit website, dynamic | `https://www.askalert.com/vendor/chat/open/?id={{1}}` | `3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17`, which makes `https://www.askalert.com/vendor/chat/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17` |

- **Sent by:** Database function `chat_media_template`, called by the chat notice function `conversation_notify_relay` (migrations 404, 508, 531).
- **Switch:** **No switch stops it after approval.** See "Held" below.


## Held: the two photo templates

You asked to hold these because their switch is off. Two facts differ from that:

- `chat_media_into_whatsapp` is **on** in production since 1 January 2027, "For testing".
- That switch does not control these templates. It controls whether the picture itself goes to WhatsApp **inside** 24 hours. Outside 24 hours, `chat_media_template` looks only at whether Meta approved the template. So **once approved they start by themselves, whatever the switch says**, for every photo or voice note that passes the checks.

Not submitting them is the only thing that holds them. Keep it so until the privacy wording is approved.

## Account suspended, restored, and appeal result

**The app has no WhatsApp template for any of these, and none is waiting.** I have not invented one. What happens today, while `account_enforcement` is on (it is on in production):

| Event | What the person gets | WhatsApp |
|---|---|---|
| Account suspended, closed, or a feature paused | The bell in the app and an email | No |
| Account restored | The bell in the app and an email | No |
| Answer to an appeal | The bell in the app and an email | Yes, as normal text, only within 24 hours of the person's last message |
| A suspended person writes on WhatsApp | One short answer in the same chat | Normal text, no template |

If you want templates for these, they need new words, the lawyer, and code. `askalert_bank_changed`, about a payout account, is the only account alert with a template, and it is approved.

## What the app does if Meta rejects or pauses a template

**The app learns about it only when a staff member presses Sync now** (Admin, WA templates). Nothing syncs on a timer, and Meta's own status messages are not read. Press it after each Meta email, and once a day while templates are in review.

| What Meta does | Before the next Sync now | After Sync now |
|---|---|---|
| Rejects a new template | Nothing changes: it was never used | Shown as rejected with Meta's reason. Never sent |
| Rejects a version 2 | The old template keeps going out | The same |
| Pauses or disables one in use | The app still tries. Meta refuses, that message is **not** sent on WhatsApp and is not tried again. It is counted under Admin, Health, undelivered WhatsApp | Not sent. A version 2 goes back to the old template by itself. Any other message has no template outside 24 hours |
| Changes the category to Marketing | **It still goes out, at Marketing price** | Switched off, nobody can switch it on by hand, and Health turns red. It comes back if Meta puts it back |
| Removes it | The app tries and fails | Back to draft |

- After three failures in a row that say the template is wrong (Meta codes 132000, 132001, 132012) the app switches it off by itself. The codes for "paused" (132015) and "disabled" (132016) are **not** in that list, so a paused template keeps failing until you sync.
- Inside 24 hours nothing is lost: the same news goes as normal text.
- Without a template: plan notices and photo notices are not queued for WhatsApp. An account reminder is queued and fails with "No template". App, push and email notices do not depend on any of this.
- Meta pauses a low-quality template for 3 hours, then 6 hours, and the third time disables it. A disabled one needs a new name and new words.
- If Meta approves one of ours as Marketing, ask for a review in WhatsApp Manager, Business Support, within 60 days.

## Approved templates: "Differs from our text: buttons"

The page marks **27** templates. 26 are approved and in the table. The other is `askalert_account_link_reminder`, which Meta moved to Marketing: its button needs a token, the app never sends it, so nothing is missing.

**Does the code send what Meta's version needs? Yes, for all 26.** Before each send the code reads the buttons Meta has (`outbox-store.ts`), and adds a button value only when Meta's address contains `{{1}}`. Only one of the 26 needs a value: `askalert_inspection_choice_vendor`. The rest are fixed links or quick replies, which need none.

**Do the 0 failures prove it? Only in part.** 11 of the 26 have been sent at least once; 15 have 0 sends, so 0 failures says nothing about them. Three more limits:

- The counters include test sends from Admin.
- "Failed" means Meta refused at once. A message Meta accepted but did not deliver is not counted here.
- No counter can see that a button opens the wrong page.

The one that needs a value has never been sent. The same code path did work for `askalert_vendor_offer`, which also needs one: 5 accepted, 0 failures. Send one test of `askalert_inspection_choice_vendor` from Admin to be sure.

| Template | Sent by | Button in Meta | Needs a value? | Proved by the counters? | Problem |
|---|---|---|---|---|---|
| `askalert_balance_due` | Nothing sends it yet | "Pay balance" `https://www.askalert.com/app` | No | No: never sent | Opens the app home, not the exact item |
| `askalert_bank_changed` | `vendor-alert-wa.ts` | "Review account" `https://www.askalert.com/vendor/account/payout` | No | No: never sent | None: only the last `/` differs |
| `askalert_bank_review_result` | Nothing sends it yet | "Finish setup" `https://www.askalert.com/vendor/account/payout` | No | No: never sent | None: only the last `/` differs |
| `askalert_booking_confirmed` | `booking-wa.ts` | "View booking" `https://www.askalert.com/app/request` | No | Yes for "Meta accepts it": 5 accepted. It says nothing about where the button leads | **The page does not exist (404)** until Round 8 is live |
| `askalert_change_request` | `booking-wa.ts` | "Review request" `https://askalert.com/app/requests/` | No | Yes for "Meta accepts it": 1 accepted. It says nothing about where the button leads | Opens the request list, on the address without `www` |
| `askalert_claim_update` | Nothing sends it yet | "View claim" `https://www.askalert.com/app` | No | No: never sent | Opens the app home, not the exact item |
| `askalert_inspection_choice` | `booking-wa.ts` | "Open request" `https://askalert.com/app/requests/` | No | No: never sent | Opens the request list, on the address without `www` |
| `askalert_inspection_choice_vendor` | `booking-wa.ts` | "Visit website" `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` | **Yes**, the booking id. The code sends it | No: never sent | Only the label differs. Right page |
| `askalert_inspection_fee_receipt` | `booking-wa.ts` | "View booking" `https://www.askalert.com/app/requests` | No | No: never sent | Opens the request list, not the exact item |
| `askalert_inspection_quote_ready` | Nothing sends it yet | "Review quote" `https://www.askalert.com/app` | No | No: never sent | Opens the app home, not the exact item |
| `askalert_inspection_reminder` | `booking-wa.ts` | "Open request" `https://askalert.com/app/requests/` | No | Yes for "Meta accepts it": 10 accepted. It says nothing about where the button leads | Opens the request list, on the address without `www` |
| `askalert_inspection_scheduled` | Nothing sends it yet | "View inspection" `https://www.askalert.com/app` | No | No: never sent | Opens the app home, not the exact item |
| `askalert_job_done_confirm` | `booking-wa.ts` | "Confirm or report" `https://askalert.com/app` | No | Yes for "Meta accepts it": 1 accepted. It says nothing about where the button leads | Opens the app home, on the address without `www` |
| `askalert_job_price_ready` | `booking-wa.ts` | "See job price" `https://askalert.com/app/requests/` | No | No: never sent | Opens the request list, on the address without `www` |
| `askalert_payment_due` | `booking-wa.ts` | "Pay now" `https://askalert.com/app/requests/` | No | Yes for "Meta accepts it": 4 accepted. It says nothing about where the button leads | Opens the request list, on the address without `www` |
| `askalert_payment_received_vendor` | `booking-wa.ts` | "View booking" `https://www.askalert.com/vendor` | No | Yes for "Meta accepts it": 8 accepted. It says nothing about where the button leads | Opens the vendor home, not the exact item |
| `askalert_payment_update` | Nothing sends it yet | "View booking" `https://www.askalert.com/app/request` | No | No: never sent | **The page does not exist (404)** until Round 8 is live |
| `askalert_quotes_ready` | `buyer-quote-delivery.ts` | "Review quotes" `https://www.askalert.com/app/request` | No | Yes for "Meta accepts it": 1 accepted. It says nothing about where the button leads | **The page does not exist (404)** until Round 8 is live |
| `askalert_request_expired` | Nothing sends it yet | "Update request" `https://www.askalert.com/app` | No | No: never sent | Opens the app home, not the exact item |
| `askalert_request_received` | Nothing sends it yet | "View request" `https://www.askalert.com/app` | No | Partly: 1 accepted, and nothing in the app sends it, so those were test sends | Opens the app home, not the exact item |
| `askalert_review_request` | Nothing sends it yet | "Rate job" `https://www.askalert.com/app` | No | No: never sent | Opens the app home, not the exact item |
| `askalert_signin_link` | Nothing sends it yet | "View Account" `https://www.askalert.com/app` | No | No: never sent | Opens the home page, not the account page |
| `askalert_visit_late_buyer` | `booking-wa.ts` | "Open booking" `https://www.askalert.com/vendor/bookings` | No | Yes for "Meta accepts it": 1 accepted. It says nothing about where the button leads | **Opens the vendor's page for a buyer** |
| `askalert_visit_late_vendor` | `booking-wa.ts` | "Open booking" `https://www.askalert.com/vendor/bookings` | No | Yes for "Meta accepts it": 1 accepted. It says nothing about where the button leads | Opens the booking list, not the exact item |
| `askalert_visit_photo_ready` | `booking-wa.ts` | "See who is coming" `https://www.askalert.com/app/requests` | No | Yes for "Meta accepts it": 1 accepted. It says nothing about where the button leads | Opens the request list, not the exact item |
| `askalert_waiting_confirm` | database, `request_waiting_message` | "Yes" (quick reply), "No" (quick reply) | No | No: never sent | **The taps are not understood**, see below |

**About `askalert.com` without `www`:** those pages open, but a browser keeps the sign-in per address. A person signed in on `www.askalert.com` may have to sign in again.

**About `askalert_waiting_confirm`:** Meta sends back the word "Yes" as the button's own code. The app looks for that word only in typed messages (`packages/whatsapp-inbound/src/process-job.ts`, `waitTap` and `waitWord`), so the tap falls through. It has never been sent, so no one has met this yet.

**How to cure them:** never by editing an approved template. The missing page is cured by the redirect in `apps/web/functions/app/request.ts` (Round 8, not live until deployed). The wrong page needs a version 2, and so does any button that should open the exact item. The other fixes are in [NEXT_BATCH.md](NEXT_BATCH.md).

## Every other template the app has, already approved

Nothing to submit. Words and variables are in [META_TEMPLATES.md](META_TEMPLATES.md). These have the same buttons in Meta as in the app:

| Template | Sent by | Buttons | Sent | Failed |
|---|---|---|---|---|
| `askalert_inspection_reminder_vendor` | `booking-wa.ts` | "Open booking" `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` | 0 | 0 |
| `askalert_job_price_ready_vendor` | `booking-wa.ts` | "Open booking" `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` | 0 | 0 |
| `askalert_job_reminder` | Nothing sends it yet | none | 1 | 0 |
| `askalert_vendor_lead` | `vendor-lead-delivery.ts` | "Quote" (quick reply), "Use my rate card" (quick reply), "Decline" (quick reply) | 9 | 0 |
| `askalert_vendor_offer` | `process-jobs/vendor-offer-template.ts` | "View request" `https://www.askalert.com/app/request/open/?id={{1}}` | 5 | 0 |
| `askalert_waiting_expired` | database, `request_waiting_message` | none | 0 | 0 |

The three vendor copies (`askalert_inspection_choice_vendor`, `askalert_inspection_reminder_vendor`, `askalert_job_price_ready_vendor`) also need their own switch, which only a super admin can turn on.

## Sources for Meta's rules

- [Template categorization](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization)
- [Template pausing](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-pausing)
- [Error codes](https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes)

The Marketing risks are my reading of those pages. Meta decides.
