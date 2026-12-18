# WhatsApp guide source (generated from the code)

This is the raw material for the buyer and vendor user guides. It is a list of what the code does, not a guide. Every
entry has a file and line. Lines are for the commit that added this file; if code moves, re-run the greps in the last
section. `PJ` means `packages/whatsapp-inbound/src/process-job.ts`. `KW` means `packages/whatsapp-inbound/src/keywords.ts`.
`M89` means `supabase/migrations/20261211000089_whatsapp_active_chat.sql`.

## 1. Limits

| Limit | Value | Where |
|---|---|---|
| Active chat | A typed message goes to the chat whose other side wrote last, while that message is under **72 hours** old. After that the sender is told there is nothing to reply to. | M89:260-263 |
| Which-chat rule | Asks "Which chat is this for?" only when two or more chats have a delivered message within **30 minutes** (1800 s) of each other. | M89:282 |
| Held text | The text waiting for the "Which chat" answer is kept **10 minutes**. | PJ:481 (`CHAT_PICK_HOLD_MINUTES`) |
| Draft expiry | A request draft not touched for **24 hours** is dropped (either clock: the stored draft time or the row time). | PJ:1932 |
| Draft storage | Draft row lives 7 days. | PJ:1889, 1910, 1952 |
| Rate limit | **20 messages per minute** per number, per-minute bucket. Set by `WHATSAPP_INBOUND_RATE_PER_MINUTE`. One notice, then silence with a recorded outcome. | `supabase/functions/process-jobs/index.ts:217`, PJ:682-716 |
| Customer-care window | A free-form WhatsApp message can be sent only within 24 hours of the person's last message. Otherwise the message is saved in the app. | `packages/channels/src/whatsapp/outbox-worker.ts:176-210` |
| Stale typed step | Bank, booking, quote, assist-edit and lead-pick steps stop holding typed text once a counterpart message has arrived and the step is over 10 minutes old. | PJ:483, `whatsapp_flow_yields` (M89:427) |
| Team hold | A chat held by the team stays held until `start`, `menu`, `restart` or a desk handback. (Changed in follow-up 4: also ends after 12 hours with no desk activity.) | PJ:1481-1505 |
| Vendor Free plan | 60 chat messages, 20 lead alerts a month. WhatsApp replies typed inside the open window are not counted (M89 section 9). | `20260389000003_plans_credits_metering_p97_engines.sql:190` |

## 2. Keywords

Whole message only, any case, spaces trimmed (`detectCommandKeyword`, KW:11-40).

| Word | Who | What it does | Code | In user-facing copy? |
|---|---|---|---|---|
| `menu` | both | Main options. Also hands a team-held chat back to the assistant and clears a waiting Reply or which-chat step. | PJ:1501, PJ:1655 | Yes (`FALLBACK_COPY`, `HUMAN_WAIT_COPY`, `VENDOR_NOT_SENT_COPY`, `menuBody`) |
| `restart` | both | Starts a new request; also hands a team-held chat back. | PJ:1501, PJ:1887 | Yes (help text) |
| `help` | both | Sends `helpBody()`. | PJ:939, KW:50 | Yes (help text, menu text) |
| `human`, `agent`, `support` | both | Holds the chat for the team, notifies the desk, answers `humanAckBody()`. Same as the first-contact "Talk to a person" button. | KW:36, PJ:1481 | `human` yes; **`agent` and `support` are in no copy** |
| `start`, `subscribe` | both | Opts the number back in; also clears a team hold. | PJ:883 | `start` yes (human ack); **`subscribe` in no copy** |
| `stop`, `unsubscribe` | both | Opts the number out. | PJ:870 | `stop` yes (help text); **`unsubscribe` in no copy** |
| `cancel` | both | Cancels an open request draft. | PJ:1908 | Yes (help text, draft prompt) |
| `continue` | buyer with a draft at its last step | Resumes the draft. | PJ:1941 | Yes (`DRAFT_OPEN_COPY`) |
| `submit` | buyer with a draft | Sends the request. | `packages/conversation/src/machine.ts:511` | Yes (button) |
| `confirm` | buyer with a draft | Same as Submit. Accepted typed at the last step. | PJ:1962 | **In no copy** |
| `edit` | buyer with a draft | Goes back to change the details. | machine.ts:547, PJ:2039-2041 | Yes (error copy) |
| `VERIFY AA-XXXXXX` | both | Links the number to an account. Tolerates case, spaces and a missing hyphen. | KW:76 | Yes (app screen) |
| `add bank` | vendor | Starts the payout account step on WhatsApp. | `bank-inbound.ts:153-168` | Yes (bank copy) |

