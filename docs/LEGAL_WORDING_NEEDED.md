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

- [How long chat photos are kept: 30 days, longer while a claim is open. Clearing is switched off until the Privacy
  notice says this.]
- Assistant photo reading is **not built**. Before it can be: [the consent text a person accepts before the first
  reading, and the name and location of the AI provider the photo is sent to].
