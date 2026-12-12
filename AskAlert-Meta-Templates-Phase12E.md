# WhatsApp templates to submit to Meta (Phase 12E)

Four new message templates. All are **Utility**, language **English (en)**, with no emojis, no marketing wording and no links inside the text. Each has one fixed link button. They are already in the database as `draft`; after Meta approves one, set its status to `approved` in the admin templates desk.

Meta rules we followed: every `{{n}}` variable is in the body and none sits at the very start or end; each variable has a sample; the text is a service notice about something the person already has with AskAlert; nothing is promotional.

In the Meta console, Meta numbers the variables `{{1}}`, `{{2}}`… in order. The list under each template shows the order. AskAlert fills the values by name, so keep this order.

---

## 1. `askalert_visit_late_buyer`
Sent to the **buyer** about 30 minutes after the visit time when the vendor has not checked in.

| | |
|---|---|
| Category | Utility |
| Language | English |
| Button | Call to action, **Visit website**, text `Open request`, URL `https://www.askalert.com/app/requests` |

**Body**
```
Hi {{1}}, {{2}} has not checked in yet for your {{3}} inspection set for {{4}}. You can ask them where they are on AskAlert chat. Nothing is cancelled automatically.
```

| Variable | Meaning | Sample |
|---|---|---|
| {{1}} | Buyer first name | Ada |
| {{2}} | Vendor first name | Chidi |
| {{3}} | Service | AC servicing |
| {{4}} | Visit time | 10:00 AM |

---

## 2. `askalert_visit_late_vendor`
Sent to the **vendor** at the same moment, when they have not checked in.

| | |
|---|---|
| Category | Utility |
| Language | English |
| Button | Call to action, **Visit website**, text `Open booking`, URL `https://www.askalert.com/vendor/bookings` |

**Body**
```
Hi {{1}}, the buyer is waiting for your {{2}} inspection that was set for {{3}}. Please check in on AskAlert, or message the buyer to say when you will arrive.
```

| Variable | Meaning | Sample |
|---|---|---|
| {{1}} | Vendor first name | Chidi |
| {{2}} | Service | AC servicing |
| {{3}} | Visit time | 10:00 AM |

---

## 3. `askalert_bank_changed`
A safety notice to the **vendor** when the payout account on their profile is changed. It is sent right after the change, at any hour, unless the vendor has opted out of WhatsApp. The button opens the payout page, where the vendor can press "This was not me".

| | |
|---|---|
| Category | Utility |
| Language | English |
| Button | Call to action, **Visit website**, text `Review account`, URL `https://www.askalert.com/vendor/account/payout` |

**Body**
```
Hi {{1}}, the payout account on your AskAlert profile was changed to one ending {{2}}. Payouts are paused until {{3}} as a safety check. If this was not you, open AskAlert now to review it.
```

| Variable | Meaning | Sample |
|---|---|---|
| {{1}} | Vendor first name | Chidi |
| {{2}} | Last 4 digits of the account | 4821 |
| {{3}} | When payouts resume | 14 Dec, 10:00 AM |

Only the last 4 digits are ever sent. The full account number is never stored or sent.

---

## 4. `askalert_inspection_fee_receipt`
Sent to the **buyer** after the **inspection fee** is paid. It replaces `askalert_booking_confirmed` for this one moment. It is a receipt for one booking with its reference, so Meta files it as Utility.

**If you already submitted `askalert_inspection_booked`:** Meta marked it Marketing and will not let that name be re-categorised. Delete it in Meta (or ignore it) and submit this new name instead. The old draft row is removed from the database by migration 31.

| | |
|---|---|
| Category | Utility |
| Language | English |
| Button | Call to action, **Visit website**, text `View booking`, URL `https://www.askalert.com/app/requests` |

**Body**
```
Hi {{1}}, we received your inspection fee of {{2}} for booking {{3}} ({{4}}). Your inspection with {{5}} is set for {{6}}.
```

| Variable | Meaning | Sample |
|---|---|---|
| {{1}} | Buyer first name | Ada |
| {{2}} | Inspection fee | NGN 5,000 |
| {{3}} | Booking reference | BK-936324 |
| {{4}} | Service | AC servicing |
| {{5}} | Vendor first name | Chidi |
| {{6}} | When the visit is | 13 Dec at 10:00 AM (or "a time to be agreed with the vendor" when no time is set yet) |

The arrival code is never in the template. The buyer sees it in the app. No wording asks the buyer to do anything, which is what keeps it Utility.

---

## Already registered template that stays as it is

`askalert_booking_confirmed` ("Booking {{booking_ref}} is confirmed: {{service}} on {{date}} in {{location}}. Open your booking for details.") is **not changed and needs no new approval**. It is now used only when the **job** is paid. The service name is filled in properly, and {{date}} says "the date you agree with the vendor" instead of showing the visit date.

## Already registered templates the new reminders reuse

The 1-hour and at-the-visit reminders use the template that is already registered, `askalert_inspection_reminder` (body: "Hi {{name}}, a reminder: your inspection for {{service}} is on {{visit_date}} at {{visit_time}}."). If it is not yet approved, the 1-hour, at-the-visit, 2-hour and 24-hour reminders can only go out inside the 24-hour chat window until it is.

## What turns on when each one is approved

| Template | Until approved | After approval |
|---|---|---|
| `askalert_visit_late_buyer` / `_vendor` | Late note goes in-app and as a push; on WhatsApp only inside the 24-hour window | Also reaches people outside the window |
| `askalert_bank_changed` | The vendor gets the in-app and push notice only | Also gets the WhatsApp safety alert |
| `askalert_inspection_fee_receipt` | The buyer gets the in-app and push notice only; nothing wrong is sent on WhatsApp | The buyer also gets this WhatsApp note after paying the inspection fee |

Who actually gets a WhatsApp reminder is still decided on the server at send time: buyers need a plan with WhatsApp (or the optional free allowance an admin can switch on), vendors use their monthly alert allowance, and reminders for paid visits are never limited. Keep `WHATSAPP_REPLY_MODE` at `allowlist` until the booking-flow check passes.