## 3. Buttons

| Button id | Title | Who | What it does | Code |
|---|---|---|---|---|
| `relay:reply:<conversation>` | Reply | both | The next typed message goes to that chat. Always wins over any other rule. | PJ:478, PJ:1170-1195 |
| `relay:pick:<conversation>` | chat name | both | Answers "Which chat is this for?" and sends the held text there. | PJ:479, PJ:1199-1210 |
| `lead:ask[:<lead>]` | Ask | vendor | Asks for a question to the buyer, then sends it. | PJ:1229, `ask-relay.ts:62` |
| `lead:quote[:<lead>]` | Quote | vendor | Asks for the quote. | PJ:1214, `ask-relay.ts:86` |
| `lead:decline[:<lead>]` | Decline | vendor | Declines the lead. | PJ:1214-1226 |
| `lead:rate_card[:<lead>]` | Rate card | vendor | Sends the rate card. | `ask-relay.ts:86` |
| `lead:pick:<lead>` | lead name | vendor | Answers "Which lead is this about?". | PJ:1262, `ask-relay.ts:74` |
| `bf:ask:<request>:<quote>` | Ask | buyer | Starts a question to that vendor. | PJ:1141, `buyer-milestones.ts:310` |
| `bf:choose:<request>:<1-3>` | Choose | buyer | Books option 1, 2 or 3. | PJ:1046, `buyer-milestones.ts:301` |
| `assist:send / edit / skip:<id>` | Send, Edit, Skip | vendor | Approves, edits or skips an assistant-drafted reply. | PJ:1090, `buyer-milestones.ts:322` |
| `bank:yes:<check>` and no | Yes, it is mine / Send for review | vendor | Confirms the payout account name. | `bank-inbound.ts:200` |
| `fc:make_request` | Make a request | new number | Starts a request. | `first-contact.ts:131`, PJ:1794 |
| `fc:vendor` | I am a vendor | new number | Starts vendor intake. | `first-contact.ts:132`, PJ:1714 |
| `fc:my_requests` | My requests | linked buyer | Links to the requests page. | `first-contact.ts:134`, PJ:1685 |
| `fc:human` | Talk to a person | both | Same as `human`. | `first-contact.ts:133`, PJ:1481 |
| `session:resume` | Continue | buyer with a draft | Resumes a draft. | PJ:1945 |
| `autopilot:*:<request>` | various | buyer | Pause, resume, stop, take over, hand back. | `buyer-milestones.ts:335` |

## 4. Swipe-reply (the message a person swiped to answer)

- A swipe on a relayed message goes to that message's chat. It beats the active chat and the 30-minute question
  (M89:233-255, `contextWamid`; PJ:1523).
- A swipe on a new-lead alert goes to that lead (M89:238-251, PJ:1560-1580). The reply is sent as a question to the buyer.
- A swipe on something else gets no special treatment: the normal rules apply.

## 5. Fixed messages

Copy is exact. "Sent to the buyer for <title> ✓" is built by `sentLine` (PJ:513).

