# Running the January pilot

A guide for a small team. Screen names are written as they appear in the admin app. Path in brackets, for example **Health** (`/health`).

Checked against the code on 26 December 2026. Some changes in the code may not be applied or deployed yet. If a screen or button here is missing on the live site, tell the developer.

## Read this first: four things the app does not do for you

1. **Refunds are not sent automatically.** Approving a refund only records it. A super admin then sends it, or marks it done by hand. See section 3.
2. **A payout by hand is not sent by the app.** You send the money yourself, then mark it paid. See section 2.
3. **The payout screens do not show a vendor's full account number.** See section 2.
4. **The message checker is off.** Messages are not checked by AI until someone turns it on. See section 5.

## Who can do what

| Role | Short meaning |
|---|---|
| Super admin | Everything |
| Operations | Money decisions, releases, vendor approval, most day-to-day switches |
| Support | Cases, replies, chat viewing, reports |
| Read-only | Look only |

Exactly what each role can do is listed in [ADMIN_ROLES.md](ADMIN_ROLES.md).

### Inviting and removing staff

Super admins only, on **Staff** (`/staff`).

1. **First, in Cloudflare:** add this email to the Cloudflare Access policy for admin.askalert.com before they sign in (Cloudflare dashboard → Zero Trust → Access → Applications → the admin application → the policy's email list). Nothing in the app can do this, and without it the link in the email opens a Cloudflare refusal.
2. **Invite staff:** work email, role, optional note, **Review invitation**, read the address again, **Send invitation**. Inviting a super admin also asks for your password and authenticator code.
3. They open the link (it works once, for 48 hours unless the lifetime on that page was changed), set a password, then set up two-factor. Someone who already has an AskAlert account enters its password instead.
4. **Resend** makes a new link and stops the old one. **Revoke** stops the link at once.

Limits: one open invitation for each email, 10 open at most, and 3 sent (resends included) in an hour by each super admin.

**To remove access:** Staff → the person → **Deactivate**. It signs them out everywhere. Then remove their email from the Cloudflare Access policy. **Reactivate** brings the role back. You cannot change your own role or deactivate yourself, and the last super admin cannot be changed or deactivated.

---

### Who should hold which role

| Role | Give it to |
|---|---|
| Super admin | The owner, and one other trusted person so that neither can be locked out alone. Nobody else. |
| Finance | Whoever pays vendors, matches the bank statement and sends refunds. It cannot see chats, photos or settings. |
| Operations | Day-to-day running: requests, vendors, visits, disputes. |
| Support | Answering people: WhatsApp, reports, reviews. |
| Read-only | Anyone who needs to look and must not act. |

Do not give one person Finance and the right to approve refunds unless you mean them to do both: today only a super
admin or operations can approve a refund.

## IDs you can read out

Every record has a short ID that never changes: **BY-000123** (buyer), **VN-000045** (vendor), **BK-000310** (booking), **VS-000021** (inspection visit). It shows beside the name on admin screens. In **Payments** search you can type any of the four; **Bookings** search takes a BK number, **Users** search a BY number.

An ID is only a label. Knowing one gives no access, and it does not prove who is calling: check the caller the usual way.

**A greyed-out button** with "Ask a super admin", "Ask an operations admin" or "Ask a support admin" means your role cannot do that step.

Where a payment is mentioned (money reviews, disputes, visit cases, support, **Audit log**), a link opens its details page. On that page and the **Fees report**, **Mark settled**, **Record chargeback** and **Provider returned its fee** are for a super admin only.

## 1. Daily routine

### Morning (about 20 minutes)

1. **Health** (`/health`), "Is AskAlert working?"
   - Each area says **Working**, **Check** or **Problem**. Open **Details** on anything that is not Working.
   - Areas: Background jobs, Scheduled jobs, Push messages, Email, WhatsApp, Payment provider messages, Payments, Payouts, Message checker, Sign-in email.
   - Under **Watchdogs and runbooks**, look at Dead letters (24h), Outbox failed (24h), Outbox sending, Webhook age, Payments pending and Bookings unpaid. **Run watchdogs now** refreshes them.
2. **Payments** (`/payments`): look at **Waiting** and **Failed**. A payment that is still Pending after an hour needs a look (incident A).
3. **Payouts** (`/payouts`): the tiles **Ready to release**, **Stopped by an issue**, **Failed**, **Different amounts**, **Accounts to check**. Then **To release**, **Provider settlements** (your reconciliation) and **Account checks**.
4. **Dispute/Support** (`/disputes`), tab by tab:
   - **Inbox**: "Waiting for AskAlert".
   - **Booking issues** and **Claims**.
   - **Money reviews**: refunds to approve, job price cases, vendor payouts to review, chat asking for payment, owed by vendors.
   - **Visit cases**: visits nobody confirmed.
   - **Appeals**.
   - **Chat reports**: safety items (threats, scams) first.
   - **Mistake reports**.
5. **Messages under review** (`/messages-review`): **Needs a person** and **Overdue** (15 minutes, 08:00 to 20:00 Lagos). Nothing here is released by a timer.
6. **Requests** (`/requests`): tick **Only stuck requests**. Stuck means no vendor has answered for the hours in **Stuck after (hours)** (24 by default). Open each and add a vendor, or tell the buyer.
7. **Vendors** (`/vendors`): review new vendors waiting for approval.
8. **Visit photos**: only if the visit photo is switched on.
9. **Media being checked** (`/media-checks`): photos and voice notes that wait for a person. Clear it morning and evening, and look at least every two hours while the desk is open: the other person sees nothing until you decide.
   - Look at the small copy. Open the full one only if you need it; it asks for a reason and is recorded.
   - **Refuse** a photo that shows a phone number, an email, an account number, a QR code or a social media name. Nothing catches a number written on a photo for you, and the QR check can miss one.
   - **Approve** the rest. For a voice note with no transcript, listen, write down what was said, then approve.
   - "The virus scanner could not check it": press **Check again**. If it happens to every photo, the scanner is down: see **Health**.

### Evening (about 10 minutes)

1. **Health** again. Anything newly red?
2. **Dispute/Support** → **Inbox** → **Needs reply**. Answer everyone, or tell them when you will.
3. **Messages under review**: clear **Needs a person**. Then clear **Media being checked**.
4. **Payouts**: every payout you sent today is marked paid with its reference.
5. **Live WhatsApp** (`/whatsapp`): no conversation left waiting for a person.
6. Write down, for the next shift, what is open. Use booking or case references, not names or phone numbers.

---

## 2. Paying a vendor

Default: **Payout release** is **Manual** (an admin releases each payout) and **Default payout method** is **Manual: paid by hand**.

### By hand

1. **Check the money has arrived from Flutterwave.** On the payout card under **Payouts → To release**, the settlement line says "Settled …", "Waiting for settlement" or "Not needed for this payment".
2. If it says **Waiting for settlement**: open the **Fees report** (`/reports/fees`). Check the Flutterwave statement first. Then use **Mark settled** with the **Payment ID** and a **Note** (write a full sentence). **Super admin only.** An operations admin sees the button greyed out with "Ask a super admin". Do not mark it settled just to unblock a payout.
3. Check the card. If it says "The ledger lines do not add up. Do not release; check the booking.", stop. Also check **Open the booking** for an open issue.
4. Write a **Release note** if useful. Press **Release and pay by hand**, then **Release**. Super admin or operations. Nothing is sent yet.
5. **Send the net amount** ("Net to vendor", not the gross) from the Flutterwave dashboard or the AskAlert bank account.
   - The app does not show the full account number. The vendor's verified account is saved as a beneficiary in Flutterwave. Use that. If it is not there, stop and check **Account checks** and the vendor's status with the developer. Do not take new account details from a chat message.
6. Open **Mark paid manually (super admin)** on the card and fill in:
   - **Reason**: why, in a few words.
   - **Bank transfer reference (not an account number)**.
   - **Message for the vendor (optional, they see this)**.
   - Press **Mark paid**.
7. Never press **Mark paid** before the money has really left.

### The payout fee and overrides

- The vendor pays the payout fee. The card shows **Payout fee (expected)** and **Net to vendor**.
- The fee table is on **Settings → Payout fee** (super admin). The starting figures are **not confirmed**. Check them against your Flutterwave price list before the pilot.
- If the transfer really cost something else: in **Mark paid manually**, fill **Change fee (₦, optional)** and **Why the fee changes**. The vendor sees fixed wording, not your reason.
- "Too small to cover the payout fee and the minimum payout": it goes out with the vendor's next payout.

### Check it on Reconciliation

1. **Payouts → Provider settlements** ("money Flutterwave owes AskAlert").
2. Filter **Needs attention**.
3. For each row, type the figure from the Flutterwave statement and press **Record**. Recording never marks a vendor paid.
4. The totals **Expected from Flutterwave**, **Settled** and **Different** should make sense. Look into any **Different**.
5. **Payouts → Ledger** → **Paid** → **Export CSV** and match it against the bank and Flutterwave statements once a week.

### The automatic route (bank transfer)

**Release and pay by bank transfer** appears only when transfers are allowed. It is blocked by any of these:

| Screen says | Fix |
|---|---|
| “Bank transfers to vendors” is off | **Payments → Provider settings → Bank transfers to vendors** (called “Staged strategies” before) |
| “Flutterwave hold confirmed” is not ticked (live mode) | Same panel. Only with the written agreement |
| “Legal opinion on file” is not ticked (live mode) | Same panel. Only with the written opinion |
| Bank transfer needs a verified vendor account | Vendor verifies the account; check **Account checks** |
| Too small to cover the payout fee and the minimum payout | Wait for the next payout |

Note: **Bank transfers to vendors** only decides whether payouts may go out by bank transfer. It does not let buyers pay in parts. That is its own switch: **Settings → Features → Let buyers pay in two parts**.

After **Release and send**, use **Check status** if it stays in progress, and **Try again** if it failed. While a transfer may already have gone, the screen will not let you pay by hand. Check the Flutterwave dashboard first.

**Recommendation for January: stay on Manual.**

A vendor who changes bank account has payouts paused for 48 hours. That is on purpose.

---

## 3. Refunds

### Who approves and where

Super admin or operations. Every decision needs a reason.

| Where | What |
|---|---|
| **Dispute/Support → Money reviews → Refunds to approve** | **Approve refund** or **Reject** |
| **Money reviews → Job price cases** | **Refund the fee** or **Give the vendor more time** |
| **Dispute/Support → Booking issues** (or the case in **Inbox**) | Full refund, part refund, or release to the vendor |
| **Dispute/Support → Visit cases** | Phone both sides first, then decide |
| **Bookings** (missed visit) | **Refund the buyer** or **Confirm outcome** |
| **Payments → the plan payment → Refund plan** (or the user's page) | **Refund plan**: super admin or finance only. Read the figures and the policy result first. The plan ends at once |

### After you approve: send the money

**Payments → Refunds to send.** It shows how many approved refunds are waiting and how old the oldest is. Clear it every day.

| Status | Meaning |
|---|---|
| Approved | Not sent yet. A "Failed: …" line says why the last try did not work |
| Sending | With Flutterwave, or no clear answer yet. **Do not pay it another way** |
| Recently sent | Flutterwave confirmed it, or a super admin marked it. The buyer has been told |

1. A super admin presses **Send refund**, then confirms. It cannot be undone.
2. If it stays **Sending**, press **Check status** (super admin or operations). It is also checked by itself after 30 minutes. A card refund can take 3 to 15 days.
3. If **Not at Flutterwave: return to Approved** appears, look in the Flutterwave dashboard first. Press it only if there is no refund there.
4. If you refunded from the dashboard or the bank instead: **Mark refunded manually**, with a reason and the reference (never an account number). Only after the money has really gone.

In sandbox mode, test payments refund by themselves and Flutterwave is never called. **Sending to Flutterwave has not been tried for real yet.** For the first live refund, use a small one and check it in the Flutterwave dashboard.

Partial refunds must be allowed in the Flutterwave dashboard, or Flutterwave will refuse them.

### What the buyer sees

On a closed booking, one of: "No payment was taken.", "Refund under review.", "Approved. Your refund is being processed.", "Refunded in full.", "Refunded ₦X of ₦Y.", "No refund is due for this booking."

The buyer gets "Your refund has been sent" only after Flutterwave confirms it, or a super admin marks it. Until then the app says the refund is being checked, approved, or being processed. If the WhatsApp template **askalert_refund** that Meta approved says "on its way", it is still only sent after the refund is Sent.

**Refund includes the processing fee** (Payments → Refunds to send, super admin) is on by default. Confirm with Flutterwave whether their own fee comes back; until then assume it does not.

---

## 4. Disputes and chat reports

### Disputes

1. **Dispute/Support → Inbox → Needs reply**. Open the case.
2. Read **What was reported** and the photos. Photos still being scanned, or failed, are labelled.
3. To reply, use the **Conversation** tab and **Send reply**. Everyone on the case can read it. Do not put phone numbers, account numbers or another person's details in it.
4. To decide, use the **Decide** tab. A booking issue pauses the vendor's payout until you decide, and both sides are told. Money decisions: super admin or operations.
5. For other cases, **Close this case** with an outcome and a note the buyer can read.
6. A person may ask for one appeal within 7 days of a decision. It shows under **Appeals**.

How to decide: what did each side agree, what does the record show (arrival code, job price, messages), and what is the smallest fair fix. If you are unsure, phone both sides before moving money.

### Chat reports

1. **Dispute/Support → Chat reports → Needs a decision**. Safety items first.
2. **Start review**.
3. **Show the messages (recorded)**: you give a reason, and the opening is logged.
4. **Show email and phone (recorded)**: only if you must contact someone.
5. Write "What did you check, and what did you decide?" Then **Resolve** or **Dismiss**.

Buyers and vendors report from a chat with **Report a problem**. Abuse goes to **Chat reports**. Wrong information and "My message was wrongly hidden" go to **Mistake reports**: write a **Resolution note (no names or contact details)** and press **Resolve**.

### Chat viewer

**Chat viewer** (`/chat-viewer`), super admin or support only.

1. **Open a chat**: paste the **Chat id**, choose a **Reason**, add a **Short note (no names or contact details)**.
2. **Every opening is recorded** with your name, the time and the reason. **Who opened what** shows the history. A super admin should look at it weekly.
3. Open a chat only when a case needs it. The default limit is 30 openings per staff member per hour.
4. If the checker should have caught something, use **Checker missed this**.

### Staff reads: what is recorded and what is not

The **Audit log** records who opened what for: vendor and request records, the vendor list, visit cases, bank account checks, price cases, usage, the payments search and payment pages, visit and profile photos, the WhatsApp desk, request chats and buyer messages, payment flags, claims, support cases, booking disputes and appeals, mistake reports, a person's phone number, and the Users search. Opening the same record again within 10 minutes is one entry, because the desk refreshes itself.

**Not recorded for the pilot.** An entry is not written when staff:

- read the money and booking tables directly: payments (with their provider details), payouts, bookings, visit bookings (with the check-in code), quotes, invoices, refunds, booking events, extra-work reasons, visit case notes, chat thread ids, admin notification text, agent decision summaries, negotiation records, the audit log itself, and admin invitations (staff emails);
- use these screens' functions: admin notifications, agent decisions, the booking list and one booking, the payments list, the payouts list, the payout release queue (vendor names), a payment invoice, booking links, moderation review and payout handling;
- read the database with the Supabase dashboard or the service key.

**Why this is accepted for the pilot.** These are mainly money and status records, and staff need them for daily work. Contact details, identity and bank records, and message text are closed to direct reads or recorded. Closing the rest means rebuilding many admin screens. During the pilot: keep the number of staff accounts small, give **read-only** to anyone who does not act, and limit Supabase dashboard access to the owner. Revisit before opening beyond the pilot.

---

## 5. Message moderation

**Messages under review → Moderator** (super admin). Three modes:

| Mode | What happens |
|---|---|
| **Off** (default) | The AI checker does nothing |
| **Test** | The checker records what it would have done. Messages are still delivered |
| **On** | The checker decides. A stopped message is not delivered; unclear ones wait for a person |

Start with **Test**. Give a **Reason for the change**, then **Save mode**. There is a daily spend cap (**Save cap**). If the checker fails, the screen shows **Rules only** under Outage.

### Reading Moderation review (`/moderation-review`)

Super admin or support.

- **Ready to turn it on?**: the checklist. Each line says **Done** or **Not yet**.
- **Verdicts per day**: the last 14 days.
- **False positives by category**: from your marks.
- **Flagged messages**: **Open message** (recorded), then **Correct flag** or **Wrong flag**. Do this daily while in Test.

### When it is safe to switch to On

Only when **every** line is Done:

- at least 7 days of tester chats;
- at least 200 messages checked;
- every flag marked;
- false positives at most 5% overall and 10% in any category;
- nothing marked as missed in the last 7 days;
- checker failures at most 2%;
- the 108-case set passed (the developer runs the script; a super admin confirms it on the same page).

And someone must be there to clear **Needs a person** between 08:00 and 20:00. To switch, choose **On** and type the word the screen asks for.

---

## 6. Tester onboarding

### WhatsApp allowlist

There is no admin screen to edit it. It is a secret in Supabase (Edge Functions → Secrets), changed by the owner or developer.

| Secret | Pilot value |
|---|---|
| `WHATSAPP_LIVE_ENABLED` | `true` |
| `WHATSAPP_REPLY_MODE` | `allowlist` (never `live` without the owner) |
| `WHATSAPP_ALLOWLIST` | the testers' numbers |

To add a tester:

1. Keep the current list somewhere private. The new value **replaces** the old one.
2. Write **the whole list**: every number in full international form, a comma between numbers, **no spaces**. Shape: `234XXXXXXXXXX,234XXXXXXXXXX`. A number starting with `0` will not match.
   A tester whose WhatsApp hides their number is listed by their WhatsApp user ID instead: two capital letters, a dot, then the letters and digits exactly as WhatsApp gives them. Shape: `NG.XXXXXXXXXXXX`. Numbers and IDs can be mixed in one list. List a tester by both if you know both. Never paste a real value into a chat, a ticket or this file.
3. Save.
4. Check **WA rollout** (`/rollout`): **Live sending** and **Allowlist size** should match what you expect.
5. Ask the tester to send a message, and watch **Live WhatsApp**.

If `WHATSAPP_REPLY_MODE` is missing, it is `shadow`: nothing is really sent.

### Adding a vendor

1. The vendor signs up themselves on the website (vendor onboarding, `/vendor/onboarding`).
2. **Vendors** → open the vendor. Check **Profile**, **Identity**, **Review checklist** (phone the guarantor), **Files and photos**.
3. Under **Decision**: choose **Trust tier to give** and approve, or **Ask for more information**, or reject. Super admin or operations.
4. The vendor adds a bank account under their payout account page. Check **Payouts → Account checks** if it needs review.
5. To put an approved vendor on a request: open the request and use **Add a vendor by hand**.

### Setting a business name

The vendor sets it during sign-up: choose **business** (not individual), then fill **Business name**, **Business address** and **RC or BN number**. Admin screens show it but cannot edit it. If it is wrong, use **Ask for more information** so the vendor fixes it.

### Push notifications on a device

On the tester's own phone or computer:

1. Sign in on the website.
2. iPhone: tap Share → **Add to Home Screen** → Add, then open AskAlert from the home screen. Android: menu → **Add to Home screen** (recommended).
3. Open **Account** and tap **Turn on notifications**. Allow it when the phone asks.
4. If it says **Off on this device**, tap **Turn push back on for this device**.
5. Open **Notification settings** and press **Send a test**.

One device belongs to one account at a time.

---

## 7. Incidents: the first three steps

### A. Payment stuck (buyer says they paid, app says pending)

1. **Payments**: search the reference. Check **Health → Payments** and **Payment provider messages**.
2. Look up the same reference in the Flutterwave dashboard. Did money arrive, and was the amount right? The system re-checks pending payments every few minutes.
3. If Flutterwave shows success but the app does not after 30 minutes, send the developer the payment reference only. Do not ask the buyer to pay again, and do not tell the vendor it is paid.

### B. Push not arriving

1. **Health → Push messages**, and **Settings → Push for events** is on.
2. On the device: **Account** → **Register this device again**, then **Send a test** in Notification settings.
3. Check quiet hours (21:00 to 07:00) and the phone's own notification settings. In-app notices still appear, so tell the person to look there.

### C. WhatsApp stopped

1. **Health → WhatsApp** and **WA rollout**: **Live sending**, **Quality rating**, **Last webhook**.
2. Check the three secrets in section 6, and **WA templates** for rejected or paused templates. Check Meta Business Manager for a block or an expired token.
3. Tell testers to use the website. Phone anyone with a visit today. Call the developer.

### D. Wrong refund or wrong payout

1. **Stop further money:** keep **Default payout method** on Manual and **Payout release** on Manual. Do not approve or send anything else on that booking.
2. **Check what really moved** in Flutterwave and the bank. A completed refund or transfer cannot be undone from the app.
3. Write down references, amounts and times. Tell the owner the same day, then contact the recipient to get the money back. The developer corrects the records.

### E. Someone reports abuse

1. If anyone is in physical danger, tell them to contact the police or emergency services first.
2. **Chat reports** (or **Inbox**): **Start review**, read the messages with a recorded reason.
3. Stop the harm: **Vendors** → the vendor → **Decision** → suspend (stops new leads at once; jobs already agreed are not changed, so contact those buyers). For a buyer, use **Users**. Then reply to the reporter.

### F. Suspected data leak

1. **Contain it:** disable the account involved; ask the developer to change (rotate) the affected keys in Supabase, Flutterwave or Meta. Do not delete records.
2. **Record it:** what, when noticed, which data, how many people. Use **Audit log** and **Chat viewer → Who opened what**. Keep personal data out of your notes.
3. **Tell the owner and the lawyer at once.** Nigeria's data protection law can require a report to the regulator within 72 hours. The lawyer decides.

---

## 8. Switches and settings

"Super" means super admin. "Ops" means operations. Change one thing at a time, give a reason when asked, and check **Audit log**.

| Screen name | Where | Default | Who |
|---|---|---|---|
| Sandbox mode | Payments → Provider settings | On (test money) | Super, Ops |
| Flutterwave hold confirmed | Payments → Provider settings | Off | Super, Ops |
| Legal opinion on file | Payments → Provider settings | Off | Super, Ops |
| Bank transfers to vendors | Payments → Provider settings | Off | Super, Ops |
| Commission %, Fee bearer, Redirect base URL | Providers | 10%, Platform, askalert.ng | Super, Ops |
| Refund includes the processing fee | Payments → Refunds to send | On | Super |
| Check a refund that is still Sending after (minutes) | Payments → Refunds to send | 30 | Super |
| Default payout method | Payouts | Manual | Super |
| Check sent transfers after (minutes) | Payouts | 15 | Super |
| Business days vendors are told | Payouts | 2 | Super |
| Payout release | Settings → Booking rules | Manual | Super |
| Pay the inspection share only after the job price is sent | Settings → Booking rules | On | Super |
| Inspection payout review | Settings → Booking rules | All of them | Super |
| Payout pause after a bank change | Settings → Booking rules | 48 hours | Super |
| Free cancellation until / Late cancellation: share of the fee returned | Settings → Booking rules | 24 hours / 100% | Super |
| Visit auto-confirms after / Job auto-confirms after | Settings → Booking rules | 24 / 48 hours | Super |
| Review an unconfirmed visit after | Settings → Booking rules | 24 hours | Super |
| Other booking rules (check-in, reschedule, strikes, price cap) | Settings → Booking rules | as shown | Super |
| Payout fee (table, minimum payout) | Settings → Payout fee | Unconfirmed starting figures | Super |
| Rates & fees | Settings | Commission 10%, VAT off | Super |
| Processing fee and prices | Settings | 2% local, 4.8% international, VAT on fee off; round to naira on; payout waits for settlement on | Super |
| Inspection fee limits, service rules | Settings | No limits set | Super (tiers: Super, Ops) |
| Visit reminders on WhatsApp | Settings | Off for free buyers | Super |
| Require the visit photo | Settings → Visit photo | **Off. Keep off** until the lawyer approves | Super |
| Use the virus scanner | Settings → Visit photo | On | Super |
| Desk hours and escalation | Settings | Mon–Sat 08:00–20:00, Sun 10:00–16:00; warn 5, breach 15 minutes | Super, Ops, Support |
| WhatsApp first-contact & free allowance | Settings | 1 free request | Super, Ops |
| Photos before payment | Usage costs and limits | Every photo goes to staff | Super |
| Photos before payment: random sample | Usage costs and limits | 20% (used only with "Only flagged photos") | Super |
| Vendor identity files are kept after the review for | Usage costs and limits | 30 days | Super |
| Request abuse limits | Settings | 10 per hour, 30 per day | Super, Ops |
| Vendor lead WhatsApp live | Settings | Off | Super, Ops |
| Vendor identity checks (Bytid face check, kill switch) | Settings | Off; a person checks the face | Super |
| Vendor status emails | Settings | Off | Super |
| Quiet hours (WhatsApp, push, email) | Settings | On | Super |
| Push for events | Settings | On | Super |
| Staged payout wording | Settings | **Off. Leave off** | Super |
| Moderator mode, daily cap | Messages under review | Off | Super |
| Openings per staff member per hour | Chat viewer | 30 | Super |
| Health limits | Health → Limits | Red alert after 30 min; payment pending 60 min | Super |
| Service switches | Service switches | Travel & tour off; airport transfer off | Super |
| Assist, Autopilot | Agent modes | Off | Super |
| Global kill switch | Agent | Off (agent allowed) | Super, Ops |
| Models, prices, spend caps | Agent | as shown | Super |
| Vendor WhatsApp template switches | WA templates | Off | Super |
| Stuck after (hours) | Requests (a view filter) | 24 | Anyone viewing |
| `WHATSAPP_LIVE_ENABLED`, `WHATSAPP_REPLY_MODE`, `WHATSAPP_ALLOWLIST` | Supabase secrets, no screen | false, shadow, empty | Owner or developer |

### Photos before payment

Start with **Every photo goes to staff**. After the first week, look at how many you refused:

- If you refused some, keep it.
- If you refused almost none and the list is a burden, choose **Only flagged photos go to staff, plus the random sample**. Keep the sample at 20% or more.

Either way, a photo that could not be checked always waits for a person. A phone number written on a photo is not found automatically while the text check is off, so with the second choice most of those pass before payment.

### Turning on WhatsApp photos and voice notes

They are not downloaded until `WHATSAPP_MEDIA_DOWNLOAD` is on. Do these in order:

1. The new scanner version is running and `smoke-test.ps1` ends with PASS (`DEPLOY.md`, Document scanner).
2. Migrations up to 409 are applied and `process-jobs` is deployed.
3. **Photos before payment** says "Every photo goes to staff", and someone is named to clear **Media being checked** each day.
4. Keep `WHATSAPP_REPLY_MODE` on `allowlist`. The developer runs `npx supabase secrets set WHATSAPP_MEDIA_DOWNLOAD=true`.
5. From an allowlisted phone, send a photo in a chat. It must say "being checked", show in **Media being checked** within a few minutes, and reach the other side only after **Approve**.
6. Send a photo of a QR code. It must wait with "It shows a QR code".
7. To stop, set it to `false`. Files already received stay and are deleted on time.

---

## 9. Decisions the owner still has to make

**People**

- Who handles support, and in which hours? Owner: ____
- Who decides disputes and chat reports, and who covers weekends? Owner: ____
- Who releases payouts, and who (super admin) marks them paid? Should these be two people? Owner: ____
- Who approves refunds, and who makes sure they are sent the same day? Owner: ____
- Do Flutterwave fees come back on a refund, and should the processing fee stay included? Owner: ____
- Who clears Messages under review once moderation is On? Owner: ____
- Who is called for an incident, and how? Owner: ____

**Backups**

- Upgrade to Supabase Pro before real money is taken (daily backups, no pausing)? Nightly backup today runs from GitHub Actions; a restore should be tested once. See `docs/supabase-backup-restore.md`. Owner: ____

**Flutterwave, answers in writing**

- May AskAlert collect the money and pay vendors later in this way? (This is what "Flutterwave hold confirmed" records.) Owner: ____
- The real transfer fees and stamp duty, to confirm the payout fee table. Owner: ____
- When settlements arrive, and how refunds and chargebacks are charged. Owner: ____

**Lawyer**

- The written opinion behind "Legal opinion on file". Owner: ____
- Visit photo wording and data protection (`docs/legal/visit-photo-drafts.md`). Owner: ____
- VAT: whether and when to charge it, and on what. Owner: ____
- Data breach reporting duty and who reports. Owner: ____

**Money settings**

- Confirm commission, processing fee and payout fee figures before live payments. Owner: ____
- When to turn Sandbox mode off. Owner: ____

## Two-factor for staff, and getting back in

Every admin role must have two-factor. A staff account without it is asked to set it up at its next sign-in and can
do nothing until then: the database refuses, not only the screen. Save the ten recovery codes shown at setup.

**Lost the app, have a recovery code:** sign in, choose "Use a recovery code".

**Lost both (break-glass):**

1. Another super admin opens Settings → Reset two-factor, enters the account record ID and a reason.
2. The person is emailed a cancel link. The reset takes effect at their next sign-in, 24 hours later at the earliest.
3. Only a second super admin (not the one who asked, not the person) can skip the 24 hours.
4. At that sign-in the authenticator and codes are removed and they set two-factor up again.

Keep **at least two super admins**. Nobody can reset their own two-factor, so a single super admin who loses both
the app and the codes cannot be helped from the admin app.

### A locked-out super admin, with nobody else to reset them

For the project owner only, when there is no second super admin and no recovery code. It needs the Supabase login,
so protect that login with its own two-factor and keep its recovery codes somewhere else.

1. Check you are speaking to the person. Write down who asked, who did it, when and why.
2. Supabase dashboard → SQL editor. Find the account:

   ```sql
   select id, email from auth.users where lower(email) = lower('<their work email>');
   ```

3. Remove the lost authenticator and its codes, end their sessions, and record it (use the id from step 2):

   ```sql
   begin;
   delete from auth.mfa_factors where user_id = '<id>';
   delete from public.mfa_approved_factors where user_id = '<id>';
   delete from public.mfa_recovery_codes where user_id = '<id>';
   delete from public.mfa_session_passes where user_id = '<id>';
   delete from public.account_devices where user_id = '<id>';
   delete from public.account_freezes where user_id = '<id>';
   delete from auth.sessions where user_id = '<id>';
   insert into public.audit_log (actor, action, table_name, record_id, payload)
   values ('owner (break-glass)', 'staff.break_glass_two_factor', 'auth.users', '<id>', jsonb_build_object('reason', '<why>'));
   commit;
   ```

4. They sign in at admin.askalert.com with their password, enter the emailed code, and set two-factor up again. If the password is lost too, they use "Forgot password" on www.askalert.com first.
5. Add a second super admin the same day.

**No super admin account at all** (deleted or never made): the owner creates one in the SQL editor for an account that has already signed up and confirmed its email, then that person sets two-factor up at first sign-in:

```sql
insert into public.user_roles (user_id, role, status)
values ((select id from auth.users where lower(email) = lower('<their work email>')), 'admin_super', 'active')
on conflict (user_id, role) do update set status = 'active';
```

**A user who lost both:** check who they are first, then use the same panel; a note of the check is required. They
get the email with the cancel link, and a WhatsApp note if their chat is linked and was active in the last 24 hours.

**Before the first deploy:** every current staff member will be asked to set two-factor up. Do this yourself first.

## Second approver for large payouts

Off when installed. While it is on, a payout that would pay the vendor the threshold or more is released only by two
different people, each a super admin or finance.

**Turn it on:** Payouts → Second approver → tick the box, set the amount (starts at ₦100,000, per payout, not per day)
and how long a request waits (48 hours), write a reason, Save. Only a super admin can. Each change is in the audit log
and every super admin gets a notification.

**How it goes:** the first person presses Request release. The card says Waiting for second approval. A different
person opens Payouts → Needs approval, checks the card, enters a current authenticator code and presses Approve. Reject
needs a reason. If the amount, the way of paying, the vendor's bank account, the settlement or the payout itself changes
first, the request is void and you start again. An unanswered request expires.

**If only one person is eligible** (one super admin and no finance), the payout waits. Add a second person, or a super
admin raises the threshold or switches the rule off in the same place; that is logged and notified. Lowering the
threshold makes more payouts need two people, not fewer.

**Vendors see nothing new:** their screens, messages and emails are the same, and a payout waiting for approval still
reads as it did before.

**Paid in parts:** the limit is compared with all the parts together, before fees, not with each part. Each part of such a payout
needs its own approval.

Payouts released before the rule was switched on are not asked again. Refunds are not covered.

## Changing a price

Admin → **Pricing**. Only a super admin can change a figure; finance and the other roles can read it. Write a reason of
at least 10 characters, type the new figure and press Save. Each field refuses a figure outside its limits.

| Figure | Starts at | Limits | What a change affects |
|---|---|---|---|
| Buyer Free requests a month | 2 | 0 to 100 | New 30-day periods. A period already running keeps its number |
| Buyer Starter requests a month | 6 | 1 to 500 | The same. New Starter purchases get the new number |
| Extra buyer request after the allowance | ₦200 | ₦0 to ₦10,000 | Requests made from then on. ₦0 means no extra requests can be bought |
| Vendor lead: everyday / home trades / larger jobs | ₦200 / ₦500 / ₦1,000 | ₦0 to ₦10,000 | Quotes first sent from then on, only while **Lead pricing** is on |
| Welcome credit | ₦1,000 | ₦0 to ₦20,000 | Vendors approved from then on. ₦0 turns it off |

- Past charges and wallet balances never change. Each credit history row keeps the amount it was charged.
- Every change is listed on the page and in the audit log, and all super admins get a notice that shows no amounts.
- **Lead pricing is off.** Turn it on under Settings, Features. A vendor then pays once per lead, when they first send a
  quote on it; a vendor without enough credit cannot send that quote. Quotes the system sends for them are not charged.
- Which category is in which lead price group is set on the same page. A new category starts under Home trades.
- A signed-in buyer on WhatsApp is still stopped at the allowance; the extra request price applies in the app.

### Cost per request against price: not reported yet

There is no report of AI calls and WhatsApp messages per request. AI calls carry a request number only when the
signed-in buyer is known (`usage_events`, type `ai_call`), and WhatsApp sends are not tied to a request at all
(`wa_service` and `wa_template` rows usually have none). A report built on this would undercount, so it was left out.
It needs the request number recorded on every metered send first.

### Plan prices and coverage limits

Admin → **Pricing and plans** holds every plan: name, wording, badge, order, price, allowances, the discount for paying
longer, the plan rules and the change history. It replaced the separate Plans page. Super admin only, with a reason of at
least 10 characters. People keep what they bought until it ends. See `docs/PLANS_AND_CREDITS.md`.
