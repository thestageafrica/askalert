# WhatsApp templates to submit to Meta

Written 31 December 2026. The wording of the 14 is final (the owner's copy sheet). **Submit these and nothing else.** The 42 `askalert_` templates that are live stay as they are: do not redraft, edit or submit them again. What is live is in [META_TEMPLATES.md](META_TEMPLATES.md).

**Nothing in this file has been submitted.**

- Every template: category **Utility**, language **English (`en`)**, no header, footer **`Reply STOP to stop messages`**.
- Variable type: **Number**. Copy `{{1}}`, `{{2}}` as they are. The code fills them by position, so a template with *named* variables would fail.
- Button "Visit website": **Dynamic** has `{{1}}` at the end of the address and needs the sample. **Static** has no variable.
- Copy the text exactly. If Meta changes the category to Marketing, the code refuses to send it: tell us instead of keeping it.
- Deploy migration 531 and `process-jobs` first. Then, after Meta approves one, open Admin, WA templates, and press **Sync now**.
- **Taking over:** templates 6 to 9 replace a live one. The code keeps using the old one until Sync now has seen the new one as approved, and goes back to the old one if Meta later pauses it. Keep the four old ones in Meta.

## Order to submit

| Order | Template | For | After approval |
|---|---|---|---|
| 1 | [`askalert_request_saved`](#askalert_request_saved) | Buyer | Nothing |
| 2 | [`askalert_plan_ending`](#askalert_plan_ending) | Buyer | Nothing |
| 3 | [`askalert_plan_ending_vendor`](#askalert_plan_ending_vendor) | Vendor | Nothing |
| 4 | [`askalert_plan_ended`](#askalert_plan_ended) | Buyer | Nothing |
| 5 | [`askalert_plan_ended_vendor`](#askalert_plan_ended_vendor) | Vendor | Nothing |
| 6 | [`askalert_vendor_lead_v2`](#askalert_vendor_lead_v2) | Vendor | Nothing: the sender changes over by itself |
| 7 | [`askalert_booking_paid_buyer`](#askalert_booking_paid_buyer) | Buyer | Nothing: the sender changes over by itself |
| 8 | [`askalert_quotes_ready_v2`](#askalert_quotes_ready_v2) | Buyer | Nothing: the sender changes over by itself |
| 9 | [`askalert_inspection_fee_receipt_v2`](#askalert_inspection_fee_receipt_v2) | Buyer | Nothing: the sender changes over by itself |
| 10 | [`askalert_chat_message`](#askalert_chat_message) | Buyer | Code: nothing sends it yet |
| 11 | [`askalert_chat_message_vendor`](#askalert_chat_message_vendor) | Vendor | Code: nothing sends it yet |
| 12 | [`askalert_chat_media`](#askalert_chat_media) | Buyer, **held** | Nothing in the code. Submit it when the picture switch goes on |
| 13 | [`askalert_chat_media_vendor`](#askalert_chat_media_vendor) | Vendor, **held** | Nothing in the code. Submit it when the picture switch goes on |
| 14 | [`askalert_booking_update`](#askalert_booking_update) | Buyer | Code: nothing sends it yet |
| 15 | [`askalert_booking_update_vendor`](#askalert_booking_update_vendor) | Vendor | Code: nothing sends it yet |
| 16 | [`askalert_booking_cancelled`](#askalert_booking_cancelled) | Buyer | Code: nothing sends it yet |
| 17 | [`askalert_booking_cancelled_vendor`](#askalert_booking_cancelled_vendor) | Vendor | Code: nothing sends it yet |
| 18 | [`askalert_refund_update`](#askalert_refund_update) | Buyer | Code: nothing sends it yet |
| 19 | [`askalert_request_update`](#askalert_request_update) | Buyer | Code: nothing sends it yet |
| 20 | [`askalert_security_notice`](#askalert_security_notice) | Buyer and vendor | Code: nothing sends it yet |

## The vendor copies

These buyer buttons open a page in the buyer area, which does not work for a vendor. So each has a copy with the same words and a button to the vendor's own page:

| Buyer template | Vendor copy | Its button opens |
|---|---|---|
| `askalert_plan_ending` | `askalert_plan_ending_vendor` | `/vendor/plan/` |
| `askalert_plan_ended` | `askalert_plan_ended_vendor` | `/vendor/plan/` |
| `askalert_chat_message` | `askalert_chat_message_vendor` | `/vendor/chat/open/?id={{1}}` |
| `askalert_chat_media` | `askalert_chat_media_vendor` | `/vendor/chat/open/?id={{1}}` |
| `askalert_booking_update` | `askalert_booking_update_vendor` | `/vendor/bookings/detail/?id={{1}}` |
| `askalert_booking_cancelled` | `askalert_booking_cancelled_vendor` | `/vendor/bookings/detail/?id={{1}}` |

`askalert_request_update` needs no copy: only a buyer gets it (vendors were asked, a price was agreed). Checked in the code on 31 December 2026.

## 1. `askalert_request_saved`
<a id="askalert_request_saved"></a>
For: Buyer. A request that waits for an account.

```
Update on your AskAlert request {{1}}: it is saved, but it cannot go to vendors until you link your account. Tap below to link it.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | request ref | WA-99YVPZ |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| Link account | Visit website, dynamic | `https://www.askalert.com/auth/claim/?token={{1}}` | Qm7xT2vK9dLpR4sW |

`{{1}}` on the button is the one-time token. The message goes on its own once Meta approves it.

## 2. `askalert_plan_ending`
<a id="askalert_plan_ending"></a>
For: Buyer.

```
Hi {{1}}, your AskAlert {{2}} plan ends on {{3}}. It does not renew automatically. Tap below to renew.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | plan name | Starter |
| `{{3}}` | end date | 12 Jan 2027 |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| Renew plan | Visit website, static | `https://www.askalert.com/app/plan/` |  |

Goes on its own once approved.

## 3. `askalert_plan_ending_vendor`
<a id="askalert_plan_ending_vendor"></a>
For: Vendor. The same words as `askalert_plan_ending`, with a button to the vendor page.

```
Hi {{1}}, your AskAlert {{2}} plan ends on {{3}}. It does not renew automatically. Tap below to renew.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Chidi |
| `{{2}}` | plan name | Vendor Pro |
| `{{3}}` | end date | 12 Jan 2027 |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| Renew plan | Visit website, static | `https://www.askalert.com/vendor/plan/` |  |

Goes on its own once approved.

## 4. `askalert_plan_ended`
<a id="askalert_plan_ended"></a>
For: Buyer.

```
Hi {{1}}, your AskAlert {{2}} plan ended on {{3}}. Tap below to renew.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | plan name | Starter |
| `{{3}}` | end date | 12 Jan 2027 |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| Renew plan | Visit website, static | `https://www.askalert.com/app/plan/` |  |

Goes on its own once approved.

## 5. `askalert_plan_ended_vendor`
<a id="askalert_plan_ended_vendor"></a>
For: Vendor. The same words as `askalert_plan_ended`, with a button to the vendor page.

```
Hi {{1}}, your AskAlert {{2}} plan ended on {{3}}. Tap below to renew.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Chidi |
| `{{2}}` | plan name | Vendor Pro |
| `{{3}}` | end date | 12 Jan 2027 |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| Renew plan | Visit website, static | `https://www.askalert.com/vendor/plan/` |  |

Goes on its own once approved.

## 6. `askalert_vendor_lead_v2`
<a id="askalert_vendor_lead_v2"></a>
For: Vendor. Takes over from `askalert_vendor_lead`.

```
New AskAlert lead {{1}}: a buyer needs {{2}} for {{3}} in {{4}}. Reply below to send a quote or decline this lead.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | lead ref | LEAD-100 |
| `{{2}}` | service | catering |
| `{{3}}` | quantity text | 250 guests |
| `{{4}}` | location | Lekki Phase 1 |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| Quote | Quick reply |  |  |
| Decline | Quick reply |  |  |

Keep the quick replies. The footer is the same line as the others. The third old button, "Use my rate card", is gone.

## 7. `askalert_booking_paid_buyer`
<a id="askalert_booking_paid_buyer"></a>
For: Buyer. Takes over from `askalert_booking_confirmed`.

```
Hi {{1}}, we received your payment for {{2}}, booking {{3}}. Open your booking to see the next steps with your vendor.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | service | AC servicing |
| `{{3}}` | booking ref | BK-936324 |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| View booking | Visit website, dynamic | `https://www.askalert.com/app/request/open/?id={{1}}` | 3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

## 8. `askalert_quotes_ready_v2`
<a id="askalert_quotes_ready_v2"></a>
For: Buyer. Takes over from `askalert_quotes_ready`.

```
Hi {{1}}, vendors have replied to your request {{2}}. Open it to review and compare their quotes.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | request ref | WA-99YVPZ |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| Review quotes | Visit website, dynamic | `https://www.askalert.com/app/request/open/?id={{1}}` | 3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

## 9. `askalert_inspection_fee_receipt_v2`
<a id="askalert_inspection_fee_receipt_v2"></a>
For: Buyer. Takes over from `askalert_inspection_fee_receipt`.

```
Hi {{1}}, we received your inspection fee of {{2}} for booking {{3}} ({{4}}). Vendor: {{5}}. Visit: {{6}}. Open your booking for details.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | amount | NGN 5,000 |
| `{{3}}` | booking ref | BK-936324 |
| `{{4}}` | service | AC servicing |
| `{{5}}` | vendor first name | Chidi |
| `{{6}}` | visit | 13 Dec at 10:00 AM |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| View booking | Visit website, dynamic | `https://www.askalert.com/app/request/open/?id={{1}}` | 3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

When no visit time is set, the code writes "to be agreed with the vendor" as `{{6}}`.

## 10. `askalert_chat_message`
<a id="askalert_chat_message"></a>
For: Buyer.

```
Hi {{1}}, you have a new message from {{2}} on AskAlert about {{3}}. Open the chat to read it and reply.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | sender | Chidi |
| `{{3}}` | topic | AC servicing |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| Open chat | Visit website, dynamic | `https://www.askalert.com/app/chat/open/?id={{1}}` | 3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

## 11. `askalert_chat_message_vendor`
<a id="askalert_chat_message_vendor"></a>
For: Vendor. The same words as `askalert_chat_message`, with a button to the vendor page.

```
Hi {{1}}, you have a new message from {{2}} on AskAlert about {{3}}. Open the chat to read it and reply.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Chidi |
| `{{2}}` | sender | Ada |
| `{{3}}` | topic | AC servicing |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| Open chat | Visit website, dynamic | `https://www.askalert.com/vendor/chat/open/?id={{1}}` | 3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

## 12. `askalert_chat_media`
<a id="askalert_chat_media"></a>
For: Buyer. **Held until its switch is on.**

```
You have a new {{1}} from {{2}} in your AskAlert chat. Open the chat to view it.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | kind | photo |
| `{{2}}` | name | Ada |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| Open chat | Visit website, dynamic | `https://www.askalert.com/app/chat/open/?id={{1}}` | 3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

## 13. `askalert_chat_media_vendor`
<a id="askalert_chat_media_vendor"></a>
For: Vendor. The same words as `askalert_chat_media`, with a button to the vendor page. **Held until its switch is on.**

```
You have a new {{1}} from {{2}} in your AskAlert chat. Open the chat to view it.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | kind | photo |
| `{{2}}` | name | Ada |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| Open chat | Visit website, dynamic | `https://www.askalert.com/vendor/chat/open/?id={{1}}` | 3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

## 14. `askalert_booking_update`
<a id="askalert_booking_update"></a>
For: Buyer.

```
Hi {{1}}, an update on booking {{2}} for {{3}}: {{4}}. Open the booking for details.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | booking ref | BK-936324 |
| `{{3}}` | service | AC servicing |
| `{{4}}` | update text | the vendor asked to change the visit time |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| View booking | Visit website, dynamic | `https://www.askalert.com/app/request/open/?id={{1}}` | 3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

**Rule: `{{4}}` is always one of our own fixed texts, never free text.** Nothing a buyer, a vendor or staff typed may go in it.

## 15. `askalert_booking_update_vendor`
<a id="askalert_booking_update_vendor"></a>
For: Vendor. The same words as `askalert_booking_update`, with a button to the vendor page.

```
Hi {{1}}, an update on booking {{2}} for {{3}}: {{4}}. Open the booking for details.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Chidi |
| `{{2}}` | booking ref | BK-936324 |
| `{{3}}` | service | AC servicing |
| `{{4}}` | update text | the vendor asked to change the visit time |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| View booking | Visit website, dynamic | `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` | 3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

**Rule: `{{4}}` is always one of our own fixed texts, never free text.** Nothing a buyer, a vendor or staff typed may go in it.

## 16. `askalert_booking_cancelled`
<a id="askalert_booking_cancelled"></a>
For: Buyer.

```
Hi {{1}}, booking {{2}} for {{3}} was cancelled. Open the booking to see what happens next, including any payment.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | booking ref | BK-936324 |
| `{{3}}` | service | AC servicing |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| View booking | Visit website, dynamic | `https://www.askalert.com/app/request/open/?id={{1}}` | 3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

## 17. `askalert_booking_cancelled_vendor`
<a id="askalert_booking_cancelled_vendor"></a>
For: Vendor. The same words as `askalert_booking_cancelled`, with a button to the vendor page.

```
Hi {{1}}, booking {{2}} for {{3}} was cancelled. Open the booking to see what happens next, including any payment.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Chidi |
| `{{2}}` | booking ref | BK-936324 |
| `{{3}}` | service | AC servicing |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| View booking | Visit website, dynamic | `https://www.askalert.com/vendor/bookings/detail/?id={{1}}` | 3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

## 18. `askalert_refund_update`
<a id="askalert_refund_update"></a>
For: Buyer only.

```
Hi {{1}}, a refund of {{2}} for booking {{3}} was started. Banks can take a few working days. Open the booking for the details.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | amount | NGN 5,000 |
| `{{3}}` | booking ref | BK-936324 |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| View booking | Visit website, dynamic | `https://www.askalert.com/app/request/open/?id={{1}}` | 3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

**Rule: send it only when `payment_refunded` is recorded, never when a refund is only requested.**

## 19. `askalert_request_update`
<a id="askalert_request_update"></a>
For: Buyer only.

```
Hi {{1}}, an update on your AskAlert request {{2}}: {{3}}. Open it to see more.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | request ref | WA-99YVPZ |
| `{{3}}` | update text | we asked vendors for quotes |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| View request | Visit website, dynamic | `https://www.askalert.com/app/request/open/?id={{1}}` | 3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

`{{3}}` is one of our own fixed texts.

## 20. `askalert_security_notice`
<a id="askalert_security_notice"></a>
For: Buyer and vendor. The password page is the same for both.

```
Hi {{1}}, {{2}} on your AskAlert account. If this was not you, reset your password now.
```

Footer: `Reply STOP to stop messages`

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | change | two-factor authentication was turned off |

| Button | Type | Address | Sample for `{{1}}` |
|---|---|---|---|
| Reset password | Visit website, static | `https://www.askalert.com/auth/forgot-password/` |  |

`{{2}}` is one of our own fixed texts.

## No longer on this list

`askalert_waiting_detail` and `askalert_staff_reply` were on the list of 29 December and are not in the final copy sheet. Do not submit them. Nothing in the code sends them.