| When | Copy | Code |
|---|---|---|
| A message was sent (buyer to vendor, or vendor to buyer) | `Sent to <vendor business name> for <title> ✓` for a buyer, `Sent to <buyer first name> for <title> ✓` for a vendor. If the name is not known: `Sent to the vendor for …` or `Sent to the buyer for …`. Never a phone number. Adds ` We hid contact details.` when numbers or links were removed. | PJ:513 |
| The other side cannot get WhatsApp now | Adds ` They will see it in the app chat: they cannot get it on WhatsApp right now.` | PJ:504 |
| The message is being checked first | Adds ` It is being checked first.` | PJ:507 |
| Refused (payments or contact details) | `This message can't be sent. Please keep payments and contact details inside AskAlert.` | PJ:533 |
| Chat closed | `That chat is no longer open.` | PJ:493 |
| Plan allowance used up | `Your chat allowance is used up, so this was not sent. Open the AskAlert app to see your plan and how many messages you have left.` | PJ:496 |
| Sending too fast (database) | `You are sending messages too fast. Wait a minute and try again.` | PJ:497 |
| Other failure | `Could not send that. Try again in the app.` | PJ:498 |
| Two chats within 30 minutes | `Which chat is this for?`. Up to 3 chats: the message lists `1. <name>, <request title>` and each button is the name (the request title when two chats share a name). More than 3: a list ("Choose chat") with the name as the row title and the request title as its description. Names: a buyer sees vendor business names; a vendor sees buyer first names. | PJ:1545-1553 |
| The which-chat answer came late | `That question has expired. Send your message again.` | PJ:521 |
| Nothing to reply to (vendor) | `I did not send that to anyone. Tap Reply on a buyer message, or Quote or Ask on a lead. To request a service yourself, send menu.` | PJ:485 |
| Which lead | `Which lead is this about?` | PJ:1455, `ask-relay.ts:116` |
| Ask prompt (vendor) | `Type your question for the buyer. Keep it short — no phone numbers.` | `ask-relay.ts:112` |
| Lead declined | `Declined. We will not ask you about this request again.` / `That request is no longer open.` / `Could not decline it. Try again in the app.` | PJ:1218-1223 |
| Your message did not reach the other side's WhatsApp | `Your message for <title> is saved in the app chat. The <buyer or vendor> cannot get it on WhatsApp right now, so they will see it in the app.` | M89:441-495 |
| Team is handling your chat | `A member of the AskAlert team is handling your support chat, so the assistant is paused. Send menu to go back to the assistant.` | PJ:515 |
| Team takes over (after `human`) | `A person from AskAlert will take over this chat. The bot is paused here. Reply START if you opted out earlier, or wait for our reply.` | KW:63 |
| Team is away | The desk's away message, default `Thanks for messaging AskAlert. Our team is away right now. A team member will reply at {{next_open}}.` | `20260350000001_admin_notifications_p57.sql:116` |
| Unfinished request draft | `You have an unfinished request. Reply Continue, Cancel or Menu.` | PJ:517 |
| Draft date in the past | `That date is in the past. Type Edit and choose today or a later date.` | PJ:2039 |
| Draft missing details | `I still need a few details before I can save this. Type Edit to review.` | PJ:2041 |
| Request could not be saved | `I could not save that request just now. Please try Submit again in a moment, or type Edit to change the details.` | PJ:2032 |
| Free requests used up (linked) | `You've used your Free plan requests for this month. Open AskAlert to upgrade or track open asks: <site>/app/requests/` | PJ:2036, `entitlement-gate.ts:31` |
| Guest free asks used up | `You've used your free WhatsApp asks. Create your account to keep going: <site>/app/` | PJ:2037 |
| Not text | `Please send a text reply, or tap a button.` | PJ:2016 |
| Blocked number | `This number cannot use AskAlert chat right now. Please contact support from the AskAlert app.` (queued; the send gate still skips blocked numbers by design) | PJ:518 |
| Rate limit notice | `You are sending messages too quickly. Please wait a moment, then try again.` | PJ:365 |
| Nothing else answered | `Sorry, I could not handle that message. Send menu to start again.` | PJ:519 |
| System error | `Something went wrong on our side. Your message was not lost. Please try again in a minute.` | PJ:520 |
| Help | `AskAlert WhatsApp commands:` list of MENU, HELP, RESTART, CANCEL, HUMAN, STOP / START | KW:50 |
| Menu | `Choose: start a new request (send what you need), HELP for commands, or HUMAN for a person.` | KW:62 |
| Relayed message, vendor to buyer | `Message from <vendor business name>:` then the text. `Question from <vendor business name>:` only for the Ask flow (Ask button, swipe on a lead alert, in-app ask). Then `Tap Reply, or open the chat:` and a link. | `supabase/migrations/20261211000091_relay_message_labels.sql` (trigger `whatsapp_relay_label_shape`) |
| Relayed message, buyer to vendor | `Message from <buyer first name>:`. `Reply from <buyer first name>:` only when it answers a vendor question. `Question from <buyer first name>:` for a buyer Ask. Then `Open chat:` and a link. | same file |
| Done (booked) / not available | `Done — that quote is booked. Open the app to finish payment.` / `That option is no longer available. Open the app to compare the others.` | PJ:1065 |
| Assist actions | `Sent as AskAlert assistant.` / `Skipped — nothing was sent to the vendor.` / `Sent your edited reply as AskAlert assistant.` | PJ:1115-1117, 1347 |

## 6. Keywords in code that appear in no user-facing copy

- `agent`, `support` (aliases of `human`)
- `subscribe`, `unsubscribe` (aliases of `start`, `stop`)
- `confirm` (typed at the last draft step)

## 7. Re-running the line references

```
grep -n "detectCommandKeyword" packages/whatsapp-inbound/src/*.ts
grep -n "keyword ===" packages/whatsapp-inbound/src/process-job.ts
grep -n "COPY =\|body: '" packages/whatsapp-inbound/src/process-job.ts
```
