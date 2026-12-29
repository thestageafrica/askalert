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
- **OFF: `chat_media_into_whatsapp`** (the picture itself goes to the other person's WhatsApp). [Once there it cannot be taken back or
  deleted by AskAlert. The sender should be told.]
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
- [Goods a member paid for and did not collect within 14 days: what happens to them is not decided and not built.]
