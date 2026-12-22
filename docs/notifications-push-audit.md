# Notifications and push: audit

Written 2026-12-22. Read-only audit: no code, migration or data changed. Texts are the templates in code (the `notification_templates` table as the migrations leave it, and the SQL and TypeScript that write notices). No real data is quoted.

## 1. The short answer

Only one thing in the system sends a push for a notice: the **buyer delivery drain** (`process-jobs`, `buyer-deliveries.ts`), which calls `send-push` for rows in `buyer_update_deliveries`. The test button (`send-test-push`) is the only other caller. Everything else writes a row to `notifications` and stops there.

- `notify()` and its 122 templates: 108 declare a push channel, but `notify()` posts to `send-push` through `app.supabase_url` and `app.cron_secret` (NULL in production) and the `pg_net` schema (it does not exist; the schema is `net`). It has never pushed.
- Directly written notices (vendor status, vendor leads, chat, admin messages, cancellations, accepted and closed quotes and so on) have no push call at all.
- **Vendors have no push path of any kind.** The drain only handles buyers. A vendor is reached by the in-app row, an email (a trigger queues one) and, for leads, a WhatsApp template.
- The `whatsapp` channel and `wa_template` on notify() templates are not read by any sender I could find, so they are declared only.

### Counts

| Count | Number | Definition |
|---|---|---|
| Events total | 160 | 122 notify() templates + 21 drain milestones + 17 directly written notices (vendor_offer is in the last group) |
| Events with a working push today | 17 | 15 drain milestones with a push channel + vendor_offer + the test push |
| In-app only (no push declared) | 16 | 12 notify() templates without a push channel + 4 drain milestones whose fan-out is in-app only (nothing_yet, shortlist_reminder, parked, reopened); a further 2 templates go to the admin bell only. Not counted here: the directly written notices, none of which push |
| Ungated notify() pushes | 108 | templates that declare push. If notify() worked, none would pass a quiet-hours check (send-push has none) and all fall in the `locked` preference group, because notify event keys are not in `notification_group_for`, so a person's push switch for a group would not apply |
| Vendor events without push | 59 certain, plus 10 either | 52 templates addressed to a vendor + 7 directly written vendor notices; 10 more templates leave the recipient to the caller and can reach a vendor. None has a push path |

## 2. How a notice reaches a phone today

| Path | What it does | Gates it applies |
|---|---|---|
| Drain (buyer only) | `buyer_fanout_milestone` and `buyer_fanout_vendor_offer` write the `notifications` row and one `buyer_update_deliveries` row per channel. `process-jobs` claims 20 rows at a time and, for push, calls `send-push` with the notice id | the person's own switch for mode, channel and kind (`notification_pref_check`; `locked` kinds always pass); a muted request (status `muted`); quiet hours (global per-channel switch, the person's hours, the exemptions); a nudge throttle on four milestones; no second queued row for the same request, milestone and channel; failures retried with back-off and failed after 5 tries |
| send-push | reads the notice, checks the person's push switch again (kind = `data.milestone`, else `event_type`), sends to every subscription of that user, removes a subscription on 404 or 410 | the push switch only. **No quiet hours, no throttle** |
| notify() | writes the `notifications` row, then tries `pg_net.http_post` to `send-push` | none of its own; the post never happens in production |
| Direct insert | writes the row | none; no push attempt |
| send-test-push | the settings page button | 1 per 30 s and 10 per hour; reports what the push service accepted |

What shows a send: the drain writes `buyer_update_deliveries.status` (`sent`, `queued` while held, `skipped` with a reason such as `pref_off`, `no_subscription`, `entitlement_blocked`, `failed`, `muted`) and `notification_pref_skips` for preference skips. notify() and the direct inserts write only the notice.

## 3. Inventory

### 3a. Drain milestones (buyer). Title and body are what `buyer_milestone_copy` returns, unless the writer passes its own

| Event | Title as shown | Body as shown | Channels | Push path | Preference group | Quiet hours | Throttle / note | Record |
|---|---|---|---|---|---|---|---|---|
| request_received | We got your ask | AskAlert is matching verified vendors near you. | in-app, WhatsApp | NONE | quotes | n/a | no push channel in the fan-out | buyer_update_deliveries row per channel |
| vendors_contacted | Vendors contacted | We asked vendors for quotes. Contact details stay private until you book. | in-app, push, WhatsApp, email | drain | quotes | held 21:00 to 07:00 unless the buyer acted in the last 30 min |  | buyer_update_deliveries row per channel |
| first_quote | First quote in | A vendor replied. More quotes may still arrive. | in-app, push, WhatsApp, email | drain | quotes | held 21:00 to 07:00 unless the buyer acted in the last 30 min | push and WhatsApp are superseded by vendor_offer within 10 s | buyer_update_deliveries row per channel |
| quotes_ready | Quotes ready | Your shortlist is ready. Compare and pick one. | in-app, push, WhatsApp, email | drain | quotes | held 21:00 to 07:00 unless the buyer acted in the last 30 min | throttle 1 h; push and WhatsApp superseded by vendor_offer within 10 s | buyer_update_deliveries row per channel |
| nothing_yet | Still waiting on vendors | No quotes yet. You can widen the search, wait a bit longer, or edit your ask. | in-app only | NONE | reminders | n/a | throttle 2 h | buyer_update_deliveries row per channel |
| negotiation_update | Negotiation update | There is a new offer on your ask. | in-app, push, WhatsApp, email | drain | quotes | held 21:00 to 07:00 unless the buyer acted in the last 30 min |  | buyer_update_deliveries row per channel |
| shortlist_ready | Your shortlist is ready | Pick a vendor to book. Open the app to compare. | in-app, push, WhatsApp, email | drain | quotes | held 21:00 to 07:00 unless the buyer acted in the last 30 min | throttle 1 h | buyer_update_deliveries row per channel |
| deal_agreed | Deal agreed | You accepted a quote. Next step is payment. | in-app, push, WhatsApp, email | drain | quotes | held 21:00 to 07:00 unless the buyer acted in the last 30 min |  | buyer_update_deliveries row per channel |
| booking_confirmed | Booking confirmed | Your booking is confirmed. We will keep you updated. | in-app, push, WhatsApp, email | drain | booking | exempt | quiet-hours exempt | buyer_update_deliveries row per channel |
| inspection_scheduled | Inspection Scheduled | There is an update on your ask. | in-app, push, WhatsApp, email | drain | booking | held 21:00 to 07:00 unless the buyer acted in the last 30 min | body is rewritten with the visit time when a time is given | buyer_update_deliveries row per channel |
| check_in_code | Check In Code | There is an update on your ask. | in-app, push, WhatsApp, email | drain | booking | exempt | quiet-hours exempt | buyer_update_deliveries row per channel |
| quote_ready_approve | Quote Ready Approve | There is an update on your ask. | in-app, push, WhatsApp, email | drain | booking | held 21:00 to 07:00 unless the buyer acted in the last 30 min |  | buyer_update_deliveries row per channel |
| job_started | Job Started | There is an update on your ask. | in-app, push, WhatsApp, email | drain | booking | held 21:00 to 07:00 unless the buyer acted in the last 30 min |  | buyer_update_deliveries row per channel |
| job_completed | Job completed | Confirm the job is done, then leave a quick review. | in-app, push, WhatsApp, email | drain | booking | held 21:00 to 07:00 unless the buyer acted in the last 30 min |  | buyer_update_deliveries row per channel |
| payment_due | Payment due | Finish payment to confirm your booking. | in-app, push, WhatsApp, email | drain | locked | exempt | locked (always sent); quiet-hours exempt | buyer_update_deliveries row per channel |
| review_request | How did it go? | Tap to leave a rating. It helps the next buyer. | in-app, push, WhatsApp, email | drain | booking | held 21:00 to 07:00 unless the buyer acted in the last 30 min |  | buyer_update_deliveries row per channel |
| claim_update | Claim Update | There is an update on your ask. | in-app, push, WhatsApp, email | drain | locked | held 21:00 to 07:00 unless the buyer acted in the last 30 min | locked | buyer_update_deliveries row per channel |
| shortlist_reminder | Still deciding? | Your shortlist is waiting. Pick a vendor or reopen later. | in-app only | NONE | reminders | n/a | throttle 24 h | buyer_update_deliveries row per channel |
| parked | Request parked | We parked this ask after two reminders. Tap Reopen when you are ready. | in-app only | NONE | quotes | n/a |  | buyer_update_deliveries row per channel |
| reopened | Request reopened | Your ask is active again. | in-app only | NONE | quotes | n/a |  | buyer_update_deliveries row per channel |
| admin_update | Update from AskAlert | There is a manual update on your request. | in-app, admin bell | NONE | (admin) | n/a | written by an admin action | notifications row only |

