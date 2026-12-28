# Ivy Business Club: review before the rebuild (Phase 15B)

Read on 29 December 2026: migrations 360 to 367, the member screens (`/app/club/`, `/vendor/club/`), Admin → Ivy Club, and
scenarios 385, 386, 388, 390 and 393. It was read as code. No browser was opened and no live service was called.

The club is off (`club_enabled`), and its payments are off and locked to the provider's test mode (`club_payments`).

**What is already sound.** Every member function checks who is calling and which side they are on. Tables are closed to the app
and read only through functions. Money is whole kobo. The last places cannot be sold twice. A late payment is refunded through
the ordinary refund queue. Cost and margin are never sent to members.

"Listed" means it was in the task. "New" means this review found it.

## High

| # | Gap today | Listed | Planned fix |
|---|---|---|---|
| H1 | A member's **budget** on a product request is sent to super admin and finance, and the demand figures show the exact price ceiling even when only one member gave it. The rule is that nobody else sees either | New | Stop sending the budget; show a ceiling only when at least three members share the group |
| H2 | The headline shipped with the club says "Group imports at **insider prices**", a price claim with no evidence | New | Neutral headline; price claims only through the evidence-backed field, off by default |
| H3 | Pickup codes come from a predictable random function | New | Codes from the secure generator |
| H4 | A shipment is one card with one picture typed in as a web address. There is no product page, so a member pays without seeing details, options, costs, the hub address or what happens if things go wrong | Listed | Product page with pictures, details and cost lines |
| H5 | Pictures are loaded from any outside web address and are never checked | New | Pictures only from AskAlert's own store, through the scanner and redraw step |
| H6 | A cancelled shipment tells only members who paid, and only as "Refund started". Members who showed interest are never told | Listed | Each status change tells everyone who follows the shipment |
| H7 | "Notify me about new shipments" sends nothing when a new shipment opens. It fires only when payment opens | New | Tell followers when a shipment opens |
| H8 | "Cancel this order" acts on one tap, with no question | New | Ask first |
| H9 | Staff type record IDs, state names and "yes" or "on" into plain text boxes. Changing a product means typing every field again, and a box left empty **erases** what was there | Listed | Sectioned forms filled with the saved values, with choices instead of typing |
| H10 | Staff see raw codes (`batch_locked`) and raw data (`JSON`) | New | Plain messages and a readable record |

## Medium

| # | Gap today | Listed | Planned fix |
|---|---|---|---|
| M1 | Product requests take text only: no pictures, no link, no budget box, and the status is a raw word | Listed | Up to three pictures, a link only staff can open, plain statuses |
| M2 | A failed read shows "Ivy Club is not open yet", which is wrong when the network failed | New | A separate error with Try again |
| M3 | No progress, no countdown, and the closing date has no time | Listed | Progress and time left, from the database |
| M4 | The arrival list shows only finished steps | Listed | All seven steps with dates and state |
| M5 | Claims are always sent as "damaged", even when goods are missing or wrong | New | Ask which one |
| M6 | No reviews, wishlist, share link or options such as size and colour | Listed | Built |
| M7 | Operations staff cannot create or change products or shipments | Listed | They can. The cost sheet and price stay with a super admin (see below) |
| M8 | No publish step for a shipment, no duplicate, no preview, no order filters, no export | Listed | Built |
| M9 | A payment window that has ended stays "open" until a person notices | New | Shown as "Window ended" at the top of the admin list |
| M10 | The Export page is one text-only page | Listed | Product cards and pages, with nothing for sale |

## Low

| # | Gap today | Listed | Planned fix |
|---|---|---|---|
| L1 | Picture boxes have empty alternative text and no fixed size, so the page jumps | New | Alternative text from staff, fixed shape |
| L2 | Tabs in admin are marked as tabs but have no panels or arrow keys | New | Plain pressed buttons |
| L3 | A member can show interest in the demonstration shipment by its ID without being a tester | New | Refused |
| L4 | The state `UNDER_TARGET` exists but nothing sets it | New | Left alone |
| L5 | Nothing happens to goods not collected after 14 days | New | Needs a decision and terms. Not built |

## Choices made for the build

- **Price and cost sheet.** The task lets operations edit shipments, and an earlier rule keeps cost and margin for super admin and
  finance. Operations can create, describe, publish, duplicate and move a shipment. Only a super admin can set or change its cost
  sheet and price.
- **AskAlert's fee.** The cost lines a member sees join the goods and AskAlert's service in one line, and show the VAT on
  AskAlert's fee. The fee itself is not shown as a line, because commission is never shown to members.
- **Exchange rate.** The rate shown is the one the price was worked out with, including the allowance for rate changes, so the
  lines add up.
- **Dollar payments.** The accounts stay in naira. The dollar figure is what the card is charged, worked out once when the order
  is made and stored in whole cents beside the rate and its date.
