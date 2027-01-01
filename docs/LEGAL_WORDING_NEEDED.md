# Account deletion sheet (H13)

Nothing on the published pages was changed. The "Delete your account?" sheet now says, before anything is sent: "This sends a deletion request. Nothing is deleted at once, and you can still sign in until it is done. Kept: what open disputes and the law need, such as payment and booking records. Removed: the rest of your account, after we have checked the request."

- Is "payment and booking records" a full enough list of what is kept, and must the sheet say for how long?
- Must it give a time by which the request is done? It gives none today.

# Refunds and the payment processing fee (migration 546)

**First question for the lawyer: may AskAlert keep the processing fee when the cancellation is the vendor's fault or AskAlert's decision?**

The owner's rule is that AskAlert must not lose money on a refund. Admin has one box, "Refund includes the processing fee". Each payment keeps the rule that was in force when it was made. Nothing on the published Terms or Privacy pages has been changed.

Other questions:

- Terms 6.2 says commission and processing fees are "deducted from each payment". In fact the buyer pays the processing fee on top of the price. Which is right, and must the Terms say whether it is refunded?
- May AskAlert keep its commission as the late cancellation charge? The amount is now shown before the buyer confirms.
- May the buyer bear the provider's whole charge when their card costs more than the fee shown, and they cancel? The amount is now shown before they choose.
- Must the plan refund rule (48 hours, unused, not an upgrade, fee not returned) be in the Terms too? It is now shown before payment.
- May a refund decided in a dispute leave out a part the vendor was already paid?
- Should we say how long a refund takes? No screen does.

| Where | Before | Now, box ON | Now, box OFF |
|---|---|---|---|
| Next to the fee, before paying (checkout page and sheet, pay sheet, two parts, plan, Ivy Club, WhatsApp pay message) | Nothing | The ₦F payment processing fee is refunded. | If you are refunded, the ₦F payment processing fee is not returned. |
| Invoice, receipt, receipt notice and email, after paying | Includes a ₦F payment processing fee | ...fee. If you are refunded, the ₦F payment processing fee is refunded too. | ...fee. If you are refunded, the ₦F payment processing fee is not returned. |
| List of refund rules | The payment processing fee is refunded. / is not refunded. / refunded only if the payment provider returns it. | The payment processing fee is refunded. A part refund returns the same share of it. | The payment processing fee is not returned. |
| Any amount refunded | ₦X | ₦X (including the ₦F processing fee) | ₦X (the ₦F processing fee is not included) |
| Dispute result to the vendor | The buyer gets a full refund. | The buyer gets a full refund. [A part already paid to you is handled separately.] | The same, and: The processing fee is not part of any refund. |
| Ivy Club agreement box | if the shipment is cancelled my payment is returned | the price of my order is returned, with the payment processing fee | the price of my order is returned. The payment processing fee is not returned |

The same in both states:

| Where | Before | Now |
|---|---|---|
| Inspection rules | You get the whole fee back if the vendor does not show up, cancels, or sends no job price within 3 days of the visit. | You get the whole inspection fee back if... |
| | Cancel at least 24 hours before the visit and you get the whole fee back. | ...you get the whole inspection fee back. |
| | Cancel later than that and you get the fee back less a late cancellation charge. | ...you get the inspection fee back less a late cancellation charge. We show you the charge before you cancel. |
| | If you decline the job after the visit, the fee is not returned. | ...the inspection fee is not returned. |
| | If you hire this vendor, the whole fee counts toward the job price. | ...the whole inspection fee counts toward the job price. The payment processing fee does not. |
| Viewing rules | You get the whole fee back... / the fee is not returned | You get the whole viewing fee back... / the viewing fee is not returned |
| Cancelling a visit | Refunds follow the cancellation rules for how close the visit is. | Early: "You are cancelling in good time. You get ₦X (...) back." Late: "The visit is less than 24 hours away, so a late cancellation charge of ₦C applies. You get ₦X (...) back." Then: "Our team checks the refund before it is sent." |
| Card cost more than the fee shown | ...or cancel for a refund | If you cancel, you get ₦X back. You paid ₦P. We take off ₦C, which the payment provider charged for your card and does not return. |
| Plan, before paying | Nothing | You can ask for a refund within 48 hours of paying, if you have not used the plan. An upgrade to a bigger plan is not refunded. The payment processing fee is not returned. If the payment provider charged more than that fee, the difference is taken off too. |
| Ivy Club, cancelled shipment | We are returning your payment the way you paid. / Your payment has been returned. | We are returning ₦X (...) the way you paid. / ₦X (...) has been returned to you. |
| Request and booking lists | Cancelled, with a full refund | Cancelled and refunded |

"You can ask for a refund" of a plan is a new sentence. There is no button for it: the person writes to support, and staff start it.

# Legal wording needed: WhatsApp numbers with no account

Nothing on the published privacy or terms pages has been changed. The text below is a draft for review.
Placeholders in [square brackets] need an owner or legal decision.

## 1. What is kept for a number that has not made an account

> When you message AskAlert on WhatsApp before you have an account, we keep your phone number, the name on your
> WhatsApp profile, your messages, your agreement choices, and any request you save. A saved request is not sent to
> vendors until your number is linked to an account. It expires after [7] days if it is not linked.

## 2. How long

> If you do not create an account, we delete this information [90] days after your last message. We keep only a
> count of how many records were deleted.

Not deleted on this schedule: a linked account, and a number with a booking, deal, claim, support ticket or
vendor record. [State the period for those.]

## 3. Opting out

> If you send STOP, we keep a scrambled form (a hash) of your number, and nothing else about it, so that we do not
> message you again. Send START to remove it.

[Confirm how long the hash is kept. Today: until START.]

## 4. Numbers we cannot answer

> If we are not able to reply to your number, we record only that a message was refused, by day and reason.
> We do not keep your number, name or message.