Copy note: for inspection_scheduled, check_in_code, quote_ready_approve, job_started and claim_update, `buyer_milestone_copy` has no text of its own and returns the generic line "There is an update on your ask." under a title made from the milestone name. The buyer sees better text only where the writer passes `title` and `body` in the event data (inspection_scheduled does when a visit time is given). Worth checking against the owner's screen.

### 3b. Directly written notices, and vendor_offer

| Event | Recipient | Title as shown | Body as shown | Channels | Push path | Preference group | Record | Note |
|---|---|---|---|---|---|---|---|---|
| vendor_offer (buyer_fanout_vendor_offer) | buyer | Quote from <vendor business name> / Updated quote from ... / Inspection offer from ... | "<label> from <vendor> for <request title>. Total ₦<amount>." (inspection offers: "You pay the inspection fee (₦<amount>)..."; itemised count appended) | in-app, push, WhatsApp, email (email skipped for the first offer) | drain | quotes | buyer_update_deliveries row per channel | The push CONTAINS the vendor name, the request title and the amount |
| vendor_status (vendor_status_notify) | vendor | We are checking your details / We need a bit more from you / You are approved / Your account is back / We could not approve your profile / Your account is paused | Most checks take 1 to 2 working days. We will alert you when we decide. / Open the app to read our note (or: We listed N thing(s) to fix...) / Leads are open. You can reply to them now. / Leads are open again. You can reply to them now. / Open the app to see why. You can fix it and apply again. / Open the app to see why and how to reach support. | in-app, email (vendor_status_emails) | NONE | n/a | vendor_status_emails row | May duplicate the vendor.approved / vendor.rejected / vendor.needs_info notices that admin_review_vendor writes through notify(): to confirm |
| phone_released | buyer (other account) | Your unverified WhatsApp number was cleared | That number was verified on another AskAlert account. Add your own WhatsApp number in Account settings. | in-app | NONE | n/a | nothing |  |
| request_cancelled (admin cancels, to buyer) | buyer | Your request was cancelled | We cancelled this request. Open the app to see it or start a new one. | in-app | NONE | quotes | nothing |  |
| request_cancelled (buyer cancels, to each quoting vendor) | vendor | A request was cancelled | A buyer cancelled a request you were quoting on. | in-app, email (vendor event trigger) | NONE | quotes | vendor_status_emails row |  |
| request_closed (admin_close_request_unmet) | buyer | We could not find a match yet | We closed this request. We saved it so we can add vendors for it. Open the app to ask again. | in-app | NONE | n/a | nothing |  |
| inspection_assigned (admin_reassign_inspection) | vendor | A site visit is waiting for you | We moved a site visit to you. Open Leads to accept it. | in-app, email | NONE | n/a | vendor_status_emails row |  |
| vendor_lead (request_deliver_match_lead) | vendor | New lead | <first 120 characters of the buyer's request summary> | in-app, WhatsApp template (channel_outbox), email | NONE | quotes | lead_delivery_attempts row | The summary is free text the buyer wrote |
| vendor_lead push fallback (request_lead_channel_fallbacks) | vendor | New lead | <first 120 characters of the summary> | in-app, email | NONE (but it records a push attempt as sent) | quotes | lead_delivery_attempts channel push, status sent, reason fallback_after_whatsapp | The row says sent; send-push is never called |
| chat_message (conversation_notify_relay) | buyer or vendor | <built title> | "<peer label>: <start of the message text>" up to 180 characters | in-app, email (buyer_message kind for vendors) | NONE | messages | nothing | Body carries the other person's label and message text |
| quote_accepted (booking notice to vendor) | vendor | Your quote was accepted | A buyer accepted your quote. Open bookings to confirm next steps. | in-app, email | NONE | quotes | vendor_status_emails row |  |
| quote_closed (buyer_accept_quote) | vendor | Another quote was chosen | The buyer accepted another vendor for this request. Thanks for quoting. | in-app, email | NONE | quotes | vendor_status_emails row |  |
| assist_suggestion (agent_hub_assist_turn) | buyer | Draft reply ready | <first 160 characters of the drafted reply> | in-app, WhatsApp interactive | NONE | n/a | nothing |  |
| payment_issue (admin_resolve_claim) | buyer | Claim update | There is an update on your claim. | in-app | NONE (the drain milestone claim_update is a separate path) | locked | nothing |  |
| admin_message (admin_message_request_buyer) | buyer | A message about your request | <the admin's message text> | in-app | NONE | n/a | request_admin_record row | Body is the admin's free text |
| reminder "No quotes yet" (request_run_nudge) | buyer | No quotes yet | No quotes yet. You can edit your request or widen the area. | in-app | NONE | reminders | nothing | Written directly, not through the drain, so no delivery row |
| push_test (notification_test_push_begin) | buyer or vendor | Test notification | Push notifications are working on this device. | in-app, push | send-test-push to send-push (works) | locked | the notice; send-test-push reports accepted and failed counts |  |

