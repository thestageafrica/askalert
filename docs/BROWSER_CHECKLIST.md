# Browser checklist

Run this by hand on the live site after the deploy in `docs/DEPLOY_MANIFEST.md`. Nothing here has been checked in a browser yet.

- **Phone** means a real phone, or Chrome with the phone view at 390 wide.
- **[SWITCH: name]** means the step needs that switch on. It is off after the deploy. Do those steps on the test site, or in a short window with test people only, then turn it off again. Do not turn on a switch that waits for the lawyer only to run this list.
- Use test accounts and your own test payment. Do not photograph real people's details.
- "Shot" is the screenshot to keep. Name it with the step number, for example `B07.png`.

You need: one buyer who has never been a vendor, one buyer who is also an approved vendor, one approved vendor with a live service, one super admin, one admin with the Support role.

## Buyer (33 steps)

| No. | Open | Account | Do this | You must see | Shot |
|---|---|---|---|---|---|
| B01 | `/app/` on a phone | Buyer | Scroll from top to bottom | No card touches or passes the screen edge. The page does not move sideways | Whole page |
| B02 | `/app/menu/` on a phone | Buyer, never a vendor | Look at the banner | The banner goes from edge to edge. There is **no** Buyer/Vendor switch. The list has "Become a vendor" | Whole page |
| B03 | Same page | Same | Tap "Become a vendor" | A full page about selling on AskAlert, with the steps, what you need, and questions | Whole page |
| B04 | Same page | Same | Tap the main button | The vendor form opens | First step |
| B05 | `/app/menu/` | Buyer who is an approved vendor | Look at the banner, then tap Vendor | Both buttons show. Tapping Vendor opens the vendor home | Banner |
| B06 | `/app/new/` on a phone | Buyer | Look at the banner, type "clean my house" in the search | The banner goes from edge to edge. Suggestions show | Search result |
| B07 | Same page | Buyer | Choose a service, answer the questions, add one photo and send | "Your request is on its way", then the request page with your photo | Both screens |
| B08 | `/app/requests/`, open that request | Buyer, after a vendor has sent a quote | Read a vendor card | The vendor's photo, rating and price show. No commission figure is anywhere | Vendor card |
| B09 | Same page, a service with an inspection visit | Buyer | Tap "Accept vendor" | The button changes at once and says the vendor is selected, the other vendors' buttons cannot be tapped, and the page moves **down** to the visit card | Before and after |
| B10 | Same page, a service with no visit | Buyer | Tap "Accept vendor" and finish the booking step | The button says "Vendor accepted" and the page moves to the next step, the payment, which is higher up | Before and after |
| B11 | The payment step of that booking | Buyer | Tap to pay, and stop before paying | The check shows the price, VAT and processing fee, and the total is their sum. No "two parts" choice | The check |
| B12 | Same place **[SWITCH: staged_payout]** | Buyer | Turn on "Pay in two parts", set the slider to 0 | "The whole payment is released after the job is done, as normal. No extra fee." No fee line | Slider at 0 |
| B13 | Same place **[SWITCH: staged_payout]** | Buyer | Set 40 | Two amounts that add up to the price. A "Two-part payment fee" line: 1 percent of the part released after the job, plus its VAT | Slider at 40 |
| B14 | Same place **[SWITCH: staged_payout]** | Buyer | Set 100 | "The whole payment is released when the job starts…" | Slider at 100 |
| B15 | The invoice **[SWITCH: staged_payout]** | Buyer | Set 40 and go to the invoice | The same split and the same fee as in B13, and "It cannot be changed after you pay." | Invoice |
| B16 | `/app/chats/`, open a chat, on a phone | Buyer | Look without scrolling. Tap the box and type | The whole message box is visible above the bottom edge, and stays above the keyboard | Before and with keyboard |
| B17 | Same chat | Buyer | Send a photo, then record and send a voice note | Both show as being checked, then as sent. The other person can open them | The chat |
| B18 | Same chat, the menu of the person | Buyer | Report, then block | A clear message for each. After blocking you cannot be written to. `/app/account/blocked/` lists the person | Block sheet, list |
| B19 | `/app/account/blocked/` | Buyer | Unblock | The person leaves the list, and the chat works again | List |
| B20 | A paid booking | Buyer | Report a problem | The booking shows "Disputed". The case is in `/app/disputes/` | Both |
| B21 | Same booking, after staff decide (A08) | Buyer | Open the booking again | It no longer says "Disputed". The outcome is written in plain words | Booking |
| B22 | A completed booking | Buyer | Give stars and a few words | The review is saved, and shows on the vendor's page | Vendor page |
| B23 | The vendor's page, "Work photos" | Buyer | Open a photo | The vendor's **description** is on the photo, not the title | Open photo |
| B24 | `/app/help/` | Buyer | Open a new ticket and add a photo | The ticket is in the list with a number. The reply from staff shows there | Ticket |
| B25 | `/app/usage/` | Buyer | Change the time range | The numbers change and no error shows | Page |
| B26 | `/app/notifications/`, leave it open. On another device send this buyer a message or a quote as the vendor | Buyer | Tap the page once first, then wait | The new line appears by itself in a few seconds, **with a sound**, with its time, under "Today" | Page |
| B27 | Same page | Buyer | Tap the speaker, "Unread", "Mark all as read" | The speaker shows as off and the next notice makes no sound. The filter and the count work | Page |
| B28 | `/app/plug/` and `/prize-draw/` | Buyer | Open both, with the switches off | "Plug Track is not open right now." and "There is no draw to show." No reward, prize, date or invite code. The home page has no Plug banner | Both |
| B29 | `/app/` and `/app/bookings/`, after migrations 505 to 508 | Buyer with a finished job, a paid job that has not started, and a job the vendor marked done | Look at each | "Confirm job done" shows **only** on the job the vendor marked done. The finished one says Completed with no button | Both pages |
| B30 | The booking the vendor marked done | Buyer | Confirm it, then open the home page, bookings and notifications | The button and the home card are gone at once. The notice says "Nothing left to confirm" | All three |
| B31 | `/app/` on a phone **[SWITCH: window_prompt_enabled]** | Buyer on the allowlist with an open request, last WhatsApp message under 21 hours ago | Look at the card, then the menu | A ring with hours and minutes left, and "Top up to 24 hours". The menu says "WhatsApp alerts: open until …" | Both |
| B32 | Same page **[SWITCH: window_prompt_enabled]** | The same buyer, last message over 24 hours ago | Wait for the pull-up. Tap the button, send "Hi", go back to the app | The pull-up slides up by itself. WhatsApp opens with "Hi" typed. The answer is "You're set. We'll message you here." The pull-up closes by itself. With a chat active in the last 3 days, "Hi" goes to that chat instead | Pull-up and WhatsApp |
| B33 | Same page **[SWITCH: window_prompt_enabled]** | Buyer with nothing open | Look at the top | One slim line, no card and no pull-up | Page |

