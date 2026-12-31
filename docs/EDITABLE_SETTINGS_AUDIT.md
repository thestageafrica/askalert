# Editable settings audit

Every number that decides what a person is charged, allowed or kept, where it lives, and whether a super admin can change it without a code change.

Counts by row: **21 already editable** (4 of them payment rates, not touched), **70 newly editable** (migrations 400 and 401), **12 left alone** with a reason.

## Added by migration 544: the limits of round 7

Every one is under Admin, Usage costs and limits, and also on the page it is about. Super admin only, with a reason, the history, Undo and **Reset to default**. The default is the number the code had before.

| What | Setting | Also on this Admin page | Default | Allowed range |
| --- | --- | --- | --- | --- |
| Emails a day from Admin mail | `mail_daily_cap` | Mail | 40  | 0 to 50,000 |
| Emails a day your email provider allows | `mail_provider_daily_limit` | Mail | 100  | 1 to 100,000 |
| Emails one staff member can start in an hour | `mail_staff_hour` | Mail | 30  | 1 to 500 |
| People one email can go to without a super admin | `mail_many_people` | Mail | 20  | 1 to 500 |
| Sent emails are kept for | `mail_keep_months` | Mail | 12 months | 3 to 24 |
| Time between two popups for one person | `announcement_popup_days` | Announcements | 3 days | 1 to 90 |
| People reached before a second admin must approve | `announcement_approval_over` | Announcements | 0  | 0 to 1,000,000 |
| People reached in each batch | `announcement_batch` | Announcements | 200  | 10 to 1,000 |
| Time between two WhatsApp announcements for one person | `announcement_whatsapp_days` | Announcements | 1 days | 1 to 30 |
| A banner or popup with no end date stops after | `announcement_banner_days` | Announcements | 7 days | 1 to 90 |
| Longest pause of a feature Support can set | `support_restrict_days` | Appeals | 30 days | 1 to 365 |
| Longest suspension Support can set | `support_suspend_days` | Appeals | 7 days | 1 to 90 |
| Characters in an appeal | `appeal_text_max` | Appeals | 1,000  | 200 to 4,000 |
| Photos with an appeal | `appeal_photos_max` | Appeals | 3  | 0 to 5 |
| A network address is kept for | `trust_raw_days` | Trust center, Settings | 30 days | 1 to 90 |
| Trust signals are kept for | `trust_keep_months` | Trust center, Settings | 12 months | 1 to 24 |
| A flag that staff closed stays closed for | `trust_quiet_days` | Trust center, Settings | 30 days | 1 to 365 |
| A rule blocks sign-in from an address for | `trust_block_minutes` | Trust center, Settings | 60 minutes | 5 to 1,440 |
| A rule asks for the code at sign-in for | `trust_step_up_days` | Trust center, Settings | 7 days | 1 to 30 |
| A rule pauses a feature for | `trust_restrict_days` | Trust center, Settings | 1 days | 1 to 30 |
| A rule suspends an account for | `trust_suspend_days` | Trust center, Settings | 7 days | 1 to 30 |
| Older copies kept of each post | `blog_revisions` | Posts | 10  | 1 to 50 |
| Time between two copies made while typing | `blog_revision_minutes` | Posts | 10 minutes | 1 to 120 |
| The editor saves by itself after a pause of | `blog_autosave_seconds` | Posts | 4 seconds | 2 to 60 |
| A preview link works for | `blog_preview_days` | Posts | 7 days | 1 to 30 |
| Drafts one writer can start in an hour | `blog_drafts_per_hour` | Posts | 30  | 1 to 200 |
| A booking moves from “Needs action” to “Older” after | `vendor_older_days` | Usage costs and limits | 90 days | 30 to 365 |
| Vendors shown under “Vendors you have used” | `home_vendors_max` | Usage costs and limits | 6  | 1 to 10 |
| Warn when a refund waits longer than | `refund_stale_hours` | Payments, Refunds to send | 24 hours | 1 to 720 |

- **Email provider limit.** The daily mail cap can never pass `mail_provider_daily_limit`, from either side. The mail job also uses the smaller of the two.
- **Trust rules** (how many, in how many minutes, severity, score, action) keep their own editor on the Trust center. Each now shows its default and can go back to it.
- **The microphone limit** was already a setting (`voice_note_seconds`, 60 seconds, 5 to 300). The web app had a second limit of 60 in its code; that is gone.
- **Meta rules that no setting can pass:** a WhatsApp announcement goes only within 24 hours of the person's own message, never after STOP, offers only to people who said yes, and never more than one a day for one person.
- **Left in the code on purpose:** lengths of text columns, page sizes and the number of rows on a home page, 500 people in one hand-picked audience, the batch size and retry times of the mail queue, picture sizes, how long evidence is looked at, and 12 files in one person's appeal folder. They protect the database or belong to a screen layout.

