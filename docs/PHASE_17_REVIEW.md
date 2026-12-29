# Phase 17: review before the build

Read on 29 December 2026 from the code, the database functions up to migration 480, and the scenarios. No browser was opened and
no live service was called. "Risk" is what can go wrong for a person or for money if nothing changes.

Build order: C, then D with E and F, then B, A, G and H.

## The findings that matter most

1. **Money can go out twice after a dispute.** A decision to refund part and pay the vendor the rest unfreezes the **whole** payout
   at once. The payout only shrinks when the refund has reached the buyer. The automatic refund job is off, so that can be days,
   and nothing stops a staff member releasing the full payout in between.
2. **A dispute on a finished booking has no real ending.** It is closed through the older "claim" screen, which writes a refund
   row that nothing ever sends, does not check what is left to refund, and does not touch the request, booking, payment or payout.
3. **A second dispute on the same booking does nothing.** The step uses one key per booking, so it is taken for a repeat.
4. **"Staged payout" does not exist as a money feature.** The switch in Admin only changes the words on public pages. Turning it on
   today would advertise something the product cannot do.
5. **A buyer cannot tell matched vendors apart.** There is no vendor page, no work photos, no completed jobs, no review text.
   Someone with one 5-star rating shows "5.0" with no count.
6. **A WhatsApp message without a phone number is dropped**, because every identity needs a number.
7. **The "Get AI tip" button shows fixed sentences, not advice, and uses up the buyer's plan allowance.** The WhatsApp button beside
   it uses an allowance and does nothing.

## Part A: WhatsApp IDs and usernames

| Exists today | Gap | Risk |
|---|---|---|
| The webhook parser requires `from` as a phone number | A message that carries only a business-scoped ID fails to parse | High: the person gets no answer |
| `whatsapp_identities` needs `phone_e164` and `phone_hash`; the number itself is stored because sending needs it | No place for an ID; both columns cannot be empty | High |
| Linking by code, LOGIN, the club join code, STOP, refused contacts and the 90-day deletion | All of them find the person by phone hash | High |
| `WHATSAPP_ALLOWLIST` compares digits only. The same rule is written three times | An ID made of letters and digits could match a number by its digits | Medium |
| The send step always fills `to` with a number | No way to answer an ID-only person | Medium |
| The contact masker covers numbers, links and "@name" next to words such as "IG" | A bare @handle and ID-looking text pass | High: contact before payment |

## Part B: staged payout

What happens now, end to end: the buyer pays the fee or the job price, one ledger group and **one** payout row are written, the
payout waits for the stage of work (visit confirmed, or job confirmed), then finance releases it by hand or by transfer.

| Exists today | Gap | Risk |
|---|---|---|
| `staged_wording_enabled` | Words only. No money behaviour is attached | High if turned on |
| `staged_strategies_enabled` in the provider settings | Named for stages, but it is the switch for bank transfers | Medium: confusing |
| A `staged_fee` payment type, its ledger and its report line | Never reached: creating one is refused. It charges the **buyer** for staging, which is not the design asked for | Low |
| `payouts` has one row per payment, by a unique index | Stages are impossible without changing it. Refunds, fees and receipts read "the" payout of a payment | High to change |
| `buyer_checkout_quote` accepts the quote and creates the payment in one call | The buyer sees the total on the invoice, after the choice is made. A plan has no place to be agreed | High |
| The vendor's payout fee is charged per bank payout | Three stages mean three fees | Medium |

**The payout fee: two options.** (1) A fee for each bank transfer: honest to our cost, but a vendor on three stages pays three
times. (2) One fee for the booking, taken from the first stage, and AskAlert pays the rest: no surprise for the vendor, but it breaks
the rule that the vendor pays the payout fee. **Chosen: the fee stays per payout, and the vendor sees every stage amount and every
fee before the booking starts.** Stage amounts under a minimum are joined to the next stage, so no stage is eaten by its fee.

## Part C: disputes