Also look at two things on the buyer home when they apply: "Vendors you have used" shows each vendor's own photo (needs a paid booking), and shipments slide by themselves under the Ivy Club card and stop when you touch them **[SWITCH: club_enabled]**, with at least two shipments open.

## Vendor (19 steps)

| No. | Open | Account | Do this | You must see | Shot |
|---|---|---|---|---|---|
| V01 | `/vendor/` on a phone | Vendor | Look at the banner | A photo in the banner, and not the one on the buyer home | Top of page |
| V02 | `/vendor/menu/` on a phone | Vendor | Open each link once | The banner goes from edge to edge. Every link opens a page | Whole page |
| V03 | `/vendor/profile/`, "Work photos" | Vendor | Add a photo with a title and a description | "Being checked". Buyers do not see it yet | The photo |
| V04 | `/vendor/notifications/`, leave it open | Vendor | Wait for A02 | "Work photos approved" appears by itself, with a sound | Page |
| V05 | Same page | Vendor | Add another photo and wait for A03 | "Work photo not approved", with the reason in plain words | Page |
| V06 | `/vendor/profile/`, "Work photos" | Vendor | Change the order, make another photo the cover | The order and the cover stay after a reload | List |
| V07 | `/vendor/leads/`, open the lead from B07 | Vendor | Look for the buyer's budget | The buyer's photo shows. The highest price the buyer will pay is **not** shown anywhere | Lead |
| V08 | Same lead | Vendor | Send a quote | The buyer gets a notice at once | Sent state |
| V09 | `/vendor/chat/`, open the chat, on a phone | Vendor | Send a photo and a voice note | The message box is fully visible. Both are sent after the check | Chat |
| V10 | The booking paid in B15 **[SWITCH: staged_payout]** | Vendor | Open the booking | "This job is paid in two parts" with both amounts, and the line in the chat with the percent | Both |
| V11 | The disputed booking of B20 | Vendor | Open it before and after the decision | It leaves "Disputed", and the outcome is written | Both |
| V12 | `/vendor/disputes/` | Vendor | Open a ticket | It is in the list with a number | Ticket |
| V13 | `/vendor/usage/` | Vendor | Change the time range | The numbers change and no error shows | Page |
| V14 | `/vendor/plug/` | Vendor | Open it, with the switch off | "Plug Track is not open right now." | Page |
| V15 | `/vendor/` **[SWITCH: window_prompt_enabled]** | Approved vendor on the allowlist, window closed | Tap "Not now", then reload the page | The grey card stays. The pull-up does not come back | Both |
| V16 | `/vendor/notifications/settings/` **[SWITCH: window_prompt_enabled]** | The same vendor | Turn on "Don’t remind me when WhatsApp closes" | It is saved. The pull-up no longer comes by itself; the card stays | Setting |
| V17 | WhatsApp, a chat with a buyer **[SWITCH: chat_media_into_whatsapp]** | Vendor on a paid plan | Send a photo with words. Approve it in Admin | The buyer gets the words at once with a line about the photo, then the picture with the words | Buyer's phone |
| V18 | The same chat in the app **[SWITCH: chat_media_into_whatsapp]** | Vendor | Send a photo with words | The buyer's WhatsApp gets the words and "Open the app to see it". No picture | Buyer's phone |
| V19 | Same chat **[SWITCH: chat_media_into_whatsapp]** | Vendor | Send a photo from WhatsApp and refuse it in Admin | Nothing on the buyer's WhatsApp. The vendor finds "Photo not accepted" in the app | Notice |