## Newly editable: Admin, Usage costs and limits

All were "no" before this work, including the ones that sat in app_settings with no screen. The seeded value is the live value, so nothing changes on the day the migrations run.

- Super admin only. Other staff read the values.
- The database checks the bounds, asks for a reason of at least 10 characters, and writes who, when, old, new and reason to the history and the audit log.
- **Undo** puts the previous value back as a new, recorded change.
- Server code reads the value when it charges or checks. Nothing is cached in the database. The job runner reads its values once per run, so a change reaches it within a minute. The app reads its display copy at most once a minute.
- Past charges, receipts and running plans are never worked out again.

### Chat

| What | Setting | Where it was | Value | Allowed range |
| --- | --- | --- | --- | --- |
| Extra chat message after the allowance | `extra_chat_message` | `entitlement_credit_cost()` (was app_settings `entitlement_credit_costs`) | ₦0.05 | ₦0 to ₦1,000 |
| Chat messages one person can send in an hour | `chat_messages_per_hour` | `conversation_relay_rate_ok()` | 60 | 5 to 1000 |
| Chat reports one person can send in an hour | `chat_reports_per_hour` | `conversation_report_abuse()` | 5 | 1 to 100 |
| “This was a mistake” reports in an hour | `mistake_reports_per_hour` | `report_chat_mistake()` | 10 | 1 to 100 |

### Requests and leads

| What | Setting | Where it was | Value | Allowed range |
| --- | --- | --- | --- | --- |
| Lowest price a vendor can quote | `min_vendor_price` | `booking_vendor_send_job_quote()` | ₦100 | ₦1 to ₦10,000 |
| Example budget in the pictures on the landing page | `landing_example_budget` | web landing phone pictures | ₦150,000 | ₦10,000 to ₦10,000,000 |
| A request waits this long for an account | `waiting_request_days` | `request_waiting_deadline()` | 7 days | 1 days to 60 days |
| First account reminder on WhatsApp after | `account_reminder_1_hours` | `whatsapp_run_account_reminders()` | 24 h | 1 h to 336 h |
| Second account reminder on WhatsApp after | `account_reminder_2_hours` | `whatsapp_run_account_reminders()` | 72 h | 2 h to 720 h |
| An account link on WhatsApp works for | `claim_link_days` | `create_whatsapp_claim_token()` | 7 days | 1 days to 30 days |
| A request looks for vendors for | `request_search_hours` | `request_create()`, `request_activate_waiting()`, `buyer_reopen_after_close()` | 48 h | 1 h to 336 h |
| Vendors asked first | `outreach_wave_1` | `request_outreach_settings()` (was app_settings `request.outreach`) | 3 | 1 to 50 |
| Vendors asked in the second round | `outreach_wave_2` | `request_outreach_settings()` (was app_settings `request.outreach`) | 3 | 0 to 50 |
| Wait before the second round | `outreach_wait_minutes` | `request_outreach_settings()` (was app_settings `request.outreach`) | 30 min | 1 min to 1440 min |
| Leads one vendor can get in a day | `leads_per_vendor_day` | `request_outreach_settings()` (was app_settings `request.outreach`) | 20 | 1 to 500 |
| Times a buyer can ask to change a job price | `price_changes_max` | `booking_buyer_request_quote_changes()` | 3 | 1 to 20 |

### Credit and plans

