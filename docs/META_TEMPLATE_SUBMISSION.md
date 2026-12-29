# WhatsApp templates to submit to Meta

Written 29 December 2026. **Submit these 12 and nothing else.** The other templates are live already (42 `askalert_` templates and
`hello_world`, all Active): do not redraft them or submit them again. What is live is in [META_TEMPLATES.md](META_TEMPLATES.md).

Nothing in this file has been submitted.

- Every template: category **Utility**, language **English (`en`)**, no header and no footer.
- Variable type: **Number**. Copy `{{1}}`, `{{2}}` as they are. The code fills them by position, so a template with *named* variables would fail.
- Copy the text exactly. If Meta changes the category to Marketing, the code will refuse to send it: tell us instead of keeping it.
- After Meta approves one, open Admin, WA templates and press **Sync now**. "After approval" says what else is needed.

| # | Template | After approval |
|---|---|---|
| 1 | [`askalert_chat_message`](#askalert_chat_message) | Registry row and code |
| 2 | [`askalert_booking_update`](#askalert_booking_update) | Registry row and code |
| 3 | [`askalert_booking_cancelled`](#askalert_booking_cancelled) | Registry row and code |
| 4 | [`askalert_refund_update`](#askalert_refund_update) | Registry row and code |
| 5 | [`askalert_security_notice`](#askalert_security_notice) | Code |
| 6 | [`askalert_request_saved`](#askalert_request_saved) | Nothing. The reminder already uses this name |
| 7 | [`askalert_waiting_detail`](#askalert_waiting_detail) | Registry row and code |
| 8 | [`askalert_staff_reply`](#askalert_staff_reply) | Registry row and code |
| 9 | [`askalert_chat_media`](#askalert_chat_media) | Nothing. The code already uses this name |
| 10 | [`askalert_request_update`](#askalert_request_update) | Registry row and code |
| 11 | [`askalert_plan_ending`](#askalert_plan_ending) | Nothing. The code already uses this name |
| 12 | [`askalert_plan_ended`](#askalert_plan_ended) | Nothing. The code already uses this name |

## 1. `askalert_chat_message`
<a id="askalert_chat_message"></a>
For: Buyer, vendor. A chat message when the other person last wrote over 24 hours ago. The most used message of the pilot.

```
You have a new message from {{1}} on AskAlert about {{2}}. Open the chat to read it and reply: {{3}}. Reply STOP to stop messages.
```

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | topic | AC servicing |
| `{{3}}` | chat url | https://www.askalert.com/app/chat/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

Buttons: none.

The message itself is left out: it can hold anything. For a vendor the link is `/vendor/chat/open/?id=`.

After approval: Registry row and code.

## 2. `askalert_booking_update`
<a id="askalert_booking_update"></a>
For: Buyer, vendor. Check-in code, visit changes, missed visits and job progress.

```
Hi {{1}}, an update on booking {{2}} for {{3}}: {{4}}. Open it here: {{5}}. Reply STOP to stop messages.
```

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | booking ref | BK-936324 |
| `{{3}}` | service | AC servicing |
| `{{4}}` | update | the vendor asked to change the visit time |
| `{{5}}` | booking url | https://www.askalert.com/app/request/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

Buttons: none.

`update` is always one of our own fixed texts. For a vendor the link is `/vendor/bookings/detail/?id=`.

After approval: Registry row and code.

## 3. `askalert_booking_cancelled`
<a id="askalert_booking_cancelled"></a>
For: Buyer, vendor. A booking was cancelled.

```
Hi {{1}}, booking {{2}} for {{3}} was cancelled. If a payment was made, this page shows what happens next: {{4}}. Reply STOP to stop messages.
```

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | booking ref | BK-936324 |
| `{{3}}` | service | AC servicing |
| `{{4}}` | booking url | https://www.askalert.com/app/request/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

Buttons: none.

For a vendor the link is `/vendor/bookings/detail/?id=`.

After approval: Registry row and code.

## 4. `askalert_refund_update`
<a id="askalert_refund_update"></a>
For: Buyer. A refund was started.

```
Hi {{1}}, a refund of {{2}} for booking {{3}} was started. Banks can take a few working days. See the details here: {{4}}. Reply STOP to stop messages.
```

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | amount | NGN 5,000 |
| `{{3}}` | booking ref | BK-936324 |
| `{{4}}` | booking url | https://www.askalert.com/app/request/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

Buttons: none.

The amount is what goes back to this buyer.

After approval: Registry row and code.

## 5. `askalert_security_notice`
<a id="askalert_security_notice"></a>
For: Buyer, vendor. Two-factor or password changed.

```
Hi {{1}}, {{2}} on your AskAlert account. If this was not you, reset your password now: {{3}}. Reply STOP to stop messages.
```

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | change | two-factor authentication was turned off |
| `{{3}}` | reset url | https://www.askalert.com/auth/forgot-password/ |

Buttons: none.

After approval: Code.

## 6. `askalert_request_saved`
<a id="askalert_request_saved"></a>
For: Buyer. Replaces `askalert_account_link_reminder`, which Meta made Marketing. It reports the state of the person's own request and does not invite or sell. Meta can still decide otherwise.

```
Update on your AskAlert request {{1}}: it is saved, but it cannot go to vendors yet because no account is linked. Link your account here: {{2}}. Reply STOP to stop messages.
```

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | request ref | WA-99YVPZ |
| `{{2}}` | claim url | https://www.askalert.com/auth/claim/?token=Qm7xT2vK9dLpR4sW |

Buttons: none.

After approval: Nothing. The reminder already uses this name.

## 7. `askalert_waiting_detail`
<a id="askalert_waiting_detail"></a>
For: Buyer. One detail is missing before a saved request can go to vendors.

```
Hi {{1}}, your AskAlert account is linked. One detail is still needed before request {{2}} can go to vendors: which {{3}} service do you need? Reply here with the service.
```

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | request ref | WA-99YVPZ |
| `{{3}}` | category | cleaning |

Buttons: none.

After approval: Registry row and code.

## 8. `askalert_staff_reply`
<a id="askalert_staff_reply"></a>
For: Buyer, vendor. Staff answered someone who last wrote over 24 hours ago.

```
Hi {{1}}, the AskAlert team has replied to the question you sent us. Reply YES here to read the answer.
```

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |

Buttons: quick reply "Yes, show me".

When the person answers, the 24 hours open again and the staff reply can go.

After approval: Registry row and code.

## 9. `askalert_chat_media`
<a id="askalert_chat_media"></a>
For: Buyer, vendor. A photo or voice note in a chat.

```
You have a new {{1}} from {{2}} in your AskAlert chat. Open it here: {{3}}. Reply STOP to stop messages.
```

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | kind | photo |
| `{{2}}` | name | Ada |
| `{{3}}` | chat url | https://www.askalert.com/app/chat/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

Buttons: none.

After approval: Nothing. The code already uses this name.

## 10. `askalert_request_update`
<a id="askalert_request_update"></a>
For: Buyer. Vendors were asked; a price was agreed.

```
Hi {{1}}, an update on your AskAlert request {{2}}: {{3}}. Open it here: {{4}}. Reply STOP to stop messages.
```

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | request ref | WA-99YVPZ |
| `{{3}}` | update | we asked vendors for quotes |
| `{{4}}` | request url | https://www.askalert.com/app/request/open/?id=3f1c2a4e-7b5d-4c1e-9a86-2d0f6b8e4c17 |

Buttons: none.

`update` is one of our own fixed texts: "we asked vendors for quotes" or "you agreed a price with a vendor".

After approval: Registry row and code.

## 11. `askalert_plan_ending`
<a id="askalert_plan_ending"></a>
For: Buyer, vendor. The plan ends soon.

```
Hi {{1}}, your AskAlert {{2}} plan ends on {{3}}. It does not renew automatically. To renew, open {{4}}. Reply STOP to stop messages.
```

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | plan name | Starter |
| `{{3}}` | end date | 12 Jan 2027 |
| `{{4}}` | plan url | https://www.askalert.com/app/plan/ |

Buttons: none.

After approval: Nothing. The code already uses this name.

## 12. `askalert_plan_ended`
<a id="askalert_plan_ended"></a>
For: Buyer, vendor. The plan ended.

```
Hi {{1}}, your AskAlert {{2}} plan ended on {{3}}. To renew, open {{4}}. Reply STOP to stop messages.
```

| Variable | What it is | Sample |
|---|---|---|
| `{{1}}` | name | Ada |
| `{{2}}` | plan name | Starter |
| `{{3}}` | end date | 12 Jan 2027 |
| `{{4}}` | plan url | https://www.askalert.com/app/plan/ |

Buttons: none.

After approval: Nothing. The code already uses this name.