## Admin (20 steps)

| No. | Open | Account | Do this | You must see | Shot |
|---|---|---|---|---|---|
| A01 | The bell, after V03 | Support | Wait a few seconds, then open the bell | "A photo is waiting to be checked", with its time and a day heading | Bell |
| A02 | `/media-checks/` | Support | Tap the vendor's photo | A large picture on the card. The full photo opens in one tap, without typing a reason. Then press the approve button | Card and full photo |
| A03 | Same page | Support | Refuse the next photo for contact details | The photo leaves the list, and V05 shows the reason | Page |
| A04 | `/notifications/` | Support | Read the page, use a filter, "Mark all as read" | Day headings, a time on each line, and the count goes to zero | Page |
| A05 | `/usage-costs/` | Super admin | Change one harmless limit by one, save, then put it back | It is saved, and "Change history" has both lines | Change history |
| A06 | `/usage-costs/`, "Paying in two parts" group | Super admin | Read the fee | The two-part payment fee: 1 percent of the part released after the job, unless you changed it | Row |
| A07 | `/staged-payout/` | Super admin | Open it | It opens without an error, and the switch reads off | Page |
| A08 | `/disputes/`, the case from B20 | Super admin | Decide it | The money shown adds up to what was paid. The case closes | Before and after |
| A09 | `/payouts/` and the refund list | Super admin | Find the refund of A08 | The amount is right. If the two-part fee was given back, it is a line of its own **[SWITCH: staged_payout]** | Row |
| A10 | `/disputes/`, the tickets from B24 and V12 | Support | Reply to one | The person gets the reply in the app | Ticket |
| A11 | `/ratings/` | Super admin | Find the review from B22 | It is in the list | Row |
| A12 | `/moderation-review/` | Support | Find the report from B18 | The report is there, with no phone number shown in full | Row |
| A13 | `/templates/` | Super admin | Compare the two lists | What is live in Meta stands beside what the code uses. "In Meta, not used by the code" is its own list | Page |
| A14 | `/plug/` | Super admin | Read the page | It says off, and there is no one in it | Page |
| A15 | `/usage-costs/`, Plug group | Super admin | Look at "Turn on" for Plug Track. Do **not** record the confirmation | "Not ready", and the button cannot be pressed | Row |
| A16 | `/prize-draw/` | Super admin | Read the page | "off. Nobody outside staff sees any of this.", and a warning that the key is not set, until you set it | Page |
| A17 | `/payments/`, one paid booking | Support | Open it | The page opens. The commission is shown to staff | Page |
| A18 | `/templates/` | Super admin | Find "In Meta, not used by the code", before and after Sync now | The nine templates with category, text and sync time. Nothing to send or delete | Section |
| A19 | `/rollout/` | Support | Scroll to "WhatsApp window" | Counts per day only, no names or numbers. It says the feature is off | Section |
| A20 | `/usage-costs/`, "WhatsApp window" group | Super admin | Read the six settings | 12 hours, 3 taps, 3 days, 7 days, 14 days, 3 hours | Group |

## If a step fails

Write down the step number, the time, the account type (not the name), and what you saw. Take the screenshot. Do not retry a payment.
