# WhatsApp template event map (Prompt 79)

This maps each template event to the code that should send it. Status is checked against the code in this repo.

- **Wired**: a producer in the app calls the send path.
- **Hook only**: the decision or payload helper exists, but nothing calls it yet.
- **Not wired**: no WhatsApp send exists for this event.

## Safety fix made in this pass

`lookupTemplate` in `supabase/functions/process-jobs/outbox-store.ts` used to fall back to the registry's sample values when a row had no `templateValues`. A real buyer could have received "Ada / WA-99YVPZ / catering". It now fails closed. A template is sent only when the row names its event and carries real values. Otherwise the row is skipped with `template_event_missing` or `template_values_missing`.

## Event table

| Event | Template | Status | Producer or gap |
| --- | --- | --- | --- |
| `request_received` | `askalert_request_received` | Not wired | The capture confirmation is free-form text. No row sets `templateValues`. |
| `quotes_ready` | `askalert_quotes_ready` | Wired | Prompt 100: `buyer_update_deliveries` drain enqueues interactive quote cards (window open) or this template (window closed / free nudge) via `whatsapp_outbox`. |
| `lead_alert` | `askalert_vendor_lead` | Hook only | `decideVendorLeadDelivery` and `vendorLeadOutboxPayload` exist and are tested, but nothing calls them. The payload has no `templateValues`. It needs `lead_ref`, `service`, `quantity_text`, `location`. |
| `lead_reminder` | `askalert_vendor_lead_reminder` | Not wired | No producer. Needs a scheduled job. |
| `booking_confirmed` | `askalert_booking_confirmed` | Not wired | No WhatsApp send found. |
| `payment_issue` | `askalert_payment_update` | Not wired | No WhatsApp send found. |
| `reminder` | `askalert_job_reminder` | Not wired | No producer. Needs a scheduled job. |
| `claim_update` | `askalert_claim_update` | Not wired | No WhatsApp send found. |
| `signin_link` | `askalert_signin_link` | Not wired | No producer. Template is Utility-safe (see WHATSAPP_TEMPLATES.md item 9). |
| `account_verified` | `askalert_account_verified` | Not wired | Phone verification (Prompt 77) completes without a WhatsApp send. Hook point: `complete_phone_verification_from_whatsapp`. |
| `inspection_scheduled` | `askalert_inspection_scheduled` | Not wired | No producer. |
| `inspection_quote_ready` | `askalert_inspection_quote_ready` | Not wired | No producer. |
| `request_expired` | `askalert_request_expired` | Not wired | No producer. Needs a scheduled job. |
| `balance_due` | `askalert_balance_due` | Not wired | No producer. |
| `review_request` | `askalert_review_request` | Not wired | No producer. |
| `vendor_approved` | `askalert_vendor_approved` | Not wired | Approval sends an in-app and email status message only. |
| `vendor_needs_info` | `askalert_vendor_needs_info` | Not wired | Needs-info sends an in-app and email status message only. |
| `quote_accepted` | `askalert_quote_accepted` | Not wired | No producer. |
| `payment_received_vendor` | `askalert_payment_received_vendor` | Not wired | No producer. |
| `payout_sent` | `askalert_payout_sent` | Not wired | No producer. |
| `vendor_lead_digest` | `askalert_vendor_lead_digest` | Not wired | No producer. Needs a scheduled job. |
| `vendor_document_expiring` | `askalert_vendor_document_expiring` | Not wired | No producer. Needs a scheduled job. |
| `plug_reward_earned` | `askalert_plug_reward_earned` | Not wired | Marketing opt-in rules apply only if Meta reclassifies it as MARKETING. |

## What is needed to wire the hooks

1. A dispatcher that calls `decideVendorLeadDelivery` for each new lead and writes the outbox row with `templateValues`. This covers `lead_alert` and the `lead_reminder` follow-up.
2. Scheduled jobs for `lead_reminder`, `request_expired`, `vendor_lead_digest`, `vendor_document_expiring`, and `reminder`.
3. Event hooks for the buyer and vendor transactional events: booking, payment, claim, inspection, quote acceptance, payout, and review.
4. A test per hook that asserts the `templateValues` keys match the template's `variable_names`.

Until these land, the registry rows stay as they are. Nothing sends them, and the send path now refuses to send without real values.