| What | Setting | Where it was | Value | Allowed range |
| --- | --- | --- | --- | --- |
| Credit pack chosen to begin with | `credit_pack_preferred` | web `credit-packs.ts` | ₦1,000 | ₦100 to ₦100,000 |
| AI reply after the allowance | `cost_ai_call` | `entitlement_credit_cost()` (was app_settings `entitlement_credit_costs`) | ₦0.10 | ₦0 to ₦1,000 |
| AI suggestion after the allowance | `cost_assist_suggestion` | `entitlement_credit_cost()` (was app_settings `entitlement_credit_costs`) | ₦0.10 | ₦0 to ₦1,000 |
| Autopilot chat paid from credit | `cost_autopilot_session` | `entitlement_credit_cost()` (was app_settings `entitlement_credit_costs`) | ₦0.50 | ₦0.01 to ₦10,000 |
| Minute of voice turned into text | `cost_stt_minute` | `entitlement_credit_cost()` (was app_settings `entitlement_credit_costs`) | ₦0.08 | ₦0 to ₦1,000 |
| Extra vendors on one request (0 means it cannot be bought) | `cost_contact_vendors` | `entitlement_credit_cost()` (was app_settings `entitlement_credit_costs`) | ₦0 | ₦0 to ₦10,000 |
| WhatsApp lead alert after the allowance | `cost_whatsapp_lead_alert` | `entitlement_credit_cost()` (was app_settings `entitlement_credit_costs`) | ₦0.10 | ₦0 to ₦1,000 |
| WhatsApp message after the allowance | `cost_whatsapp_service` | `entitlement_credit_cost()` (was app_settings `entitlement_credit_costs`) | ₦0.15 | ₦0 to ₦1,000 |
| WhatsApp template after the allowance | `cost_whatsapp_template` | `entitlement_credit_cost()` (was app_settings `entitlement_credit_costs`) | ₦0.20 | ₦0 to ₦1,000 |
| First reminder before a plan ends | `plan_reminder_1_days` | `plan_run_reminders()` | 7 days | 3 days to 30 days |
| Second reminder before a plan ends | `plan_reminder_2_days` | `plan_run_reminders()` | 3 days | 2 days to 29 days |
| Last reminder before a plan ends | `plan_reminder_3_days` | `plan_run_reminders()` | 1 days | 1 days to 28 days |
| Notice when this much of an allowance is used | `allowance_notice_percent` | `plan_run_reminders()` | 80% | 10% to 99% |
| An unpaid invoice stays open for | `invoice_hours` | `create_payment_invoice()`, `create_payment_invoice_pre371()` | 24 h | 1 h to 720 h |
| An unpaid invoice for a job stays open for | `service_invoice_hours` | `create_payment_invoice_pre371()`, `create_booking_payment()` | 168 h | 1 h to 2160 h |

### Media

| What | Setting | Where it was | Value | Allowed range |
| --- | --- | --- | --- | --- |
| Largest chat photo after it is made smaller | `chat_photo_mb` | web `chat-media.ts` (3 MB) and the chat-media bucket (5 MB) | 5 MB | 1 MB to 5 MB |
| Chat photos one person can send in an hour | `chat_photos_per_hour` | `chat_start_photo_pre353()` | 10 | 1 to 200 |
| Photos one person can have in one chat | `chat_photos_per_chat` | `chat_start_photo_pre353()` | 20 | 1 to 500 |
| Photos before payment | `photos_before_payment` | `photo_review_reason()` | Every photo goes to staff | Every photo, or only flagged photos and a random sample |
| Photos before payment: random sample that staff also check | `photo_sample_percent` | `photo_review_reason()` | 20% | 0% to 100% |
| Largest photo on a support case | `case_photo_mb` | web `support-remote.ts` and the case-evidence bucket | 5 MB | 1 MB to 5 MB |
| Largest vendor document | `vendor_document_mb` | `complete_vendor_document_upload()` | 2 MB | 1 MB to 5 MB |
| Largest profile photo after it is made smaller | `profile_photo_kb` | `complete_avatar_upload()` | 512 KB | 100 KB to 2048 KB |
| Profile photos one person can upload in a day | `profile_photos_per_day` | `request_avatar_upload()`, `avatar_upload_quota()` | 3 | 1 to 50 |
| Largest image staff can send on WhatsApp | `staff_image_mb` | `admin_whatsapp_send_media()` | 5 MB | 1 MB to 5 MB |
| Largest file staff can send on WhatsApp | `staff_file_mb` | `admin_whatsapp_send_media()` | 16 MB | 1 MB to 16 MB |
| Largest WhatsApp image taken in | `whatsapp_image_mb` | job runner `media-runtime.ts` (default or `WHATSAPP_*` secret) | 5 MB | 1 MB to 5 MB |
| Largest WhatsApp voice note taken in | `whatsapp_audio_mb` | job runner `media-runtime.ts` (default or `WHATSAPP_*` secret) | 16 MB | 1 MB to 16 MB |
| Largest WhatsApp document taken in | `whatsapp_document_mb` | job runner `media-runtime.ts` (default or `WHATSAPP_*` secret) | 16 MB | 1 MB to 16 MB |
| Largest WhatsApp video taken in | `whatsapp_video_mb` | job runner `media-runtime.ts` (default or `WHATSAPP_*` secret) | 16 MB | 1 MB to 16 MB |
| WhatsApp files one number can send in an hour | `whatsapp_media_per_hour` | job runner `media-runtime.ts` (default or `WHATSAPP_*` secret) | 30 | 1 to 500 |
| WhatsApp photos kept on one request | `whatsapp_photos_per_request` | job runner `media-runtime.ts` (default or `WHATSAPP_*` secret) | 4 | 1 to 20 |
| Voice notes turned into text for one person in a day | `voice_notes_per_day` | job runner `media-runtime.ts` (default or `WHATSAPP_*` secret) | 20 | 0 to 500 |