## 5. Raw message data

> The message data that WhatsApp delivers to us is cleared after [30] days. For a number we cannot answer it is
> cleared as soon as it has been handled.

A background job that failed for good holds the same data. It is cleared after [30] days. Before migration 316 it
was kept with no end date.

## 6. Short copies of old messages

> For a number with no account, message text is removed [90] days after it was sent, including the short copy we
> otherwise keep.

## To check before publishing

- Files a number sent (photos, voice notes) in storage: this change removes their database rows with the chat.
  [Confirm the stored files are removed on their own schedule.]
- [Retention for database backups.]

---

# Phase 14: plans, wallets and credit packs

Not published. Credit packs are switched off until this wording is agreed.

- [Whether bought credit expires. Today it does not.]
- [Whether bought credit can be refunded. Today there is no refund in the app.]
- [What bought credit may be spent on, and that it is not money that can be withdrawn or sent to anyone.]
- [VAT shown "+ VAT" on the pack, charged at checkout.]

## Chat photos (Phase 14)

- [Chat photos are made smaller on the person's phone before they are sent, and location and camera data is taken out of
  every photo, WebP included. A small copy of each photo is kept with it and deleted with
  it. The Privacy Policy should say so.]
- [How long chat photos are kept: 30 days, longer while a claim is open. Clearing is switched off until the Privacy
  notice says this.]
- Assistant photo reading is **not built**. Before it can be: [the consent text a person accepts before the first
  reading, and the name and location of the AI provider the photo is sent to].

---

# Phase 15: Ivy Business Club

Not published. The club is switched off (`club_enabled`), and its payments are off and locked to the provider's test
mode (`club_payments`). The drafts below are for the lawyer to change; none of them is on the Terms or Privacy pages.

## Pre-order terms (version `preorder-v1`, shown beside the Pay button)

- Draft: "I am pre-ordering from AskAlert, delivery dates are estimates, and if the shipment is cancelled my payment
  is returned."
- [AskAlert is the seller of record. Who is responsible for import duty, standards approval and product safety.]
- [What "estimate" means: how late a shipment may be before a member may cancel.]
- [Cancelling: today a member may cancel while the payment window is open; after the lock only staff can.]
- [Whether the processing fee is returned on each kind of refund. Today the existing fee refund rules apply.]
- [Claims: 48 hours from pickup for damaged, missing or wrong goods, and what evidence is accepted.]
- [Pickup: 14 days to collect, and what happens to goods not collected.]
- [When the price of an unpaid shipment may change with the exchange rate.]

## Other wording

- [The joining fee, if a super admin ever sets one above zero: refundable or not. Today joining is free.]
- [Export interest consent. Draft: "I agree that AskAlert may keep these details and contact me about Export." How
  long they are kept and how a person asks for removal.]
- [Business buyers: what AskAlert keeps about a business name and CAC number.]
- [Holding members' money for goods not yet delivered: whether this needs a licence or a separate account. This must
  be answered before `club_payments` is used outside test mode.]

## Paying in dollars (built, switched off, test mode only: `club_dollar_payments`)

