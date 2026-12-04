# WhatsApp templates (Prompt 54)

Create these in **WhatsApp Manager → Message templates**.  
Category must be **Utility** (not Marketing). Language: **English** (`en`) — stay consistent with the two you already submitted.

Meta uses numbered variables (`{{1}}`, `{{2}}`…). AskAlert stores named variables and maps them **in the order listed below**.

## Already submitted (do not recreate)

| Name | Status to watch |
| --- | --- |
| `askalert_request_received` | In review → **Approved** |
| `askalert_vendor_lead` | In review → **Approved** (body uses 4 vars + longer fixed text) |

When both show **Approved**, open Admin → **WhatsApp → WA templates → Sync now**.

---

## Tips (avoids Meta rejection)

1. Category = **Utility** only.
2. No promotional words: offer, discount, sale, free gift, limited time, promo, deal.
3. Enough **fixed text** relative to variables. Short bodies with many `{{n}}` get rejected.
4. Sample values must look real (names, Lekki, WA-… refs).
5. Button labels ≤ 25 characters.
6. URL buttons: use **Visit website** / static URL `https://www.askalert.com/app` unless Meta forces a dynamic suffix.
7. Submit one template at a time. Wait for any “too many variables” error and lengthen the body before the next.

---

## How to create each template (same for all)