| Exists today | Gap | Risk |
|---|---|---|
| Buyer, vendor or staff can open one from any live stage. The booking goes to Disputed and waiting payouts freeze | Second dispute on a booking does nothing (finding 3) | High |
| Three decisions: refund in full, refund part, release to vendor | No split with its own words, no "redo the work", no "close without change" | High |
| The booking moves after a decision | **The request does not.** After a full refund it stays "In progress"; after a release it never becomes Completed | High: the bug reported |
| Disputes on finished bookings go to the claim screen | Finding 2 | High: money |
| Partial refund | Finding 1 | High: money |
| Nothing for a booking that sits in Disputed with no open case | It cannot be lifted | High |
| No reopen | A wrong decision cannot be undone | Medium |
| The second approver covers payouts only | A large refund needs one person | Medium |
| One appeal per **booking**, 7 days, fixed in code, and the same person who decided can close it | Should be one per side, a setting, and a different person | Medium |
| Notes pass the contact masker; photos are scanned | No deadline for evidence, no time limit for the vendor to answer | Medium |
| Both sides get "a decision was made" | It does not say what was decided or what happens next | Medium |
| Refund approvals have a target time | The dispute itself has none, and nothing goes to a senior person | Medium |

## Part D: ratings

| Exists today | Gap | Risk |
|---|---|---|
| One rating per booking, 1 to 5, with text that passes the masker | A booking counts as completed even if it was fully refunded | Medium |
| The average shows on a quote, "4.7 rating" | No count, no minimum, so one friend makes a vendor "5.0" | High: misleading |
| Columns for a vendor reply | Nothing writes them | Low |
| | No tags, no edit window, no hiding, no flag for a disputed booking, no list of reviews | Medium |
| Sample quotes with invented ratings in `mock-data.ts` | Only used when no database is connected, but the code is in the live build | Medium |

## Part E: portfolio

Nothing exists. The word is only a file type for vendor checks. The chat photo pipeline (type check, scan, redraw without hidden
data, 1600 and 400 pixel copies, QR and text checks, staff queue) is sound and can be reused. Risk of reusing it wrongly: work photos
are seen before payment, so the strict rules must apply every time, and a signed link must never lead to a sign-up selfie.

## Part F: vendor cards and matching

| Exists today | Gap | Risk |
|---|---|---|
| A quote card per quote, sorted by "recommended", then price | "Recommended" is always false, so it is price order without saying so | Medium |
| A waiting screen with two grey boxes | No count of vendors asked or answered; the page never refreshes itself | High: people leave |
| Compare, as a plain table | No rating count, no jobs done, no photos | Medium |
| Saved vendors page lists and removes | No screen has a button that saves a vendor, so the list is always empty | Medium |
| "Verified" badge | Shown when **any** check passed. It does not say which | High: honesty |
| "Get AI tip" and "WhatsApp" buttons | Finding 7 | High: takes allowance for nothing |
| Vendors cannot see other quotes; the ceiling is not sent to vendors | Sound. The new card and sort must keep it so | |

## Part G: request and booking flow

| Exists today | Gap | Risk |
|---|---|---|
| One question per screen for categories, types, services, details, date, place, budget, help level and review | No search inside the flow, no photo or voice step, no "vendors do not see this" at the budget | Medium |
| The draft is kept in the browser's session storage | It holds what the person typed and the budget, which the rules forbid | High: privacy |
| Submit goes to the request page | No clear moment of success | Low |
| Choosing a quote goes straight to paying | No page that shows the total and the plan before the invoice (see Part B) | High |
| Booking page with stage bar and timeline | Works. Needs the same look | Low |
| Vendor quote form | Works. The vendor cannot see how the buyer sees them | Low |

## Part H: support

| Exists today | Gap | Risk |
|---|---|---|
| Cases for both sides with replies and scanned photos | No unread mark, no search of status, no "waiting for you" state | Medium |
| Tickets can be answered after "resolved", never after "closed" | No reopen button or time limit | Medium |
| Admin inbox, open or all, newest first | No assignee, category or age filter, no internal notes, no ready replies, no timers | High: cases get lost |
| Finance has no access | Finance should see money cases only | Medium |
| WhatsApp support takeover with the earlier fix for stray closing messages | Keep. Add a scenario so it stays fixed | Low |
| No rating after a case | | Low |

## What will not be changed

Rates, the processing fee, VAT, the rounding rule and the vendor-paid payout fee. The refund job stays off. The pilot modes still stop
every WhatsApp message.
