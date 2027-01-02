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