1. Open [business.facebook.com](https://business.facebook.com) → your AskAlert portfolio.
2. **WhatsApp Manager** → **Message templates** (or **Account tools → Message templates**).
3. **Create template**.
4. Fill the fields from the card below (name, category, language, body, samples, buttons).
5. **Submit**.
6. Status: **In review** → later **Approved** or **Rejected**.
7. If rejected, read the reason, edit wording (more fixed text / fewer vars), resubmit.

---

## Remaining templates (create these next)

### 3. `askalert_quotes_ready` (buyer)

| Field | Value |
| --- | --- |
| Name | `askalert_quotes_ready` |
| Category | **Utility** |
| Language | English |
| Body | `Hi {{1}}, {{2}} vendors have replied to your request {{3}}. Review and compare their quotes in the app.` |
| Sample {{1}} | `Ada` |
| Sample {{2}} | `3` |
| Sample {{3}} | `WA-99YVPZ` |
| Button | URL — text `Review quotes` → `https://www.askalert.com/app` |

AskAlert map: `name`, `count`, `request_ref`

---

### 4. `askalert_vendor_lead_reminder` (vendor)

Meta may classify the old “stay in the running / quote by deadline” wording as **Marketing**.  
**Cancel** that draft. Recreate with this Utility-safe body (existing lead update only):

| Field | Value |
| --- | --- |
| Name | `askalert_vendor_lead_reminder` |
| Category | **Utility** — if Meta still recommends Marketing, keep Utility selected and use the body below; do not submit as Marketing |
| Language | English |
| Body | `Update on your open AskAlert lead {{1}}: the buyer still needs {{2}} in {{3}}. This lead remains open until {{4}}. Reply below to send a quote or decline.` |
| Sample {{1}} | `LEAD-100` |
| Sample {{2}} | `catering` |
| Sample {{3}} | `Lekki Phase 1` |
| Sample {{4}} | `6pm today` |
| Buttons | Quick reply: `Quote` · `Decline` |

AskAlert map: `lead_ref`, `service`, `location`, `deadline`

Avoid in this template: stay in the running, limited time, don’t miss out, exclusive, offer, deal.

If Meta still forces **Marketing** after this wording, stop and leave the template as `draft` in AskAlert — we will not sync Marketing templates.

---

### 5. `askalert_booking_confirmed` (buyer)

| Field | Value |
| --- | --- |
| Name | `askalert_booking_confirmed` |
| Category | **Utility** |
| Language | English |
| Body | `Booking {{1}} is confirmed: {{2}} on {{3}} in {{4}}. Open your booking for details.` |
| Sample {{1}} | `BK-100` |
| Sample {{2}} | `catering` |
| Sample {{3}} | `20 Dec` |
| Sample {{4}} | `Lekki Phase 1` |
| Button | URL — text `View booking` → `https://www.askalert.com/app` |

AskAlert map: `booking_ref`, `service`, `date`, `location`

**If Meta rejects for variable density**, lengthen to:

`Your AskAlert booking {{1}} is confirmed. Service: {{2}}. Date: {{3}}. Location: {{4}}. Open the app for full booking details.`

---

### 6. `askalert_payment_update` (buyer)

| Field | Value |
| --- | --- |
| Name | `askalert_payment_update` |
| Category | **Utility** |
| Language | English |
| Body (recommended) | `Update on your AskAlert booking {{1}}: {{2}}. Open the booking in the app for the latest details.` |
| Sample {{1}} | `BK-100` |
| Sample {{2}} | `Payment received` |
| Button | URL — text `View booking` → `https://www.askalert.com/app` |

AskAlert map: `booking_ref`, `status_text`

**Important:** `status_text` must stay neutral. Allowed examples: `Payment received`, `Payment pending`, `Refund started`, `Payment failed`.  
Do **not** use: hold, escrow, protected, discount, refund bonus.

---

### 7. `askalert_job_reminder` (buyer)

| Field | Value |
| --- | --- |
| Name | `askalert_job_reminder` |
| Category | **Utility** |
| Language | English |
| Body | `Reminder: your {{1}} is scheduled for {{2}} at {{3}}. Booking {{4}}.` |
| Sample {{1}} | `catering` |
| Sample {{2}} | `20 Dec` |
| Sample {{3}} | `14:00` |
| Sample {{4}} | `BK-100` |
| Buttons | None |

AskAlert map: `service`, `date`, `time`, `booking_ref`

**If Meta rejects**, use:

`Reminder from AskAlert: your {{1}} job is scheduled for {{2}} at {{3}}. Your booking reference is {{4}}.`

---

### 8. `askalert_claim_update` (buyer)

| Field | Value |
| --- | --- |
| Name | `askalert_claim_update` |
| Category | **Utility** |
| Language | English |
| Body | `Update on claim {{1}}: {{2}}. Open the claim for next steps.` |
| Sample {{1}} | `CL-100` |
| Sample {{2}} | `Under review` |
| Button | URL — text `View claim` → `https://www.askalert.com/app` |

AskAlert map: `claim_ref`, `status_text`

**If Meta rejects**, use:

`Update on your AskAlert claim {{1}}: the current status is {{2}}. Open the claim in the app for next steps.`

---

### 9. `askalert_signin_link` (buyer) — **Utility version (Prompt 79)**

Meta previously classified earlier drafts as **Authentication** (sign-in/code wording) or **Marketing** (generic CTA wording without a request reference). This version follows the exact Utility status-update pattern approved for templates 4, 6, and 8, anchored to a concrete account request reference (`{{1}}`).

| Field | Value |
| --- | --- |
| Name | `askalert_signin_link` |
| Category | **Utility** |
| Language | English |
| Header | None |
| Body | `Update on your AskAlert account request {{1}}: your access link is ready for {{2}}. Open the app to view your account details.` |
| Sample {{1}} | `ACC-1042` |
| Sample {{2}} | `Ada` |
| Button | URL — text `View account` → `https://www.askalert.com/app` |

AskAlert map: `request_ref`, `name`

**If Meta still reclassifies it:** submit with **Buttons: None** (keep the exact body above), or leave the template as `draft` so sign-in stays on email and in the app. Do **not** submit it as Marketing or Authentication.

---

## After each template is Approved

1. Admin → **WhatsApp → WA templates → Sync now**  
   (or `POST …/process-jobs?sync_templates=1` with service-role Bearer)
2. Confirm that template’s row shows **approved** (and a Meta template id).
3. Stay on **allowlist**. Do **not** set `WHATSAPP_REPLY_MODE=live` yet.

## Suggested order today

1. Finish waiting on the first two if still In review.  
2. Submit **quotes_ready** + **vendor_lead_reminder**.  
3. Submit **booking_confirmed** + **payment_update** + **job_reminder**.  
4. Submit **claim_update**.  
5. Try **signin_link** last.

## Routing reminder (product)

- Inside 24h customer-care window → free-form WhatsApp preferred  
- Outside window, or business-initiated (vendor lead) → approved template only  
- Quiet hours 21:00–07:00 Africa/Lagos → non-critical templates queued until morning

---

## Second Template Pack (Prompt 79 — 14 templates to create in WhatsApp Manager)

Create each template under **Category: Utility**, **Language: English (`en`)**, **Header: None**. Always provide realistic sample values (never leave a variable at the very start or end of a sentence).

| # | Name | Audience | Body (exact text) | Sample values | Button |
| --- | --- | --- | --- | --- | --- |
| 10 | `askalert_account_verified` | Buyer | `Hi {{1}}, your WhatsApp number is now verified on AskAlert. Open the app to track your requests or start a new one.` | `Ada` | URL — text `Open AskAlert` → `https://www.askalert.com/app` |
| 11 | `askalert_inspection_scheduled` | Buyer | `Hi {{1}}, your site inspection with {{2}} for {{3}} is scheduled for {{4}} at {{5}}. Share your check-in code in the app when they arrive.` | `Ada`, `Chidi`, `AC repair`, `14 Dec`, `10:00 AM` | URL — text `View inspection` → `https://www.askalert.com/app` |
| 12 | `askalert_inspection_quote_ready` | Buyer | `Hi {{1}}, {{2}} has submitted the on-site quote of {{3}} for request {{4}}. Review and approve or decline it in the app.` | `Ada`, `Chidi`, `NGN 45,000`, `WA-99YVPZ` | URL — text `Review quote` → `https://www.askalert.com/app` |
| 13 | `askalert_request_expired` | Buyer | `Hi {{1}}, we did not receive vendor replies yet for request {{2}} ({{3}}). You can widen your search area or edit the request in the app.` | `Ada`, `WA-99YVPZ`, `plumbing` | URL — text `Update request` → `https://www.askalert.com/app` |
| 14 | `askalert_balance_due` | Buyer | `Hi {{1}}, a balance payment of {{2}} is due for booking {{3}} ({{4}}) by {{5}}. Complete it safely in the app.` | `Ada`, `NGN 30,000`, `BK-100`, `catering`, `18 Dec` | URL — text `Pay balance` → `https://www.askalert.com/app` |
| 15 | `askalert_review_request` | Buyer | `Hi {{1}}, how did {{2}} do on booking {{3}}? Tap below to leave a quick rating and help other buyers.` | `Ada`, `Chidi`, `BK-100` | URL — text `Rate job` → `https://www.askalert.com/app` |
| 16 | `askalert_vendor_approved` | Vendor | `Congratulations {{1}}, your AskAlert vendor profile is approved. You can now receive buyer leads in {{2}}.` | `Lekki Rapid Plumbers`, `Lekki` | URL — text `Open vendor hub` → `https://www.askalert.com/vendor` |
| 17 | `askalert_vendor_needs_info` | Vendor | `Hi {{1}}, we need one more detail to finish reviewing your AskAlert vendor profile: {{2}}. Open your onboarding checklist to update it.` | `Lekki Rapid Plumbers`, `ID document` | URL — text `Fix item` → `https://www.askalert.com/vendor/onboarding` |
| 18 | `askalert_quote_accepted` | Vendor | `Good news {{1}}, your quote for {{2}} was accepted. Booking reference: {{3}} for {{4}} in {{5}}.` | `Lekki Rapid Plumbers`, `plumbing`, `BK-100`, `20 Dec`, `Lekki Phase 1` | URL — text `View booking` → `https://www.askalert.com/vendor` |
| 19 | `askalert_payment_received_vendor` | Vendor | `Payment received for booking {{1}} ({{2}}). Open your vendor hub to view the booking schedule and next steps.` | `BK-100`, `NGN 45,000` | URL — text `View booking` → `https://www.askalert.com/vendor` |
| 20 | `askalert_payout_sent` | Vendor | `A payout of {{1}} for booking {{2}} has been sent to your bank account ending in {{3}}.` | `NGN 40,500`, `BK-100`, `4321` | URL — text `View payouts` → `https://www.askalert.com/vendor` |
| 21 | `askalert_vendor_lead_digest` | Vendor | `AskAlert vendor status update for {{1}}: you have {{2}} assigned open tickets in {{3}} pending a response. Check your active queue in the vendor portal.` | `Lekki Rapid Plumbers`, `4`, `Lekki` | URL — text `Open vendor portal` → `https://www.askalert.com/vendor` |
| 22 | `askalert_vendor_document_expiring` | Vendor | `Hi {{1}}, your {{2}} on AskAlert expires on {{3}}. Upload a renewed copy to keep receiving leads.` | `Lekki Rapid Plumbers`, `Trade licence`, `31 Dec 2026` | URL — text `Update document` → `https://www.askalert.com/vendor/onboarding` |
| 23 | `askalert_plug_reward_earned` | Both | `Hi {{1}}, your referral reward of {{2}} has been credited to your AskAlert account. Open the app to view your balance.` | `Ada`, `NGN 2,000 credit` | URL — text `View balance` → `https://www.askalert.com/app` |

### Tips to avoid Meta rejection
1. Never use promotional words (`discount`, `sale`, `limited time`, `offer`, `free gift`) inside Utility templates.
2. Never use banned payment wording (`escrow`, `held funds`, `hold payment`).
3. Keep at least 2–3 words between adjacent variables and never start or end a body directly with `{{1}}`.
4. If Meta reclassifies `askalert_plug_reward_earned` as **Marketing**, update its category to `MARKETING` in AskAlert, append `Reply STOP to opt out.`, and AskAlert will automatically restrict it to users who enabled marketing opt-in.