### 3c. notify() templates (122)

Every row below: push path **NONE in practice** (notify() cannot reach send-push in production). If it could: no quiet hours, preference group `locked` (always sent), no throttle beyond the notice's `dedupe_key`. Record: the `notifications` row only; nothing shows a push was attempted. Vendor-mode rows also queue an email through the notifications trigger. `{{x}}` are the template's own placeholders. "Called?" says whether I found a call site naming the key; "built key" means a function builds the key from a prefix.

| Event | Recipient | Title as shown | Body as shown | Declared channels | Called? |
|---|---|---|---|---|---|
| admin.grant_credits | caller picks (buyer or vendor) | {{amount_credits}} credits added | {{amount_credits}} credits were added to your {{mode}} wallet. New balance: {{balance_after}} credits. | in_app, push | yes |
| admin.grant_plan | caller picks (buyer or vendor) | Plan activated: {{plan_name}} | Your {{plan_name}} plan is now active until {{ends_at}}. | in_app, push (wa: askalert_plan_active) | yes |
| admin.ops_alert | caller picks (buyer or vendor) | Alert: {{alert_type}} | {{alert_message}} | admin_bell | no call site found |
| admin.rate_settings_changed | caller picks (buyer or vendor) | Rate settings updated | {{changed_by}} updated rate settings effective {{effective_from}}. | admin_bell | no call site found |
| admin.reset_usage | caller picks (buyer or vendor) | Your usage was refreshed | An admin refreshed your {{mode}} usage. {{meters_label}} | in_app | yes |
| admin.revoke_credits | caller picks (buyer or vendor) | Credits adjusted | {{amount_credits}} credits were removed from your {{mode}} wallet. New balance: {{balance_after}} credits. | in_app | yes |
| admin.revoke_plan | caller picks (buyer or vendor) | Plan changed | Your {{mode}} plan has been changed to the free tier. | in_app, push | yes |
| admin.setting_changed | caller picks (buyer or vendor) | Setting changed: {{setting_label}} | {{changed_by}} changed {{setting_label}} to {{new_value}}. | in_app | no call site found |
| admin.suspend_user | buyer | Your account has been suspended | Your account has been suspended. If you believe this is a mistake, please contact support. | in_app, push | yes |
| admin.unsuspend_user | buyer | Your account has been restored | Your account access has been restored. Welcome back. | in_app, push | yes |
| avatar.approved | buyer | Photo approved | Your profile photo is now live. | in_app, push | yes |
| avatar.rejected | buyer | Photo not approved | Please upload a clear headshot with no text, logos or contact details. | in_app, push | yes |
| booking.paid | vendor | New booking paid | A buyer has paid for a job. You can start when ready. | in_app, push (wa: askalert_booking_paid) | yes |
| booking_appeal_decided | buyer | Your appeal was reviewed | We reviewed your appeal on this booking. Open the booking to see the outcome. | in_app, push | yes |
| booking_cancelled | buyer | Booking cancelled | This booking has been cancelled. | in_app | yes |
| booking_change_approved | vendor | Extra work approved | The buyer approved {{amount}} of extra work. You can start once it is paid. | in_app, push | yes |
| booking_change_declined | vendor | Extra work declined | The extra work request of {{amount}} was declined. | in_app | yes |
| booking_change_in_review | vendor | Extra work is being reviewed | Your extra work request of {{amount}} is above the usual limit, so our team will review it first. | in_app | yes |
| booking_change_paid | vendor | Extra work paid | The buyer paid {{amount}} for the extra work. You can start now. | in_app, push | yes |
| booking_change_requested | buyer | Extra work needs your approval | The vendor asks for {{amount}} more for extra work. Review it and approve or decline. | in_app, push | yes |
| booking_dispute_resolved | buyer | Issue decided | We reviewed the issue reported on this booking and made a decision. Open the booking to see it. | in_app, push | yes |
| booking_disputed | buyer | Dispute opened | A dispute has been opened on this booking. | in_app, push | yes |
| booking_initialized | buyer | Booking started | Your booking has been started. | in_app | no call site found |
| booking_job_auto_confirmed | buyer | Job confirmed | We marked your job as done because we did not hear back. Report an issue if something is wrong. | in_app, push | yes |
| booking_job_confirmed_done | vendor | Job confirmed | The buyer confirmed the job is done. | in_app, push | yes |
| booking_job_counter_accepted | buyer | Counter offer accepted | The vendor accepted {{amount}}. You can pay now. | in_app, push | yes |
| booking_job_counter_declined | buyer | Counter offer not accepted | The vendor kept their price. You can accept it or decline the job. | in_app, push | yes |
| booking_job_counter_proposed | vendor | The buyer made a counter offer | The buyer would pay {{amount}} for the job. Accept or keep your price. | in_app, push | yes |
| booking_job_price_ready | buyer | Job price received | The vendor has sent a job price of {{amount}}. | in_app, push | yes |
| booking_job_price_sent | vendor | Job price sent | You sent a job price. | in_app | no call site found |
| booking_skip_agreed | buyer | Agreed to skip the inspection | Both sides agreed to skip the inspection. The vendor will send a fixed price. | in_app, push | yes |
| booking_skip_completed | buyer | Inspection skipped | You agreed a fixed price of {{amount}}. Payment is the next step. | in_app, push | yes |
| booking_skip_declined | buyer | Inspection stays | The inspection will go ahead as planned. | in_app | yes |
| booking_skip_price_ready | buyer | A fixed price is ready | The vendor can do the job without a visit for {{amount}}. Accept it or keep the inspection. | in_app, push | yes |
| booking_skip_requested | buyer | Skip the inspection? | The other side asked to skip the inspection. Open the booking to answer. | in_app, push | yes |
| booking_vendor_marked_done | buyer | Is the job done? | Confirm the job is done or report an issue. | in_app, push | yes |
| buyer.staged_fee_refunded | buyer | Staged payment fee refunded | Your staged payment fee of ₦{{fee_formatted}} has been refunded. Credit note {{credit_note_number}}. | in_app, push | no call site found |
| buyer_ready | vendor | The buyer is ready | The buyer says they are ready for the visit. | in_app, push | yes |
| chat_report_update | buyer | {{title}} | {{body}} | in_app, push | yes |
| inspection_fee_reminder | buyer | Pay the inspection fee | The inspection fee is due. Pay to confirm the visit. | in_app, push | yes |
| job_price_case_buyer | buyer | We are checking this booking | We received your report. Our team will contact you. | in_app, push | yes |
| job_price_case_vendor | vendor | The buyer reported a problem | Our team is checking this booking and your payout is paused. Open the booking. | in_app, push | yes |
| job_price_more_time_buyer | buyer | The vendor has more time | Our team checked and gave the vendor more time to send the price. | in_app, push | yes |
| job_price_more_time_vendor | vendor | You have more time for the job price | Our team gave you more time. Send the job price from the booking. | in_app, push | yes |
| job_price_overdue_buyer | buyer | No job price yet | The vendor did not send a price in time. Our team is reviewing it and will tell you about your inspection fee. | in_app, push | yes |
| job_price_overdue_vendor | vendor | Your job price is overdue | The time to send the price has passed. Our team is reviewing this booking and your payout is paused. | in_app, push | yes |
| job_price_reminder_vendor | vendor | Send the job price | The buyer is waiting for your job price. Open the booking and send it. | in_app, push | yes |
| lead_reopened | vendor | A buyer asked you to quote again | The buyer would like a new quote from you on this request. Open the lead to send one. | in_app, push | yes |
| payment.confirmed | buyer | Payment confirmed | Your payment of {{amount}} was received. | in_app, push | yes |
| payment.failed | buyer | Payment not completed | Your payment of {{amount}} did not go through. Tap to try again. | in_app, push | yes |
| payment.receipt | buyer | Payment confirmed | Your payment of {{amount}} was received. Reference: {{reference}}. | in_app, push (wa: askalert_payment_received) | yes |
| payment.received_with_invoice | buyer | Payment received — ₦{{gross_formatted}} | Your payment of ₦{{gross_formatted}} was received. Invoice {{invoice_number}} is ready. | in_app, push | no call site found |
| payment.refund | buyer | Refund issued | A refund of {{amount}} is on its way. Reference: {{reference}}. | in_app, push, whatsapp (wa: askalert_refund) | yes |
| payout.failed | vendor | Payout needs attention | We could not send your payout of {{amount}}. Check your bank details and we will try again. | in_app, push | yes |
| payout.held | vendor | Your payout is paused | A problem was reported on this job, so the payout is paused while AskAlert looks into it. We will tell you the result. | in_app, push | yes |
| payout.held.buyer | buyer | Payment paused while we review | Your report is being reviewed. The vendor will not be paid for this job until AskAlert has decided. | in_app, push | yes |
| payout.paid | vendor | Payout sent | Your payout of {{amount}} has been sent. | in_app, push, whatsapp (wa: askalert_payout_sent) | yes |
| payout.processing | vendor | Your payout is on its way | Your payout of {{amount}} is being sent to your bank account. | in_app, push | yes |
| payout.scheduled | vendor | Your payout is scheduled | The job is complete. Your payout of {{amount}} is scheduled. | in_app, push | yes |
| purchase.confirmed | caller picks (buyer or vendor) | Purchase confirmed | {{description}} is ready on your account. | in_app, push | yes |
| quote_reopened | vendor | Your quote is open again | The earlier booking was closed and the buyer is choosing again. Your quote is open for them to accept. | in_app, push | yes |
| review_received | vendor | New rating from a buyer | A buyer rated you {{rating}} out of 5. Open the booking to read it. | in_app, push | yes |
| support_case_reply | buyer | New reply | There is a new reply on your dispute or support message. | in_app, push | yes |
| vendor.approved | vendor | Your vendor profile is approved! | Congratulations — your AskAlert vendor profile has been approved. You can now receive bookings. | in_app, push (wa: askalert_vendor_status) | yes |
| vendor.needs_info | vendor | Action needed on your vendor profile | We need a bit more information before approving your profile. Tap to see what's needed. | in_app, push (wa: askalert_vendor_status) | yes |
| vendor.payout_sent | vendor | Payout sent — ₦{{net_formatted}} | Your payout of ₦{{net_formatted}} is on its way. Payout fee: ₦{{fee_formatted}}. | in_app, push | no call site found |
| vendor.rejected | vendor | Vendor profile not approved | Unfortunately your vendor profile was not approved at this time. Tap to see the reason. | in_app, push (wa: askalert_vendor_status) | yes |
| vendor_arrived | buyer | The vendor has arrived | The vendor checked in for the visit. | in_app, push | yes |
| vendor_bank_approved | vendor | Payout account approved | We approved this account. Open the page and enter the account number again to finish. | in_app, push | yes |
| vendor_bank_changed | vendor | Payout account changed | Your payout account was changed. To keep your account safe, payouts are paused for {{hours}} hours. If this was not you, contact support now. | in_app, push | yes |
| vendor_bank_confirmed | vendor | Payout account saved | Your payout account is saved. | in_app | yes |
| vendor_bank_not_me | vendor | We paused your payouts | You told us the payout account change was not you. Payouts are paused for 7 days and our team will contact you. | in_app, push | yes |
| vendor_bank_rejected | vendor | Payout account not approved | We could not approve this account. Use an account in your own name or your business name. | in_app, push | yes |
| vendor_bank_review | vendor | We are checking your account | The name on this account is not the same as your verified name. We will check it and tell you the result. | in_app | yes |
| viewing_confirm_buyer | buyer | How did the viewing go? | Open the booking and tell us if you viewed the property. | in_app, push | yes |
| viewing_disputed_buyer | buyer | We are checking the viewing | Our team will check the record and contact you. | in_app, push | yes |
| viewing_disputed_vendor | vendor | The buyer says the viewing did not happen | Our team is checking the check-in record and will contact you. Your payout is paused. | in_app, push | yes |
| viewing_done_vendor | vendor | The buyer confirmed the viewing | Your share is paid after our team reviews it. | in_app, push | yes |
| viewing_review_buyer | buyer | Rate the agent | Your viewing is complete. Tell other buyers how the agent did. | in_app, push | yes |
| visit_buyer_no_show | vendor | The visit was missed | The buyer was not there for the visit. Open the booking for details. | in_app, push | no call site found |
| visit_case_waiting | caller picks (buyer or vendor) | A visit case is still waiting | A visit case has no decision yet. Contact both sides and decide. | in_app | no call site found |
| visit_change_declined | buyer | Reschedule declined | The current visit time stays. Open the booking for details. | in_app, push | yes |
| visit_change_requested | buyer | Reschedule requested | A new visit time was suggested. Open the booking to accept it or keep the current time. | in_app, push | yes |
| visit_conflict | buyer | The visit is being checked | The check-in records for the visit do not agree. The booking is under review. | in_app, push | no call site found |
| visit_no_evidence | buyer | The visit is being checked | Nobody checked in for the visit. Our team is checking the booking and your refund. | in_app, push | no call site found |
| visit_photo_missing_buyer | buyer | No visit photo yet | You can move the visit, cancel with a refund, or go ahead without the photo. | in_app, push | yes |
| visit_photo_missing_vendor | vendor | Your visit photo is missing | You cannot check in without it. Send it now. | in_app, push | yes |
| visit_photo_refused_vendor | vendor | The buyer said it is not the person | The booking is cancelled and our team is checking it. | in_app, push | yes |
| visit_photo_requested | vendor | Send your visit photo | The buyer needs to see who is coming. Take the photo in the booking. | in_app, push | yes |
| visit_photo_retake_vendor | vendor | Take your visit photo again | The photo could not be accepted. | in_app, push | yes |
| visit_photo_sent | buyer | See who is coming | Open the booking to check the person before they arrive. | in_app, push | yes |
| visit_rem_buyer_m120 | buyer | Your inspection is in 2 hours | Your inspection is on {{when}}. Check in with the vendor on chat to be sure the vendor is on schedule. Keep your arrival code ready. | in_app, push | built key |
| visit_rem_buyer_m1440 | buyer | Your inspection is in 24 hours or less | Your inspection is on {{when}}. Message the vendor on chat if anything changes. | in_app, push | built key |
| visit_rem_buyer_m60 | buyer | Your inspection is in 1 hour | Your inspection is in 1 hour's time. Check in with the vendor on chat to be sure the vendor is on schedule. | in_app, push | built key |
| visit_rem_buyer_p0 | buyer | Your inspection is now | Tap I am ready in the booking, and give the vendor your arrival code when they arrive. | in_app, push | built key |
| visit_rem_buyer_p120 | buyer | Still no check-in from the vendor | Please check on chat. If the visit stays unconfirmed, AskAlert will review it and contact you. | in_app, push | built key |
| visit_rem_buyer_p30 | buyer | The vendor has not checked in | Ask the vendor on chat where they are. Nothing is cancelled automatically. | in_app, push | built key |
| visit_rem_buyer_p720 | buyer | Your inspection needs an answer | The visit is still not confirmed. Soon AskAlert will review it and contact you and the vendor. | in_app, push | built key |
| visit_rem_buyer_ready | buyer | The vendor is there | Your vendor has checked in. Tap I am ready in the booking, and give them your arrival code. | in_app, push | built key |
| visit_rem_vendor_code | vendor | Add the buyer's code | You checked in without the buyer's code. Ask the buyer for the 4-digit code and add it in the booking so both sides are confirmed. | in_app, push | built key |
| visit_rem_vendor_m120 | vendor | Inspection in 2 hours | Your inspection is on {{when}}. The check-in code box is open now. Ask the buyer for their 4-digit code when you arrive. | in_app, push | built key |
| visit_rem_vendor_m1440 | vendor | Inspection in 24 hours or less | Your inspection is on {{when}}. Be ready and keep your phone on. | in_app, push | built key |
| visit_rem_vendor_m60 | vendor | Inspection in 1 hour | Your inspection is on {{when}}. Message the buyer on chat to say you are on your way. | in_app, push | built key |
| visit_rem_vendor_p0 | vendor | It is inspection time | Open the booking, check in and enter the buyer's code. | in_app, push | built key |
| visit_rem_vendor_p120 | vendor | The inspection is still not confirmed | Nothing is cancelled automatically, but AskAlert will review the visit if it stays unconfirmed. Check in or message the buyer. | in_app, push | built key |
| visit_rem_vendor_p30 | vendor | You are late for the inspection | The buyer is waiting. Check in now, or message the buyer on chat so they know when you will arrive. | in_app, push | built key |
| visit_rem_vendor_p720 | vendor | The inspection needs an answer | The visit is still not confirmed. Soon AskAlert will review it and contact you and the buyer. | in_app, push | built key |
| visit_reminder_fallback | buyer | Your visit is coming up | You have an inspection visit soon. Open the booking to see the time and the arrival code. | in_app, push | yes |
| visit_rescheduled | buyer | Visit time changed | The visit time was changed. Open the booking to see the new time. | in_app, push | yes |
| visit_resolved_open_buyer | buyer | The visit was reviewed | We checked with both sides. The visit stays open as booked. | in_app, push | built key |
| visit_resolved_open_vendor | vendor | The visit was reviewed | We checked with both sides. The visit stays open as booked. | in_app, push | built key |
| visit_resolved_paid_buyer | buyer | The visit was reviewed | We checked with both sides about the visit. AskAlert decided the visit counts as booked and the vendor will be paid. | in_app, push | built key |
| visit_resolved_paid_vendor | vendor | The visit was reviewed | We checked with both sides about the visit and you will be paid for it. | in_app, push | built key |
| visit_resolved_part_buyer | buyer | Part of your inspection fee was refunded | We checked with both sides about the visit. AskAlert refunded {{amount}} to you. | in_app, push | built key |
| visit_resolved_part_vendor | vendor | The visit was reviewed | We checked with both sides about the visit. Part of the fee went back to the buyer and you will be paid the rest. | in_app, push | built key |
| visit_resolved_refund_buyer | buyer | Your inspection fee was refunded | We checked with both sides about the visit. AskAlert refunded {{amount}} to you. | in_app, push | built key |
| visit_resolved_refund_vendor | vendor | The visit was reviewed | We checked with both sides about the visit. AskAlert refunded the buyer. Contact support if you have questions. | in_app, push | built key |
| visit_time_set | buyer | Visit time set | A visit time has been set. Open the booking to see it. | in_app, push | yes |
| visit_under_review | buyer | We are reviewing this visit | Nobody confirmed this visit in time. Nothing was cancelled or refunded. Our team will contact you to check what happened. | in_app, push | yes |
| visit_vendor_no_show | buyer | The visit did not happen | The vendor did not check in on time. Our team checks your refund. Open the booking for the next step. | in_app, push | no call site found |
| wa_allowance_hard | vendor | WhatsApp alerts are used up for this month | You have used all of this month's WhatsApp alerts. You will still get alerts in the app. Reminders for paid visits still come to WhatsApp. | in_app, push | yes |
| wa_allowance_soft | vendor | You have used most of your WhatsApp alerts | You have used 80% of this month's WhatsApp alerts. Alerts keep coming in the app. Upgrade to Pro for unlimited WhatsApp alerts. | in_app, push | yes |