### Retention

| What | Setting | Where it was | Value | Allowed range |
| --- | --- | --- | --- | --- |
| Chat photos are kept for | `chat_photo_days` | `service_chat_photos_to_purge()` | 30 days | 7 days to 365 days |
| Media links on messages are kept for | `message_media_days` | `run_message_retention()` | 30 days | 7 days to 365 days |
| Vendor identity files are kept after the review for | `identity_file_days` | `service_identity_files_to_delete()`, run by `process-jobs` | 30 days | 1 day to 365 days |
| Full message text is kept for | `message_text_days` | `run_message_retention()` | 90 days | 30 days to 730 days |
| WhatsApp photos and voice notes are kept for | `whatsapp_media_days` | job runner `media-runtime.ts` (default or `WHATSAPP_*` secret) | 30 days | 7 days to 365 days |
| A WhatsApp number with no account is kept for | `unlinked_number_days` | `whatsapp_purge_unregistered()` | 90 days | 30 days to 365 days |
| Contents of a failed job are kept for | `failed_job_days` | `whatsapp_purge_unregistered()` | 30 days | 1 days to 90 days |
| Contents of provider messages are kept for | `webhook_payload_days` | `purge_webhook_event_payloads()` | 30 days | 1 days to 90 days |
| A silent push device is kept for | `push_device_days` | `purge_stale_push_subscriptions()` | 60 days | 14 days to 365 days |

### Safety limits

| What | Setting | Where it was | Value | Allowed range |
| --- | --- | --- | --- | --- |
| Wrong sign-ins before the “not a robot” check | `sign_in_captcha_after` | `auth_throttle_begin()` | 3 | 1 to 8 |
| Wrong sign-ins before a lock | `sign_in_failures` | `auth_throttle_begin()` | 8 | 3 to 20 |
| A sign-in lock lasts | `sign_in_lock_minutes` | `auth_throttle_begin()` | 15 min | 5 min to 1440 min |
| Wrong sign-ins from one network in an hour | `sign_in_address_failures` | `auth_throttle_begin()` | 60 | 10 to 1000 |
| Wrong second-step codes before a lock | `second_step_failures` | `mfa_throttle_begin()` | 5 | 3 to 10 |
| A second-step lock lasts | `second_step_lock_minutes` | `mfa_throttle_begin()` | 15 min | 5 min to 1440 min |
| Phone check codes one person can ask for in an hour | `phone_codes_per_hour` | `request_phone_verification()` | 5 | 1 to 20 |
| Phone check codes one person can ask for in a day | `phone_codes_per_day` | `request_phone_verification()` | 10 | 1 to 50 |
| Payouts wait after a WhatsApp password reset | `reset_payout_lock_hours` | `wa_recovery_done()` | 72 h | 24 h to 336 h |
| Support cases one person can open in a day | `support_cases_per_day` | `submit_support_case()` | 10 | 1 to 100 |
| Support replies one person can send in an hour | `support_replies_per_hour` | `support_case_reply()` | 20 | 1 to 200 |
| Quotes one vendor can send in a minute | `quotes_per_minute` | `consume_entitlement_pre350()` | 30 | 1 to 300 |
| Quotes one vendor can send in an hour | `quotes_per_hour` | `consume_entitlement_pre350()` | 200 | 1 to 2000 |
| Instant prices one person can ask for in a minute | `instant_quotes_per_minute` | `consume_entitlement_pre350()` | 20 | 1 to 300 |
| Instant prices one person can ask for in an hour | `instant_quotes_per_hour` | `consume_entitlement_pre350()` | 120 | 1 to 2000 |

## Already editable

