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

### 9. `askalert_signin_link` (buyer) — **skip for now**

Meta correctly classifies this as **Authentication**, not Utility.

**What to do in the screenshot**

1. Click **Cancel** (do not Continue as Utility — Meta says it will be rejected).
2. Do **not** create an Authentication template yet.
3. Leave `askalert_signin_link` as `draft` in AskAlert.

AskAlert’s Prompt 54 registry currently only ships **Utility** templates. Authentication needs a different Meta format (OTP / copy-code / one-tap) and a code change. We will add that in a follow-up when phone sign-in is live.

Until then, sign-in links stay on email / app — not WhatsApp templates.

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