### 3d. Other senders

- **WhatsApp:** the outbox worker sends templates for vendor leads and reminders and the buyer drain's WhatsApp rows. It does not read notify() templates.
- **Email:** the buyer drain, vendor event emails (a trigger on `notifications` for vendor-mode rows), `send-vendor-status-email`, sign-in emails (`send-auth-email`) and desk alerts for admins.
- **In-app list:** `notification_list` and `notification_unread` read `notifications` by mode. Every row above appears there, which is why the owner sees notices that never pushed.

## 4. Gaps

**(a) In-app but no push.** Every notice outside the drain and the test button. Drain milestones with only in-app: nothing_yet, shortlist_reminder, parked, reopened; request_received has WhatsApp but no push. Directly written buyer notices with no push: request_cancelled, request_closed, phone_released, admin_message, "No quotes yet", assist_suggestion, and the claim notice written by admin_resolve_claim.

**(b) notify() with no gates, or duplicating the drain.** If switched on, all 108 push-declaring templates would skip quiet hours and the preference groups. Those at the same moment as a drain milestone and so likely to duplicate: booking_job_price_ready (vs quote_ready_approve); booking_skip_price_ready (vs quote_ready_approve); booking_job_auto_confirmed (vs job_completed); booking_vendor_marked_done (vs job_completed); payment.confirmed (vs booking_confirmed); payment.receipt (vs booking_confirmed); inspection_fee_reminder (vs payment_due); visit_time_set (vs inspection_scheduled). 24 templates have an amount, fee or balance placeholder, which would go straight into the push text.

