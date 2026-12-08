MONEY RULES (apply to every prompt in this phase)
- All money in integer kobo. Flutterwave takes naira in major units: convert in ONE helper (toFlwAmount / fromFlwAmount) with tests.
- Server decides every amount, fee, commission and VAT; the client never sends a price.
- Never log names, phone numbers, account numbers, BVN/NIN, card data or message text. Secrets only in server-side secrets; never commit. Do not paste keys in chat.
- Every state change is idempotent (tx_ref / idempotency key). Webhooks are verified (signature header) AND the transaction is re-verified server-side with Flutterwave's verify API before any state changes.
- Rates (commission, VAT, plan prices, credit costs) live in versioned settings editable by admin_super only; each payment stores a snapshot of the rates used.
- Escrow/hold/protected wording stays out of the UI unless the feature is enabled (copy-lint).
- Every task ends with a sandbox proof run and a short report: what was built, test output, screenshots.