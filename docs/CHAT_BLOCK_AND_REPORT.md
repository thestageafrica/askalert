# Block and report in chat

Migrations 436 and 480. Scenarios 508 (block), 509 (WhatsApp words), 510 (staff queue), 512 (bookings are not touched), 562 (no new leads or quotes).

## What a block does

- It is between two people, not one chat. It covers every buyer and vendor chat they have together.
- Stopped: chat messages, photos and voice notes in both directions, messages the assistant writes for the buyer, and every push, in-app notice and
  WhatsApp message a chat message causes. A message still waiting for the morning (quiet hours) is dropped.
- Stopped too, whichever side made the block (migration 480): matching, leads, quotes, changed quotes, choosing a quote and counter offers between the two,
  with every notice they cause in the app, by push, by email and on WhatsApp. Leads already open leave the vendor's list and come back if the block is lifted.
  Each side only sees the ordinary answers ("lead not found", "quote can no longer be chosen"). Staff who try to add the vendor by hand are told there is a block.
- Not touched: existing bookings, payments, refunds, payouts, claims and their notices.
- A message sent before the block stays in the chat.

| Who | What they see |
|---|---|
| The person who was blocked | "This person is not available to chat." Nothing says "blocked". |
| The person who blocked | "You blocked this person." with an Unblock button |
| Someone whose chat staff paused | "Your chat is paused by our team", with the date it ends |

Unblock from the chat menu, from **Settings, Blocked people**, or with the word UNBLOCK on WhatsApp.

## The words on WhatsApp

The word must be the whole message. Capitals do not matter.

| The person sends | On what | Answer |
|---|---|---|
| BLOCK | Swiped on a chat message | "Done. You will not get chat messages from this person any more. Your bookings, payments and refunds continue. Reply UNBLOCK to undo this, or REPORT to tell our team." |
| BLOCK again | The same person | "You have already blocked this person. Reply UNBLOCK to undo this." |
| UNBLOCK | Swiped, or on its own (undoes their last block) | "Done. You and this person can chat again." |
| REPORT | Swiped on a chat message | "Thank you. Our team will look at this chat. The other person is not told. To stop messages from this person, reply BLOCK." |
| BLOCK or REPORT | Not swiped, one open chat | Treated as that chat |
| BLOCK or REPORT | Not swiped, several open chats, or swiped on something that is not a chat message | "Who is this about? Swipe right on a message from that person and reply BLOCK." |
| Any of the three | No chat at all | An ordinary message, as before |
| Too many in a day | | "You have reached the limit for today. Please use Help in the AskAlert app if you need to block someone else." |

When someone writes to a person who blocked them, WhatsApp answers "This person is not available to chat."

**The order of the rules, first to last**

1. BLOCK within the time after a password reset by WhatsApp ("Not you? Reply BLOCK") still freezes the account. If the person swiped a chat message,
   the word is about that chat instead.
2. STOP opts out of everything, also when it is swiped on a chat message. START opts back in.
3. A number AskAlert has blocked gets its one short answer.
4. While staff hold the buyer's support chat, nothing is answered by the bot: BLOCK and REPORT are stored for staff to read, and no block is made.
5. BLOCK, UNBLOCK and REPORT.
6. Everything else: HELP, unfinished steps, chat replies.

The answers follow the pilot modes (`off`, `shadow`, `allowlist`) like every other message.

## Reports

The form is the one in the chat menu and on each message: a reason, and an optional note of up to 280 letters. Contact details in the note are
hidden before it is stored. A report from WhatsApp has the reason "Something else". Every report goes to **Admin, Chat reports** (and an admin alert).
The other side is never told.

Staff with the roles super admin, operations or support can:

- **Warn**: the person gets a fixed notice in the app. The staff note is not shown to them.
- **Pause chat**: the person cannot send chat messages for a number of days. Bookings and payments go on. **Lift** ends it early.
- **Dismiss** or **Resolve**, as before.

Warn, pause and lift need a note and are written to the audit log. Reading messages still needs a reason and is recorded, as before.

When several different people block or report the same person, one "Several people" entry appears in the queue by itself. After staff close it, only
new blocks and reports count. A dismissed report does not count.

## Settings (Admin, Usage costs and limits, Chat)

| Setting | Default |
|---|---|
| People one account can block in a day | 10 |
| Chat reports one person can send in a day | 10 |
| Chat reports one person can send in an hour (already there) | 5 |
| Tell staff when this many different people block or report someone | 3 |
| Blocks and reports count towards that for | 30 days |
| When staff stop a person's chat, it lasts | 7 days |