| What | Where it lives | Value | Admin page |
| --- | --- | --- | --- |
| Extra buyer request price | price_settings `buyer_extra_request` | live value | Pricing and plans |
| Vendor lead price by category group (3) | price_settings `lead_everyday`, `lead_home_trades`, `lead_larger_jobs` | live values | Pricing and plans |
| Welcome credit | price_settings `welcome_credit` | live value | Pricing and plans |
| Plan prices and allowances, per mode | `plan_versions` | per plan | Plans (new version) |
| Discounts for longer terms | `plan_versions` / plan settings | per term | Plans |
| Upgrade credit, renew window, grace days, rollover, low credit warning, plan refund rules | `plan_settings` | live values | Plans, plan settings |
| Credit pack sizes, prices and bonus | `credit_packs` | 5 packs | Pricing and plans |
| New requests an hour and a day (abuse limits) | app_settings `request.abuse_limits` | live values | Settings (super admin and operations) |
| Free requests for a new WhatsApp number | app_settings `whatsapp.new_user_free_requests` | live value | WhatsApp first contact |
| Staff invitation life | app_settings `staff_invite_hours` | live value | Staff |
| Staff chat views an hour | app_settings `staff_chat_view.limit` | live value | Chat viewer |
| Spacing between chat push notices | app_settings `chat_push_throttle_seconds` | live value | Settings |
| Agent and moderator spend caps | app_settings `agent.spend_caps`, `moderator.spend_cap` | live values | Agent; Messages under review |
| Unit cost estimates (reports only, nobody is charged) | app_settings `unit_costs_minor` | live values | Cost |
| Second-approver payout threshold | payout approval settings | live value | Payouts |
| Booking, visit, viewing and inspection rules | booking policy, inspection settings | live values | Settings |
| Refund, desk, health and club settings | their own settings | live values | Payments, Settings, Health and Ivy Club |

## Payment fees, commission and VAT

Already editable. Not changed: neither the values nor how they work.

| What | Where it lives | Admin page |
| --- | --- | --- |
| Commission by category and vendor tier | `rate_settings` | Settings, Rates and fees |
| VAT rate | `rate_settings` | Settings, Rates and fees |
| Buyer-paid processing fee (percent, flat, cap) | `rate_settings` | Settings, Rates and fees |
| Vendor-paid payout fee | payout fee settings | Settings |

## Left alone

| What | Where it lives | Why |
| --- | --- | --- |
| Login code life and tries, WhatsApp code times, links in emails | SQL and Supabase Auth | Security design, not usage. A longer life weakens sign-in. |
| WhatsApp 24-hour window and template rules | `packages/channels` | Meta's rule. We cannot change it. |
| 7-day read-only chat, appeal window, 24-hour job-report window | SQL | Stated in the Terms. Change with the lawyer, wording and number together. |
| Job retry counts, leases and timeouts | SQL and job runner | Machine timing. Nobody is charged, allowed or kept by it. |
| Webhook body size, plan and price bounds | functions and Workers | Safety bounds around the settings themselves. |
| Staff invitations an hour (3) | `request_staff_invite` | Staff only, and a super admin sends them. |
| Size a phone photo may have before it is made smaller (15 MB) | web `chat-media.ts` | Only protects the phone from running out of memory. |
| Speech Worker caps (longest note 120 s, daily seconds) | `apps/stt-proxy` variables | A separate Cloudflare Worker with no database access. It is a second lock behind the daily voice note limit. |
| Scanner file size (5 MB) | `apps/scanner` | Upper bound of every file setting. Raised from 2 MB, because photos over 2 MB were never scanned. |
| Quote valid hours choices | web `quote-lines.ts` and the quote functions | The vendor picks it for each quote; it is not a charge or allowance. |
| Demo plan store | web `plan-store.tsx` | Runs only without a database (tests and local demo). No customer sees it. |

## Before this goes live

- If `WHATSAPP_STT_DAILY_CAP` or any `WHATSAPP_MEDIA_*` size, count or retention secret is set on the live project, copy its value into the Admin page first. The setting now wins and those secrets are no longer read.
- The scanner service must be redeployed for photos between 2 MB and 5 MB to be scanned.

## Added with chat photos and voice notes (migration 403)

| What | Setting | Value | Bounds |
|---|---|---|---|
| A text counts as this many messages | `text_weight` | 1 | 1 to 50 |
| A photo counts as this many messages | `photo_weight` | 3 | 1 to 50 |
| A voice note counts as this many messages | `voice_weight` | 5 | 1 to 50 |
| Photos a month on a free plan | `free_photos_per_month` | 5 | 0 to 1000 |
| Chat photos one person can send in a day | `chat_photos_per_day` | 30 | 1 to 1000 |
| Longest voice note, in seconds | `voice_note_seconds` | 60 | 5 to 300 |

`whatsapp_photos_per_request` goes from 4 to 3, unless somebody has already changed it.