**(c) Vendor events with no push, and quiet hours.** Vendors get no push for any event: new leads, accepted and closed quotes, bookings, visits, payouts, profile status, bank changes, ratings, plan allowance. Because none is sent, vendor pushes are never held by quiet hours today. The quiet-hours gate (`heldByQuietHours`) lives only in the buyer drain and reads the buyer's hours. Vendor-mode switches exist in `notification_channel_prefs` and send-push would honour the push switch for a vendor, but quiet hours would have to be added for vendors.

**(d) A push row written but never attempted.**
- `request_lead_channel_fallbacks` writes a `lead_delivery_attempts` row with channel `push`, status `sent`, reason `fallback_after_whatsapp` when a vendor has a subscription, and an in-app notice. Nothing calls send-push. The row says sent; nothing was attempted.
- `notify()` writes the notice and then swallows any failure of its push call (`exception when others then null`): no attempt record and no error is kept.
- Drain push rows whose notice is missing end as `skipped / no_notification`; muted requests end as `muted`; held rows stay `queued` (they are not lost).
- send-push answers a preference-off skip with 200 and zero counts, and the drain's classifier reads zero subscriptions, or zero failures, as `no_subscription`. So a preference-off push, a push where every subscription was just removed on 404 or 410, and a user with no subscription all end as `skipped / no_subscription`: three causes under one reason code. (The drain checks the preference first and writes `pref_off`, so the first case only shows when the switch changes in between.)