- [Whether AskAlert may charge a member in Nigeria in dollars, and what approval that needs. This comes before anything else here.]
- [Draft shown before paying: "You will be charged $X. That is ₦Y at ₦Z to the dollar, the rate of DATE. Your bank may add its
  own charge." Who sets the rate, and how old it may be. Today: typed by a super admin, no older than 7 days.]
- [A refund of a dollar payment: whether the member gets the same dollars back or the same naira.]
- [The invoice and VAT are in naira. Whether the invoice must also state the dollar amount and rate.]

## Price comparisons (built, switched off: `club_savings_claims`)

- [Draft shown on a product: "₦X less than SOURCE, checked on DATE." Whether this wording and the evidence kept (source, price,
  note, date) are enough under the consumer protection and advertising rules, and how old a comparison may be. Today: 60 days.]
- [The words "insider price", "cheaper than" and "% off" are refused in every product text. Whether any may be used, and when.]

## Reviews, requests and pictures

- [Member reviews are shown without a name, as "From members who received this shipment". Staff can hide one, with a reason kept.
  When staff may hide a review, and what the writer is told. Today the writer sees "being checked".]
- [Pictures on requests, reviews and claims are checked for viruses and drawn again. How long they are kept. Today: until removed.]

## Not built

- Any prize, draw, cash reward or referral money.

---

# Pricing settings

Not published.

- [The price of an extra request and of a vendor lead: how the person is told before paying, and how a price change is announced.]
- [A lead price buys the chance to quote, not a job. No refund is given automatically if the buyer picks nobody.]
- [Welcome credit: not money, cannot be withdrawn, whether it expires (today it does not), and whether AskAlert may remove it.]
- [Refunds of credit spent on a request or a lead.]

---

# Plans and credits

Not published. The screens say only what the software does today.

- [Plan refunds. Staff can now refund a plan; there is no public promise and no button for the buyer. Draft: "You can ask for
  a refund within 48 hours of buying a plan if you have not used a request, lead or chat message from it. We return the plan
  price, including VAT. The payment processing fee is not returned. A plan bought as an upgrade is not refundable. If you paid
  for several months, the whole amount is returned and the plan ends. Credit you bought is separate." Questions: is 48 hours
  enough under Nigerian consumer law, may the processing fee be kept, may the refund be lowered when the provider's charge was
  more than the fee paid, and must the VAT be handled with a credit note?]
- [The message a person gets, live as soon as a refund is approved: "We are sending ₦X back to the way you paid. The plan has
  ended. You are now on the free allowance. Credit you bought is not changed."]
- [May a person cancel a plan early after 48 hours? Today only as goodwill, decided by staff.]
- [Do credits expire? The screens say nothing either way until this is decided.]
- [Upgrade credit. Draft: "The unused days of your old plan are taken off the price. This is a discount on this
  purchase. It is not cash and is not added to your credit." When the unused days are worth more than the new plan,
  the rest is added as extra days on the new plan, rounded down. Draft: "Your old plan was worth more than this one, so we add N
  days." May a value of less than one day be dropped without saying so?]
- [Downgrade. Draft: "Your new plan starts when the current one ends. There is no refund for the current plan."]
- [No automatic renewal. Draft: "Your plan does not renew automatically. We will remind you before it ends."]
- [Paying for 2 to 6 months: what happens if the price or the allowance changes during the term. Today the person keeps
  the price and allowance they bought until the end.]
- [What the receipt must show for tax purposes, and whether it may be called an invoice.]
- [Reminders by email, app notice and WhatsApp before a plan ends: whether they are service messages or marketing.]

---

# Photos and voice notes in the chat

Built. The three parts marked OFF stay off until the wording is approved.

- [Photos and voice notes sent on WhatsApp are downloaded from Meta, checked for viruses and QR codes, and kept in the AskAlert
  chat. The other person gets a link, not the file. The Privacy Policy should say so.]
- [Voice notes are turned into text by a speech service. The Privacy Policy must name the provider and where the recording is sent.
  Before payment the other person reads the text and cannot play the recording; after payment they can. Draft for the sender:
  "We write down what you say. The other person reads it now and can play your voice note after payment."]
- [Voice recordings are deleted after 30 days. The text stays as long as the chat does.]
- [AskAlert staff can look at a photo or listen to a voice note that is waiting for a check. Opening the full file needs a reason,
  which is recorded.]
- **OFF: `chat_image_text_check`** (reading text in photos to find phone numbers, bank details and links). Draft: "Before a booking
  is paid we read the text in photos automatically, to find contact and payment details. We do not keep what we read."
  [Name the provider and the country, or say it runs on AskAlert's own servers.]
- **OFF: `chat_media_into_whatsapp`** (our checked copy of the picture goes to the other person's WhatsApp). Privacy sentence to approve:
  "Photos sent in chats can pass through WhatsApp." [Once there AskAlert cannot take it back or delete it. The sender should be told.
  The published Privacy page has not been changed.]
- **OFF and not built: `assist_reads_images` and `assist_reads_voice`.** Consent, asked once before the first reading and refusable
  without losing the chat. Draft: "May the AskAlert assistant look at the photos [listen to the voice notes] in this chat to help
  you? They are sent to [AI provider] in [country]. You can change this in Settings." [Does the other person in the chat have to
  agree too, when the photo or voice is theirs?]

---

# Ivy Club: joining on WhatsApp and the WhatsApp group

Live as plain text as soon as the club is on. Each member record keeps the time and the wording version (`club_group_v1`). If the
words change, give them a new version.

- The tick box, version `club_group_v1`: "I understand that joining the club's WhatsApp group shows my WhatsApp number to the other
  members of that group, and that the group is not run by AskAlert's bot."
- [Is one tick box enough for both joining the club and being shown the group link, or must the group be a separate choice? Today
  a person can join the club and not open the group link.]
- [On the join screen and in the WhatsApp reply: "The group is for club news. Do not share phone numbers, bank details or payment
  details there." Is a set of group rules needed, and who enforces them?]
- [Sending the code verifies the WhatsApp number and links it to the account. Draft: "Sending the code also links this WhatsApp
  number to your AskAlert account." Is that enough notice?]
- [Leaving: "You must leave the WhatsApp group yourself." AskAlert staff may also remove the person by hand. How long may the record
  "left but may still be in the group" be kept? It has no end date today.]
- Goods a member paid for and did not collect: see the next part.

---

# Ivy Club: goods a member did not collect

Built and switched off (`club_uncollected_policy`). Do not turn it on before a lawyer approves the words below. When it is on, the
member gets reminders and staff see a "Not collected" list. The system never throws away, sells or charges for anything.

## The notice (sent as soon as the switch is on)

- Before paying, draft for the pre-order terms: "When your order is ready you have [14] days to collect it. We will remind you before
  the last day. If you need more time, ask us before then." The terms screen does not say this yet. It needs a new terms version.
- Reminder, days [7] and [12]: "Please collect your order. PRODUCT is ready. Collect it by DATE. Your code is on your order."
- After the last day, sent only when staff choose to: "Your order is still waiting for you. PRODUCT has not been collected. Please
  collect it with the code on your order, or contact us from Help."
- When staff give more time: "You have more time to collect. Collect PRODUCT by DATE. Your code is on your order."
- [Is an app notice enough as legal notice, or must it also go by email or letter, and how many times?]
- [Is 14 days long enough? Does the time start when the order is ready or when the member reads the notice?]

## The storage fee (set to ₦0; members are not told about it)

- Draft: "If you do not collect by DATE, storage costs ₦[X] for each day after that, up to ₦[Y]. You pay it when you collect."
- Today a fee above ₦0 only shows staff what the amount would be. There is no invoice, no charge and no message to the member.
- [May AskAlert charge it at all if it was not in the terms the member agreed to? What is the highest fair amount? Is VAT due?]
- [May goods be kept from a member who does not pay the fee?]

## Getting rid of the goods (not built)

- Draft: "If you have not collected [90] days after the last day, and we have written to you [3] times, we may sell or give away the
  goods. We return what is left of your payment after [our costs]."
- [Is this allowed under Nigerian law on uncollected goods, and what notice period and wording does it need?]
- [Who owns the goods after payment and before pickup, and who carries the loss if they spoil or are damaged?]
- [Must the member get a refund, in full or less costs? Does the processing fee come back?]
- [What proof must be kept, and for how long? Today: the dates, the staff notes and each decision, in the audit log.]

# Disputes: how AskAlert decides (Phase 17, live once migration 440 is applied)

What the product does now: either side can report a problem on a booking. The vendor's money that has not been sent is paused. Staff
choose one of six results, both sides read the result and the reason, and each side can appeal once.

- Results shown to both sides: full refund, part refund, shared and the job ends, vendor paid, the work done again on a new date, closed with no change.
- Draft for the terms: "If you report a problem, AskAlert reads what both sides send and decides. The decision can be a full or part
  refund, payment to the vendor, a new date for the work, or no change. You have [7] days to appeal once. A different person reads it."
- Draft on fees: "A refund returns what you paid for the job. [The payment processing fee is not returned.]"
- [Can AskAlert's decision be final between the two sides, or only a recommendation until they agree or a court decides?]
- [Is [48] hours for the vendor to answer, and [5] days for photos and notes, fair notice?]
- [What happens when the vendor was already paid: can AskAlert take a refund from the vendor's later payouts, and with what notice?]
- [How long are the photos, notes and decisions kept, and who can ask for a copy?]

# Ratings and reviews (Phase 17, live once migration 441 is applied)

What the product does now: after a finished, paid booking the buyer can give 1 to 5 stars, quick words and a short text. They can change
it for 7 days. The vendor can answer once. Staff can hide a review with a reason; a hidden one does not count in the average.

- Shown on every review: "Verified buyer". Shown under fewer than 3 ratings: "New on AskAlert", with the stars and the count.
- Draft for the terms: "Reviews come from people who paid for and received a job on AskAlert. We may hide a review that is abusive, false,
  or shows private details. We do not hide a review because it is low, and we do not take payment to change reviews."
- [Can a vendor ask for a review to be taken down, on what grounds, and how fast must we answer?]
- [Who is responsible for a false or harmful review: the buyer who wrote it, AskAlert, or both?]
- [How long are reviews kept after a buyer or a vendor closes their account?]

# Work photos (Phase 17, live once migration 442 is applied)

What the product does now: an approved vendor adds photos of past work. Each is checked before signed-in buyers can see it. The vendor
can hide or delete one, staff can remove one with a reason, and all are removed when the account is deleted.

- Shown to the vendor today: "Use only photos of your own work. Leave out faces, phone numbers and house numbers."
- Draft for the vendor terms: "You confirm that the photos show your own work, that you may use them, and that anyone who can be recognised,
  and the owner of any private home shown, has agreed. You let AskAlert show them to buyers on AskAlert until you delete them."
- [Is a tick box needed when the vendor uploads, or is the line in the terms enough?]
- [May AskAlert use the photos in adverts or on public pages? Today it does not.]
- [What must we do, and how fast, when someone says a photo is theirs or shows their home?]

# Paying the vendor in parts (Phase 17, OFF until this wording is approved)

What the product does when the switch is on: the buyer pays the whole price once. The vendor is paid in 2 to 5 parts, each after a
moment that both sides saw before the invoice (work starts, the buyer agrees a part is ready, the job is done, some days later).

- Buyer reads and ticks: "You pay once, now. AskAlert then pays the vendor in parts as the work moves on."
- Buyer is told: "When the vendor says a part is ready, you have [3] days to answer. After that it can count as agreed."
- Vendor sees, before sending a price: every part, its transfer fee, and what one payment at the end would cost.
- After a refund in full: only the money not yet sent to the vendor goes back by itself. [Is that fair notice to a buyer who paid in full?]
- [Does keeping part of a buyer's payment until work is done make AskAlert a payment service that needs a licence from the CBN, or a
  licensed partner?] Do not turn the switch on before this is answered.
- [May silence count as the buyer's agreement, and after how many days?]
- [What happens to parts not yet paid when the vendor is suspended, closes their account or is insolvent?]
- [Who bears the transfer fee of each part, and must the total be shown again when the parts change?]

# WhatsApp usernames and user IDs (Phase 17, live once migration 445 is applied; sending to them is OFF)

What the product does: a person whose WhatsApp hides their number reaches us with a user ID that WhatsApp makes for our business. We keep
a one-way hash of it to recognise them, and an encrypted copy so that we can reply. We do not keep the username. Staff see only
"WhatsApp: username account". If they never make an account, it is deleted after 90 days, as a number is; a STOP is kept as a hash.

- Draft for the privacy notice: "If your WhatsApp hides your number, WhatsApp gives us a code for your account instead. We use it only to
  recognise you, to reply to you and to respect STOP."
- [Is this code personal data under the NDPA, and does the notice above cover it?]
- [May the hash of a STOP be kept with no end date?]
- [When a person links a username account and we later receive their number, may we join the two without asking? Today we do, unless
  each belongs to a different account.]

# New request in the app: draft, photos and voice

- [An unfinished request is kept on our server for 14 days so the person can carry on. It can hold their address and budget. Only they
  can read it. The Privacy Policy should say so.]
- [Photos added to a request are checked, then shown to the vendors we ask. Draft shown to the person: "We check each photo before
  vendors see it."]
- [A voice note is turned into words by a speech service and the recording is deleted. Name the provider and the country. Draft shown
  to the person: "We write down what you say. The recording is deleted."]

# Support

- [Support messages, photos and our staff's private notes about them are kept with the account. How long, and whether private notes are
  given to a person who asks for a copy of their data.]
- [Finance staff can read support messages about payments. The Privacy Policy's list of who sees what should say so.]
- [Reply times (8 hours for the first answer, 24 for the next) are internal targets. Nothing in the app promises them. Tell us before
  they are shown to people.]

# Invites and rewards (Phase 16, both Plug switches are OFF)

What the product does: a person shares a code. A new person who joins with it is counted as their friend. Rewards are AskAlert credit,
money off a plan or a free plan month. They cannot be turned into money.

- [An opened invite link sets one cookie, `aa_invite`, for 30 days. It has a random ID and no name, number or code, and scripts cannot
  read it. Does it need a line in the cookie notice, or consent before it is set? Draft: "If you open a friend's invite, we remember it
  in this browser for 30 days so that it counts when you sign up."]
- [We keep a one-way hash of each verified WhatsApp number or user ID with no end date, also after the account is deleted, so that one
  number cannot be brought in twice. Is that allowed under the NDPA, and for how long?]
- [Rewards end after a set time, and are taken back when the friend's job is refunded or lost in a dispute. Credit already spent is
  never charged. Reward terms are needed before the switch goes on.]
- [Order of reward credit, for the reward terms. Draft: "We use reward credit before credit you bought. The oldest reward is used first; if two came at the same moment, the one from the lower step is used first. Rewards are taken back in the same order."]
- [A friend's first name is shown to the person who invited them only if the friend turned that on.]
- [While invites are on, we keep a one-way mark of the card behind each payment, made from its first six and last four digits and its end
  date. It is used only to see whether a person and the friend they brought pay with the same card. The digits are not kept. We also
  compare bank account, address and checked identity between the two.]
- [REQUIRED BEFORE PLUG GOES ON. The Privacy Policy must contain this sentence, or your corrected version of it. The admin app keeps
  Plug locked until a super admin records that it is published. Draft: "When you pay with a card while our invite programme is on, we
  turn the first six digits, the last four digits and the expiry date of the card into a one-way code. We use it only to spot people who
  invite themselves to earn rewards, by checking whether an inviter and the friend they invited pay with the same card. The code cannot
  be turned back into your card details, we do not keep those digits for this purpose, and we show the code to nobody. We delete it
  automatically after 180 days, or earlier when your account is deleted. You can ask us to delete it sooner."
  If the number of days is changed in Admin, the sentence must be changed too. Please also say which lawful basis under the NDPA applies.]
- ["Book me on AskAlert": a vendor sends a link to customers they already have. The customer's request then goes to that vendor only.]

# Prize Draw (Phase 16, the switch is OFF and stays locked until your answer is recorded in the admin app)

What the product does: a person gets one ticket for every 5 friends who joined and finished a paid job. One ticket is drawn for one prize:
an item, a voucher or money. Nobody pays to enter.

- [Is this allowed, and does it need a permit, for example from the National Lottery Regulatory Commission or the advertising regulator?]
- [Is a route needed for people who bring no friends? One is built and off for each draw. Its words: "Use my free entry". It gives one
  ticket to one person in one draw, with the same checks: a verified number, 18 or older, not staff.]
- [The words people tick before their first ticket: "I am 18 or older and have read the terms". We keep the tick, the time and the
  version of the terms, and no date of birth. Is the tick enough?]
- [The terms text. Each draw has its own and shows "DRAFT FOR LAWYER" until your answer is recorded. It must cover who may enter, how
  tickets are earned and removed, how the draw works, one winner, the 7 days to confirm, no exchange for money unless stated, who runs it
  and how to reach us, our right to cancel, and the free entry if it is on.]

# WhatsApp window (built, switched off: `window_prompt_enabled`)

The app shows how long a person's 24-hour WhatsApp window is open and asks them to send "Hi" when it is closed.

- [We keep, for each account: when a person tapped "Not now" or the WhatsApp button, and whether they asked not to be reminded. Staff see
  numbers per day only. Does the Privacy Policy need a sentence for this, and for how long may we keep it? Nothing deletes it by itself yet.]
- [Is asking someone to write to us again a service message, or marketing under the NDPA? It shows only in the app, only when they have
  something open with us, and they can turn it off.]

# Google Places (built, switched off: `places_autocomplete_enabled`, `places_check_enabled`, `places_research_enabled`)

- [The rule we follow: nothing from Google is kept except its id for the place. Staff see names, addresses and phone numbers on the screen only.
  Is that enough under Google's terms (section 3.2.3) and the NDPA?]
- [The words "Google Maps" stand in the same box as anything from Google, with the name of the provider when Google gives one. Is the wording right?]
- [The notice to vendors at sign-up: "Not required. We send what you type here to Google to search for you." Is it enough, and does the Privacy Policy
  need Google in its list of companies that receive data? We have not changed the published page.]
- [Staff may call a business whose number Google showed them. We keep a number only when the business itself gave it to us. Is a first call allowed?]

---

# Recruiter rewards (Prompt D, Part 5)

Not published. The switch `recruiter_rewards_enabled` cannot be turned on until a super admin saves approved terms in
Admin, Finding vendors, Recruiters. Draft wording for a lawyer:

> 1. **What this is.** You may invite people to offer their services on AskAlert with your own link. You are not our employee, agent or
>    partner. You must not say that you speak for AskAlert.
> 2. **When you earn.** You earn one reward for each vendor who signs up with your link, whose account we approve, and who finishes a
>    first paid job on AskAlert of at least ₦[5,000]. The amount for each category is shown on your page when the job is finished.
> 3. **When we pay.** We pay after the warranty time of that job has passed (at least [7] days). If the job is refunded, if a dispute is
>    decided against the vendor, or if we find fraud before then, there is no reward.
> 4. **Limits.** There is a monthly limit for each person and a budget for the programme. We may pause or end the programme. Rewards
>    that you already earned are still paid.
> 5. **What is not allowed.** You may not invite yourself, a second account of a vendor who is already on AskAlert, or anyone without
>    their agreement. You may not send bulk messages, buy adverts in AskAlert's name, or promise a vendor work or income.
> 6. **One level.** You earn only for vendors who used your own link. You earn nothing from people they invite, and nothing from later jobs.
> 7. **Payment and tax.** We pay to a bank account in your own name that has passed our checks. We may take out withholding tax and pay
>    it to the tax authority. You are responsible for any other tax you owe.
> 8. **Your information.** We compare your bank account, device, phone number and address with those of the people you invite, only to find
>    fraud. You see counts, states and amounts. You do not see the names or details of the vendors you invite.

To decide or confirm:

- [Whether these rewards need withholding tax, at what rate, and what certificate the person gets. The setting is 0 now. Accountant.]
- [Whether a paid recruiter needs a registration or a written contract. Lawyer.]
- [Whether the fraud checks in 8 need a line in the privacy notice. Lawyer.]
- [How long reward records are kept. They are money records, so they are not deleted today.]

## User ID and membership ID (migration 516)

For the privacy notice. Not published. The owner or a lawyer decides:

> **Your AskAlert ID.** Every account has a short ID, for example AK-7H3-Q9M. An Ivy Club member also has a membership ID, for example
> IVY-4K7Q2. You can give this ID to our support team so they find your account quickly. The ID is not a secret and it is not a login:
> nobody can sign in with it, and we never use it to check who you are. You and our staff can see it. The people you chat with, buy from
> or sell to cannot.

To decide or confirm:

- [After an account is deleted, we keep its ID and the internal account number it belonged to, without a name or contact details, so the ID is never given to somebody else. Lawyer: is a line about this needed in the part about deletion?]

# WhatsApp Channel: questions for the lawyer

Nothing on the published pages has changed. The Channel is off until a super admin turns it on.

- (a) The Channel is a Meta service with its own terms. Following it is voluntary and separate from an AskAlert account. Is one sentence that says so needed where we invite people?
- (b) AskAlert does not see which followers have an account and cannot link them. How may we say this? [First confirm in the WhatsApp app what an admin can see of a follower.]
- (c) When someone opens `askalert.com/channel`, we add one to a count for that day and the place the link was on (for example "website" or "flyer"). We keep no user ID, IP address or device data in that count. Is that enough, and does it need a line anywhere?
  Also: for a signed-in person we keep that the invitation was shown on WhatsApp or closed on the home screen, with the date, so it is not repeated.
- (d) We want to post how many people asked for each kind of service, never a count below five, and nothing when there are fewer than 20 in total. Is that acceptable as anonymous information?
- (e) Should the Privacy page have one line about the Channel link?
- (f) Do posts that name a vendor need a line that says so, for example that the vendor pays AskAlert a commission?
- (g) Ivy Club, the Prize Draw, paying in parts, dollar prices and savings are not mentioned in the Channel until the wording for each is approved. Please confirm, and say which come first.

# The new Plug Track and Prize Draw pages (migrations 534 and 535)

**Plug Track. These lines are on the page. Each one is true under the rules in the app today. Please confirm the wording.**

- "You earn credit when a friend joins and uses AskAlert."
- "Credit is not cash and expires on the date shown"
- "A friend counts 7 days after they verify their number. A friend who joins as a vendor also needs an approved account." (the number comes from the setting)
- "You have 90 days to use it from the day you get it. The last day shows on this page." (the number comes from the setting)
- "A reward is taken back if a friend's job is refunded or does not count. Credit you have already spent is not charged."
- "Your old code, your old link and your old QR stop working at once. Friends who already joined still count."
- The words people share, which a super admin can change: "Join me on AskAlert to find trusted vendors in Lekki and get quotes fast. Use my code {code} or this link: {link}".
  [Are "trusted" and "fast" claims we may put in a person's own message?]

Left out: "Your friend gets a smoother start". A friend who joins with a code gets nothing extra today, so it is not true.

**Prize Draw. The switch is off. These lines are on the page and are true under the rules in the app today.**

- "1 ticket for every 5 friends who join and finish a first paid job of at least ₦X" (the numbers come from each draw)
- "I am 18 or older and have read the rules"
- "You cannot take part in this draw. You need a checked WhatsApp number, and AskAlert staff cannot take part."
- "Staff cannot change a ticket, the public number or the winner. The ticket is worked out from numbers we publish, and anyone can check it."
- "Claim it by <date>. After that it goes to the next ticket."
- "Your details are private. They are used only to give you this prize, and removed 30 days after."
- "You won", "Better luck next time"

**Placeholders. Nothing about these is on the page. Please write them, or say that they are not needed.**

- [Who may enter: which country or state, and any other limit besides 18 or older and not staff]
- [Whether a purchase is needed, and how a person can enter without one. A free entry is built and off for each draw]
- [The chance of winning, and whether we must show how many tickets there are. The old card said "You have 3 tickets of 212". The new page shows only the person's own tickets]
- [Tax on a prize, and who pays it]
- [Whether the prize can be exchanged for money or something else]
- [How and when we announce who won. Today: a first name on the public results page, only when the person ticked the box]
- [Any permit number or regulator we must name]

# Late payments (migration 536)

A buyer sees these lines when money comes in after its invoice closed. They are in the app. Please confirm them.

- Notice title: "Your payment came in late"
- Notice (app, push and email): "₦X for PAY-2026-000000 came in after that invoice closed. We received it and will return it."
- On the invoice: "₦X came in after this invoice closed. We received it and will return it."
- On the invoice, after staff recorded the refund: "₦X came in after this invoice closed. We have returned it."
- When the buyer tries to make a new invoice: "Your payment came in after this invoice closed. We received it and will return it."

We name no time on purpose.

- [Must we name a time, or a way to reach us, when we keep money that does not belong to any invoice?]
- [Flutterwave can keep its fee on a refund. We return the full amount the buyer paid. Please confirm.]
- [Do the published Terms need a line about money that comes in after an invoice closed?] Nothing on the published pages has changed.

# Round 7: restrictions, suspensions and bans (migration 538)

The switch `account_enforcement` is off. Nothing is blocked and nobody is told anything until it is on.

**On the screens and in messages today. Please confirm them.**

- "Your account is suspended", "Your account is closed", with "Reason: <reason>" and "Until <date>" or "There is no end date."
- "You cannot use AskAlert for now. Open bookings and refunds are looked after by our team, and nothing you are owed is lost."
- "This feature is paused on your account until <date>."
- "We will tell you the result here and by email."
- On WhatsApp, once for each decision: "Your AskAlert account is suspended until <date>, so this message was not passed on. To ask us to look again, sign in to AskAlert in the app."

**Needed before the switch goes on.**

- [A line in the Terms that says when we may restrict, suspend or close an account, and that a person can appeal]
- [How long we take to answer an appeal. We name no time today]
- [What we must tell a person when we close an account: is the short reason enough?]
- [A vendor's payouts wait while the account is stopped. Say so in the vendor terms, with how long at most and who decides]
- [Privacy: we keep the history of these actions, the words of an appeal and up to three photos sent with it. Say what for and for how long. Nothing deletes them by itself today]


# Round 7: trust signals (migration 539)

The switches `trust_enabled`, `trust_enforce` and `trust_auto_suspend` are off. Nothing is collected until the first one is on.

**What would be collected**, at sign-up, sign-in, a failed sign-in, a WhatsApp number check, a payment, a bank account change, a Plug invitation or reward, a Prize Draw ticket and a payout. Never on every page view:

- a random device ID that our own page makes and keeps in the browser, stored as a salted hash
- the IP address, kept as it is for 30 days (a setting), then only a salted hash and the network part for 12 months (a setting)
- browser name, system, language, time zone and a rough screen size (small, medium or large), and the country
- a salted hash of a vendor's bank account number, only to see one account used by several people

No outside fingerprinting service, and no canvas, audio or font reading.

**Needed before `trust_enabled` goes on.**

- [A paragraph in the Privacy page: what we collect, why (to stop fraud and misuse), how long, and who sees it]
- [Our legal ground for it under the Nigeria Data Protection Act, and whether an assessment is needed]
- [Whether a person who asks for their data gets these signals too]

**Needed before `trust_enforce` goes on.**

- [A line in the Plug Track and Prize Draw terms: a reward or a ticket can wait while we check an account. On the screen today: "Your rewards are under review. We are checking a few details on your account. Nothing is lost: what you earned opens when the review ends."]
- [How long such a review may take at most. The Prize Draw list waits three days for staff, then it is made without the people who are still under review]
- [Whether an automatic suspension (`trust_auto_suspend`) needs its own notice and a person's right to have staff look at it. Staff see every one today, and the person can appeal]


# Round 7: announcements (migration 540)

The switches `announcements_enabled` and `announcements_whatsapp_promo` are off.

**New consent on the screen.** Notification settings has "Offers and news" with one switch for WhatsApp and one for email. Both are off until the person turns them on. A person who ticked the marketing box at sign-up counts as a yes for email only. The words shown today: "Offers, tips and news from AskAlert. Off until you turn it on, and the same in buyer and vendor mode. Notices about your account, or when the service is down, are separate."

**Needed before `announcements_whatsapp_promo` goes on.**

- [Is the switch and its words enough consent for offers on WhatsApp under the Nigeria Data Protection Act and the NCC rules, and must it be asked again after some time?]
- [Is the box at sign-up enough consent for offers by email?]
- [What counts as an offer, and what is a service notice. We treat downtime, a security matter and a change of policy as a service notice, and everything else as an offer]
- [A line in the Privacy page: we count how many people saw, opened or closed an announcement, and keep for each person the last 60 announcements they saw]

Every offer on WhatsApp ends with: "Reply STOP to stop these messages." STOP stops every WhatsApp message, as today.


# Round 7: emails written by staff (migration 541)

The switch `admin_mail_enabled` is off. Two kinds of email:

- **Account message**: support answers, security, an account review. Only to people who have an account. No unsubscribe link. The last line is: "You get this because you have an AskAlert account. Reply to this email to reach our support team."
- **Offers and news**: only to people who accept them. It has an unsubscribe link and the one-click header that Gmail and Yahoo ask for. The last line is: "You get this because you accept offers and news from AskAlert."

**Needed before the switch goes on.**

- [What may go in an account message. The screen warns staff never to put an offer in it]
- [The company address for the footer, and whether the RC number must be there. The footer says "AskAlert Technologies Limited" and the address box in the settings is empty]
- [A line in the Privacy page: staff can write to a person by email, we keep a copy of the exact words in the audit log, and the list of who got what for 12 months (a setting, 3 to 24 months: the Privacy page must follow a change)]


# Round 7: blog (migration 542)

The switch `blog_enabled` is off. Posts are on the public site and in both apps.

**Needed before the switch goes on.**

- [A written yes from any vendor or buyer whose name, business, photo or story is in a post, and how they can ask us to take it down]
- [Whether a staff member's real name may be the writer's name on a post, or a pen name must be used]
- [A line in the Privacy page: we count how many times a post is read each day, as one number for everyone, with no cookie. For people with an account we keep only the time they last opened the blog, to show or hide the dot]
- [Whether a post about prices, savings or the Prize Draw needs the same check as an advert]

Posts pass the same wording check as other text: words about escrow, holding or protecting money are refused when saving for publication.

# Ivy Club Export needs a vendor plan (H16b)

Nothing applies while Export is closed. The published Terms and Privacy pages were not changed.

- The vendor page says: "Export needs an active vendor plan" and "Sending your details is free. When Export opens, joining it will need an active vendor plan." May we say this before Export has terms?
- When a plan ends, the vendor's Export products are hidden and come back on renewal. The notice says: "Your Export products are hidden when it ends." and "Renew to show your Export products again." Must the plan terms say this?
- A plan that staff gave without payment does not count today. The page says: "AskAlert gave you the ... plan. Export needs a plan that was paid for."

# Public Export and Import pages, and Export on the buyer home screen (H17)

All four switches are off. The published Terms and Privacy pages were not changed.

Wording on the pages that a lawyer should read first:

- "Group shipments at one price for every member." and "Buy together at one price per unit." Is "one price" right when a shipment has sizes with their own prices?
- The claims that were here ("ready for the world", "producers you can trust", "Pay less per unit") were taken out. See the next part.
- "When it fills, you pay in the app". In the app, payment opens when enough units are wanted, and some shipments can still be cancelled after that.
- "Track it and collect with your pickup code".
- "Prices, orders and payment happen inside the AskAlert app, never on this page."
- "Registering is free. Joining Export when it opens needs an active vendor plan."
- "We will tell you in the app when Export opens." We keep the account and the date of that wish. Should the Privacy page say so?

Left out on purpose, because nothing public supports them yet:

- what happens to the money when a shipment does not fill, is late or is cancelled (said only inside the app, before paying)
- customs, duties, shipping to any country, and delivery times to buyers abroad
- quality, grading, certification, origin certificates or any guarantee
- any price for an Export product, and any saving or price comparison for an Import shipment
- who the producer or supplier is

## Claims found in Ivy Club, Export and Import texts (H18)

Searched for: trust, safe, best, cheaper, saving, guaranteed, verified, fast, quality, lowest, genuine, insider, discount.

| Where | Text | What was done |
|---|---|---|
| Export page, first line | "Nigerian products, ready for the world" | Now "Nigerian products in bulk" |
| Export page, second line | "Bulk goods from producers you can trust." | Now "Bulk goods from Nigerian producers." |
| Import page, first line | "Buy together. Pay less per unit." | Now "Buy together at one price per unit." |
| Homepage, Export card | "Nigerian products for buyers abroad." It suggests that we deliver abroad | Now "Nigerian products in bulk." |
| Export card and joining page in the app | "Verified Nigerian suppliers and producers will list goods in bulk" | Now "Nigerian suppliers and producers will list goods in bulk" (migration 552), unless staff had changed the text |
| A shipment or product | "₦X less than (a shop), checked on (a date)" | Kept. It shows only with the switch club_savings_claims on and a recent price comparison on file |
| Order limits for a business | "Checked" and "Waiting to be checked" | Kept. It is the state of a real check by staff, shown to that member only |
| Words that staff type for a product | Anything | The server already refuses shop-price and percent-off claims. It does not refuse "trusted", "best" or "guaranteed": staff must watch for these |

The general homepage says "Verified vendors". That is about vendors on AskAlert, not Ivy Club, and was not changed.

## Changes after approval (H18)

- We now keep the old and the new legal name, business name, address and RC number when an approved vendor changes them, with who looked at it. They go when the vendor profile is deleted. Should the Privacy page say so?

# The new public website (H22)

The published Terms and Privacy pages were not changed. Only their share picture and search settings were.

Claims on the site that nobody has confirmed yet. Each needs a yes, or new words, before the deploy:

| Where | Text | Why it needs a check |
|---|---|---|
| Hero, trust card | "Live in Lagos" | Every open category still says "Request it, we will confirm" |
| Hero, trust card | "Verified vendors", "Verified vendors only", "Verified vendors reply" | Staff approve a vendor before it gets leads, but outreach can also reach businesses that are not approved yet |
| Trust card | "You choose payout timing" | It shows while `public_staged_wording_enabled` is on, which it is on the live site. The switch that really pays in two parts (`staged_payout`) is separate and off by default |
| Payments section | The slider and "choose when the vendor gets the rest" | The same |
| Trust card | "Private until payment" | Terms 7.2 says contact details are normally shared only after a booking is confirmed |
| Payments section | "You pay once" | Terms 6.1 says that when you pay in stages, "each stage is a separate payment you initiate" |
| Questions, How it works | "AskAlert is not a bank" | True as far as we know; a lawyer should approve the sentence |
| Sign-in slides, only while the staged wording is on | "Hold more back until you confirm the job" | Older approved wording, left as it was. Terms 6.1 says AskAlert does not hold customer funds |
| Get the app | "Coming soon" under Google Play and App Store | Keep it only while the apps are really planned |
| Ivy Club on the homepage | "Buy together. Sell in bulk." | New heading, same meaning as the lines already listed under H17 |

The newsletter (switch `newsletter_enabled`, off):

- We keep the email address, where on the site it was typed, and the dates of joining, confirming and leaving. Should the Privacy page say so before the switch goes on?
- The consent line is "We email rarely. Unsubscribe in one tap." A person is added only after pressing the button behind the link in the first email.
- Each email must carry the company name and a postal address. The switch refuses to go on without an address.

## Google Analytics on the public pages (H24, switch `site_analytics_enabled`, OFF)

- The code refuses every kind of browser storage before Google's script starts, so no analytics cookie is set. Google still receives the page address, the browser type and, for a moment, the visitor's IP address.
- Before it is turned on, the lawyer should say whether the Privacy Policy must name Google as a service that receives this, and whether visitors must be asked first under the Nigeria Data Protection Act.

## The security log and staff profiles (H25, switches `security_monitor_enabled` and `security_auto_block_enabled`, both OFF)

- While the log is on, we keep internet (IP) addresses, a scrambled device number, the time and what was tried, for 90 days (`security_keep_days`). Then they are deleted. Short counting marks go sooner. An IP address is personal data.
- A block by staff keeps the blocked address, device, account or scrambled phone number, with the reason, for as long as the block is in the list.
- Should the Privacy page say that we keep IP addresses and device details for 90 days to protect accounts, and that we may block an address or account for safety? Please approve the words before the switch goes on.
- A blocked person reads: "We cannot sign you in right now. If this looks wrong, write to us on the Contact page." Is that enough notice, and is a way to ask for a review needed?
- Staff photos are public files: anyone with the address of the picture can open it. Buyers and vendors see them beside replies.
