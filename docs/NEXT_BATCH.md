# Next batch

Nothing here is built. It is not part of the Round 8 deploy.

## Refund completed by Flutterwave's signed message

Switch: `refund_webhook_completion`, OFF by default. While it is off, nothing changes from today.

**When a message counts.** Flutterwave sends a signed refund message. It is accepted only if ALL of these match:

1. The signature is valid.
2. The refund number is the one we stored.
3. Our reference matches.
4. The amount matches exactly (whole kobo, and the currency).

**What it may do.**

- Move a refund we already sent from "Sending" to its final status, sent or failed, with the states we already have.
- Nothing else. It NEVER sends, retries or creates a refund, and never changes an amount or a fee.

**Safe in any order.**

- The same message twice changes the refund once.
- It is safe before, after or at the same moment as a staff member presses "Check status".

**Anything that does not match** is stored and shown to staff as "Refund message needs a look", with nothing changed.

**Audit log.** Every status change it makes is written there with the words "Flutterwave confirmed this refund".

**Tests first, before the code:**

- wrong signature
- wrong amount
- wrong reference
- wrong refund number
- duplicate message
- out-of-order message: an older "processing" after the final one, and a message before and after "Check status"
- switch off: nothing changes

**Look at while building.**

- The signature is checked in the Worker `apps/edge-webhooks` and in `ingest-webhook`; `process-jobs` handles `refund.*`. Today these messages arrive there as `refund.unnamed`.
- A real example is refund 128358. Its signed messages said processing, pending-bank-transfer, then completed-bank-transfer, while Flutterwave's read address answered "Not Found". Decide which of their words mean sent, which mean failed, and which mean wait.
- In those messages the transaction number was different from ours, so it must not be one of the checks.

## WhatsApp templates: five fixes

Found on 2 January 2027, see [META_TEMPLATE_SHEET.md](META_TEMPLATE_SHEET.md). An approved template is never edited in Meta. We make a new version.

**1. `askalert_visit_late_buyer_v2`, with a buyer link.** The live one sends a buyer to the vendor's page, `/vendor/bookings`.

- Same words and the same four variables as the live one. Category Utility, footer `Reply STOP to stop messages`.
- Button: "Open request", dynamic, `https://www.askalert.com/app/request/open/?id={{1}}`. The sender already passes the request id.
- A draft row in the registry with `replaces = 'askalert_visit_late_buyer'`, so it takes over by itself after approval and Sync now. Then a block in the sheet, for the owner to submit.

**2. Yes and No taps on `askalert_waiting_confirm`.** Do this before anything sends it.

- Today only a typed "yes" or "no" is understood. A tap on the template comes back as the word on the button, and falls through.
- A tap must do the same as the typed word, for the request that message was about, or the one open question. With no open question: "That request is no longer waiting."
- Tests: Yes, No, the same tap twice, a tap after the request expired, a tap with two requests waiting, and a "Yes" on some other message.

**3. The two chat photo templates must obey a switch.** Today approval alone starts `askalert_chat_media` and `askalert_chat_media_vendor`.

- A new switch, OFF by default, checked in `chat_media_template`. Off: the notice in the app, as now. `chat_media_into_whatsapp` stays what it is: the picture itself, inside 24 hours.
- Test: both templates approved and the switch off, nothing is queued.
- Keep both out of Meta until this is live.

**4. Template status changes from Meta, by themselves.** Today the app learns of them only when someone presses Sync now.

- Read Meta's signed messages about a template's status and category (`message_template_status_update`, `template_category_update`). Each must also be switched on for our app in Meta, by the owner.
- Paused, rejected, disabled or moved to Marketing: stop sending it at once, go back to the old version if there is one, and tell staff with Meta's reason. Approved again: the same checks as Sync now.
- One sync a day as a safety net, in case a message is missed. Keep it light.
- Also handle Meta's answers 132015 (paused) and 132016 (disabled) like the wrong-template errors: stop after the first one.
- Tests: wrong signature, the same message twice, an older message after a newer one, a template we do not know.

**5. The safer words for the four plan templates.** Put the sheet's safer words and the button "View plan" in the registry, for `askalert_plan_ending`, `askalert_plan_ended` and their vendor copies, so that Admin stops showing "Differs from our text".

- First check which words the owner submitted. The registry must be the same as Meta, letter for letter.
- Words only. The variables and the two addresses stay. Update the sheet and [META_TEMPLATE_SUBMISSION.md](META_TEMPLATE_SUBMISSION.md) too.

**Small one, found on the way.** "Make a request" on the empty chat list links to `/app/request/`, which has no page. The Round 8 redirect now takes it to the list of requests. Give it the page where a request is made.