Text the owner asked to keep out of push:
- vendor_offer's push carries the vendor's business name, the request title and the total in naira. The enable prompt tells the buyer "We never put names, prices or phone numbers in the notification text." The two disagree.
- chat_message notices put the other person's label and the start of their message in the body. It is in-app only today; it would reach a push if one were added.
- vendor_lead notices carry the buyer's own summary text. The lead record also holds the budget range (`budgetMinMinor`, `budgetMaxMinor`); the notice text does not. Any vendor push must use fixed text, never the summary or anything from the lead payload.

## 5. Subscription check: why many rows on 20 Dec were `no_subscription`

A subscription row is created only when the person taps a button: Turn on in account settings, the prompt after a first request, or the notification settings page. Nothing re-creates it on sign-in or on app start (`save_push_subscription` is called from `subscribeToPush` only). Signing out calls `detachPushSubscription`, which deletes this browser's row for the account that is leaving; signing back in leaves browser permission "granted" and the table empty, so every push is skipped as `no_subscription` until the person taps Turn on again. send-push deletes a row when the push service answers 404 or 410 (the drain then records that as `no_subscription` too); other errors only raise `failed_count`, and no row is removed for a high count. Signing in as a second account on the same browser and turning push on moves the row to that account (`save_push_subscription` deletes the other user's row for the endpoint), so the first account silently loses the device; and a session that expires, or a sign-out in another tab, skips `detachPushSubscription` and leaves the row on the old account. The service worker has no `pushsubscriptionchange` handler, so a browser that rotates its subscription is not re-saved.

Paths that can silently lose a device: sign-out then sign-in without pressing Turn on; a second account on the same browser; 404 or 410 from the push service; browser-side subscription rotation; clearing site data; and a build without the VAPID public key (`subscribeToPush` then reports unsupported, with a message only where the person tapped it).

## 6. Recommendation per event

Rules: push text is fixed and short and never carries money, a buyer ceiling or budget, a name, a phone number or message text. Vendor-facing text never carries the buyer's ceiling or budget. Quiet hours: exempt only what the person needs at once (the existing list: payment due, booking confirmed, check-in code, visit reminders) plus vendor-arrived; everything else is held. Preference group: the existing groups (`quotes`, `booking`, `messages`, `reminders`), and `locked` for money notices, account and safety. Every push goes through the same pref and quiet-hours gate as the drain and every attempt writes a delivery row (design in tools/diagnostics/notify-push-report.md).

| Event | Push | Group | Quiet hours | Why / push text |
|---|---|---|---|---|
| request_received (drain) | no | quotes | n/a | The buyer has just made the request; no push needed. |
| vendors_contacted (drain) | yes (already) | quotes | held | Keep. Fixed text. |
| first_quote (drain) | no (vendor_offer covers it) | quotes | n/a | Superseded within 10 s by vendor_offer. |
| quotes_ready (drain) | yes (already) | quotes | held | Keep. |
| nothing_yet (drain) | yes | reminders | held | The buyer is waiting otherwise. Fixed text "Still waiting on vendors". |
| negotiation_update (drain) | yes (already) | quotes | held | Keep. |
| shortlist_ready (drain) | yes (already) | quotes | held | Keep. |
| deal_agreed (drain) | yes (already) | quotes | held | Keep. |
| booking_confirmed (drain) | yes (already) | booking | exempt | Keep. |
| inspection_scheduled (drain) | yes (already) | booking | held | Keep; the text names the time only. |
| check_in_code (drain) | yes (already) | booking | exempt | Keep; the code itself must not be in the push, only "Your check-in code is ready". |
| quote_ready_approve (drain) | yes (already) | booking | held | Keep. |
| job_started (drain) | yes (already) | booking | held | Keep. |
| job_completed (drain) | yes (already) | booking | held | Keep. |
| payment_due (drain) | yes (already) | locked | exempt | Keep. |
| review_request (drain) | yes (already) | booking | held | Keep. |
| claim_update (drain) | yes (already) | locked | held | Keep. |
| shortlist_reminder (drain) | yes | reminders | held | A nudge; the 24 h throttle already exists. |
| parked (drain) | no | quotes | n/a | Low value. |
| reopened (drain) | no | quotes | n/a | The buyer did it themselves. |
| admin_update (drain) | no | n/a | n/a | Admin action. |
| vendor_offer (buyer_fanout_vendor_offer) | yes (already) | quotes | held | Change the push text to a fixed line such as "A vendor sent you a quote"; keep the vendor name and total in the app only. |
| vendor_status (vendor_status_notify) | yes | locked | held | New vendor push. Fixed text. Account notice; drop the duplicate notify() copy. |
| phone_released | no | locked | n/a | In-app is enough. |
| request_cancelled (admin cancels, to buyer) | yes | quotes | held | Fixed text "Your request was cancelled". |
| request_cancelled (buyer cancels, to each quoting vendor) | yes | quotes | held | New vendor push. Fixed text. |
| request_closed (admin_close_request_unmet) | yes | quotes | held | Fixed text "We could not find a match yet". |
| inspection_assigned (admin_reassign_inspection) | yes | booking | held | New vendor push; a visit is time sensitive. Fixed text "A site visit is waiting for you". |
| vendor_lead (request_deliver_match_lead) | yes | quotes | held | New vendor push. Fixed text "New lead near you". Never the summary, the budget or area detail. |
| vendor_lead push fallback (request_lead_channel_fallbacks) | yes (make it real) | quotes | held | Replace the "sent" record with a real send-push call and its real result. |
| chat_message (conversation_notify_relay) | yes | messages | held | Fixed text "New message"; never the sender label or the message. |
| quote_accepted (booking notice to vendor) | yes | booking | held | The vendor wants this at once. Fixed text "Your quote was accepted"; no amount. |
| quote_closed (buyer_accept_quote) | no | quotes | n/a | Low value for the vendor; the email exists. |
| assist_suggestion (agent_hub_assist_turn) | no | n/a | n/a | Contains drafted reply text; keep in-app and WhatsApp. |
| payment_issue (admin_resolve_claim) | no (drain covers it) | locked | n/a | The claim_update milestone pushes the same news; avoid two. |
| admin_message (admin_message_request_buyer) | yes | messages | held | Fixed text "A message about your request"; never the admin's text. |
| reminder "No quotes yet" (request_run_nudge) | yes | reminders | held | Route it through the drain's nothing_yet path instead of a direct write, so the gates and the record apply. |
| push_test (notification_test_push_begin) | yes (already) | locked | exempt | Test only. |
| admin.grant_credits | yes | locked | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| admin.grant_plan | yes | locked | held at night | Useful but can wait for morning. |
| admin.ops_alert | no | n/a | n/a | Admin bell only; not a buyer or vendor notice. |
| admin.rate_settings_changed | no | n/a | n/a | Admin bell only; not a buyer or vendor notice. |
| admin.reset_usage | no | n/a | n/a | In-app only by design: the person is already in the app when it changes, or it is low value. |
| admin.revoke_credits | no | n/a | n/a | In-app only by design: the person is already in the app when it changes, or it is low value. |
| admin.revoke_plan | yes | locked | held at night | Useful but can wait for morning. |
| admin.setting_changed | no | n/a | n/a | In-app only by design: the person is already in the app when it changes, or it is low value. |
| admin.suspend_user | yes | locked | held at night | Useful but can wait for morning. |
| admin.unsuspend_user | yes | locked | held at night | Useful but can wait for morning. |
| avatar.approved | yes | locked | held at night | Useful but can wait for morning. |
| avatar.rejected | yes | locked | held at night | Useful but can wait for morning. |
| booking.paid | yes | booking | held at night | Useful but can wait for morning. |
| booking_appeal_decided | yes | locked | held at night | Useful but can wait for morning. |
| booking_cancelled | no | n/a | n/a | In-app only by design: the person is already in the app when it changes, or it is low value. |
| booking_change_approved | yes | booking | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| booking_change_declined | no | n/a | n/a | In-app only by design: the person is already in the app when it changes, or it is low value. |
| booking_change_in_review | no | n/a | n/a | In-app only by design: the person is already in the app when it changes, or it is low value. |
| booking_change_paid | yes | booking | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| booking_change_requested | yes | booking | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| booking_dispute_resolved | yes | locked | held at night | Useful but can wait for morning. |
| booking_disputed | yes | locked | held at night | Useful but can wait for morning. |
| booking_initialized | no | n/a | n/a | In-app only by design: the person is already in the app when it changes, or it is low value. |
| booking_job_auto_confirmed | no (drain covers it) | booking | n/a | The drain already pushes job_completed at this moment; a second push would duplicate it. |
| booking_job_confirmed_done | yes | booking | held at night | Useful but can wait for morning. |
| booking_job_counter_accepted | yes | booking | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| booking_job_counter_declined | yes | booking | held at night | Useful but can wait for morning. |
| booking_job_counter_proposed | yes | booking | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| booking_job_price_ready | no (drain covers it) | booking | n/a | The drain already pushes quote_ready_approve at this moment; a second push would duplicate it. |
| booking_job_price_sent | no | n/a | n/a | In-app only by design: the person is already in the app when it changes, or it is low value. |
| booking_skip_agreed | yes | booking | held at night | Useful but can wait for morning. |
| booking_skip_completed | yes | booking | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| booking_skip_declined | no | n/a | n/a | In-app only by design: the person is already in the app when it changes, or it is low value. |
| booking_skip_price_ready | no (drain covers it) | booking | n/a | The drain already pushes quote_ready_approve at this moment; a second push would duplicate it. |
| booking_skip_requested | yes | booking | held at night | Useful but can wait for morning. |
| booking_vendor_marked_done | no (drain covers it) | booking | n/a | The drain already pushes job_completed at this moment; a second push would duplicate it. |
| buyer.staged_fee_refunded | yes | locked | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| buyer_ready | yes | booking | held at night | Useful but can wait for morning. |
| chat_report_update | yes | locked | held at night | Useful but can wait for morning. |
| inspection_fee_reminder | no (drain covers it) | reminders | n/a | The drain already pushes payment_due at this moment; a second push would duplicate it. |
| job_price_case_buyer | yes | booking | held at night | Useful but can wait for morning. |
| job_price_case_vendor | yes | booking | held at night | Useful but can wait for morning. |
| job_price_more_time_buyer | yes | booking | held at night | Useful but can wait for morning. |
| job_price_more_time_vendor | yes | booking | held at night | Useful but can wait for morning. |
| job_price_overdue_buyer | yes | reminders | held at night | Useful but can wait for morning. |
| job_price_overdue_vendor | yes | reminders | held at night | Useful but can wait for morning. |
| job_price_reminder_vendor | yes | reminders | held at night | Useful but can wait for morning. |
| lead_reopened | yes | quotes | held at night | Useful but can wait for morning. |
| payment.confirmed | no (drain covers it) | locked | n/a | The drain already pushes booking_confirmed at this moment; a second push would duplicate it. |
| payment.failed | yes | locked | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| payment.receipt | no (drain covers it) | locked | n/a | The drain already pushes booking_confirmed at this moment; a second push would duplicate it. |
| payment.received_with_invoice | yes | locked | held at night | Useful but can wait for morning. |
| payment.refund | yes | locked | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| payout.failed | yes | booking | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| payout.held | yes | booking | held at night | Useful but can wait for morning. |
| payout.held.buyer | yes | booking | held at night | Useful but can wait for morning. |
| payout.paid | yes | booking | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| payout.processing | yes | booking | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| payout.scheduled | yes | booking | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| purchase.confirmed | yes | locked | held at night | Useful but can wait for morning. |
| quote_reopened | yes | quotes | held at night | Useful but can wait for morning. |
| review_received | yes | booking | held at night | Useful but can wait for morning. |
| support_case_reply | yes | messages | held at night | Useful but can wait for morning. |
| vendor.approved | yes | locked | held at night | Useful but can wait for morning. |
| vendor.needs_info | yes | locked | held at night | Useful but can wait for morning. |
| vendor.payout_sent | yes | locked | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| vendor.rejected | yes | locked | held at night | Useful but can wait for morning. |
| vendor_arrived | yes | booking | exempt | Time-critical for the visit. |
| vendor_bank_approved | yes | locked | held at night | Useful but can wait for morning. |
| vendor_bank_changed | yes | locked | held at night | Useful but can wait for morning. |
| vendor_bank_confirmed | no | n/a | n/a | In-app only by design: the person is already in the app when it changes, or it is low value. |
| vendor_bank_not_me | yes | locked | held at night | Useful but can wait for morning. |
| vendor_bank_rejected | yes | locked | held at night | Useful but can wait for morning. |
| vendor_bank_review | no | n/a | n/a | In-app only by design: the person is already in the app when it changes, or it is low value. |
| viewing_confirm_buyer | yes | booking | held at night | Useful but can wait for morning. |
| viewing_disputed_buyer | yes | booking | held at night | Useful but can wait for morning. |
| viewing_disputed_vendor | yes | booking | held at night | Useful but can wait for morning. |
| viewing_done_vendor | yes | booking | held at night | Useful but can wait for morning. |
| viewing_review_buyer | yes | booking | held at night | Useful but can wait for morning. |
| visit_buyer_no_show | yes | booking | held at night | Useful but can wait for morning. |
| visit_case_waiting | no | n/a | n/a | In-app only by design: the person is already in the app when it changes, or it is low value. |
| visit_change_declined | yes | booking | held at night | Useful but can wait for morning. |
| visit_change_requested | yes | booking | held at night | Useful but can wait for morning. |
| visit_conflict | yes | booking | held at night | Useful but can wait for morning. |
| visit_no_evidence | yes | booking | held at night | Useful but can wait for morning. |
| visit_photo_missing_buyer | yes | booking | held at night | Useful but can wait for morning. |
| visit_photo_missing_vendor | yes | booking | held at night | Useful but can wait for morning. |
| visit_photo_refused_vendor | yes | booking | held at night | Useful but can wait for morning. |
| visit_photo_requested | yes | booking | held at night | Useful but can wait for morning. |
| visit_photo_retake_vendor | yes | booking | held at night | Useful but can wait for morning. |
| visit_photo_sent | yes | booking | held at night | Useful but can wait for morning. |
| visit_rem_buyer_m120 | yes | reminders | exempt | Time-critical for the visit. |
| visit_rem_buyer_m1440 | yes | reminders | exempt | Time-critical for the visit. |
| visit_rem_buyer_m60 | yes | reminders | exempt | Time-critical for the visit. |
| visit_rem_buyer_p0 | yes | reminders | exempt | Time-critical for the visit. |
| visit_rem_buyer_p120 | yes | reminders | exempt | Time-critical for the visit. |
| visit_rem_buyer_p30 | yes | reminders | exempt | Time-critical for the visit. |
| visit_rem_buyer_p720 | yes | reminders | exempt | Time-critical for the visit. |
| visit_rem_buyer_ready | yes | reminders | exempt | Time-critical for the visit. |
| visit_rem_vendor_code | yes | reminders | exempt | Time-critical for the visit. |
| visit_rem_vendor_m120 | yes | reminders | exempt | Time-critical for the visit. |
| visit_rem_vendor_m1440 | yes | reminders | exempt | Time-critical for the visit. |
| visit_rem_vendor_m60 | yes | reminders | exempt | Time-critical for the visit. |
| visit_rem_vendor_p0 | yes | reminders | exempt | Time-critical for the visit. |
| visit_rem_vendor_p120 | yes | reminders | exempt | Time-critical for the visit. |
| visit_rem_vendor_p30 | yes | reminders | exempt | Time-critical for the visit. |
| visit_rem_vendor_p720 | yes | reminders | exempt | Time-critical for the visit. |
| visit_reminder_fallback | yes | reminders | exempt | Time-critical for the visit. |
| visit_rescheduled | yes | booking | held at night | Useful but can wait for morning. |
| visit_resolved_open_buyer | yes | locked | held at night | Useful but can wait for morning. |
| visit_resolved_open_vendor | yes | locked | held at night | Useful but can wait for morning. |
| visit_resolved_paid_buyer | yes | locked | held at night | Useful but can wait for morning. |
| visit_resolved_paid_vendor | yes | locked | held at night | Useful but can wait for morning. |
| visit_resolved_part_buyer | yes | locked | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| visit_resolved_part_vendor | yes | locked | held at night | Useful but can wait for morning. |
| visit_resolved_refund_buyer | yes | locked | held at night | Useful but can wait for morning. Push text must not carry the amount: use a fixed line such as "Open AskAlert for an update". |
| visit_resolved_refund_vendor | yes | locked | held at night | Useful but can wait for morning. |
| visit_time_set | no (drain covers it) | booking | n/a | The drain already pushes inspection_scheduled at this moment; a second push would duplicate it. |
| visit_under_review | yes | locked | held at night | Useful but can wait for morning. |
| visit_vendor_no_show | yes | booking | held at night | Useful but can wait for morning. |
| wa_allowance_hard | yes | locked | held at night | Useful but can wait for morning. |
| wa_allowance_soft | yes | locked | held at night | Useful but can wait for morning. |

### Suggested order of work (not started)

1. Fix subscription loss first: re-save the browser's subscription on sign-in and on app start while permission is granted, handle `pushsubscriptionchange`, and tell the person when their device is not registered. Without it every other push still lands as `no_subscription`.
2. One gate: send-push (or a shared function it calls) applies the preference group and quiet hours for every caller, with the exemptions above.
3. Add a vendor push path through that gate for the vendor events marked yes.
4. Turn notify() on per template group with the allowlist from tools/diagnostics/notify-push-report.md, with fixed push text for every template that has an amount.
5. Make the lead push fallback real, and keep distinct reason codes for preference off, no subscription and removed subscription.
