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

## Finding vendors and matching by hand (24 steps)

After the second round (migrations 509 to 514). The first four need no switch. For the others turn on one switch at a time, with test accounts, and turn it off again.

| No. | Open | Account | Do this | You must see | Shot |
|---|---|---|---|---|---|
| S01 | Admin, any page | Super admin | Look at the menu | Numbers beside pages with new or waiting things. Open Bookings: its number goes, for you only | Menu |
| S02 | `/settings/`, `/usage-costs/`, `/health/` | Super admin | Use the tabs and the search box. Reload | One group at a time. The search finds a setting by name. The open tab is kept in the address | Settings, Features |
| S03 | `/app/` on a phone | Buyer with a new quote and an unread chat | Look at the bottom bar. Open the request | A number on Requests and on Chats. Requests goes down after the request is opened | Bottom bar |
| S04 | `/supply/` | Super admin, then Finance | Open each tab | Super admin sees eight tabs. Finance sees Report, Recruiters and Sources only | Tabs |
| S05 | `/supply/`, Prospects | Operations | Add a prospect with a phone number, first without the tick, then with it | Without the tick it is refused. Afterwards the number is on the prospect's own page only | Both |
| S06 | `/supply/`, Invite links, then `/join/?i=CODE` in a private window | Operations, then a new person | Make a link, open it, sign up as a vendor | The page to join opens. The prospect moves to "Signed up", then "Approved" when you approve them | Report |
| S07 | `/vendor/` **[SWITCH: vendor_nominations_enabled]** | Approved vendor | Make an invite link | A link to share, up to three. The page never asks for the colleague's number | Card |
| S08 | `/supply/`, Where buyers wait | Operations | Compare with a waiting test request | The request is counted under its service, area and week, with a budget band and a reason | Table |
| S09 | `/supply/`, Tasks **[SWITCH: recruit_tasks_enabled]** | Operations | Wait ten minutes. Take a task and close it | A task for a category with too few vendors. Closing needs a note | Task |
| S10 | `/users/` or `/vendors/` **[SWITCH: demand_rematch_enabled]** | Super admin | Approve a test vendor who covers a waiting request. Wait ten minutes | The vendor has the lead, and the buyer is told in the app | Lead |
| S11 | `/health/`, Google Places | Super admin | Read it before the key is set | No use, caps at zero. Nothing is sent to Google | Section |
| S12 | Vendor sign-up **[SWITCH: places_autocomplete_enabled]**, after `docs/PLACES_SETUP.md` | New vendor | Type a business name and pick it | "Google Maps" is written under the list. Your own boxes stay as you typed them | List |
| S13 | `/requests/` | Support, then Finance | Open "Needs a match" | Support sees the list, or a line that it is off. Finance does not see the tab | Tab |
| S14 | A request with no price for a day **[SWITCH: manual_match_enabled]** | Buyer | Open it. Write a note and tap "Ask our team to match me" | The card changes to "Manual match requested" and stays after a reload | Both |
| S15 | `/requests/`, "Needs a match" **[SWITCH: manual_match_enabled]** | Support | Look at the order and the menu | This request is first, marked "Manual match requested". The menu number on Requests counts it. You had a notice, a push and an email, and **no** WhatsApp message | List |
| S16 | That request, "Match by hand" **[SWITCH: manual_match_enabled]** | Support | Read the reasons. Try a vendor who is not approved, then one outside the area | The first cannot be ticked. The second can only after "Include vendors outside the area" | Panel |
| S17 | Same panel **[SWITCH: manual_match_enabled]** | Support | Send to one vendor with a reason | "Sent to 1 vendor". The request's history has the reason | History |
| S18 | `/vendor/leads/` **[SWITCH: manual_match_enabled]** | That vendor | Open the lead and the push | "Matched by the AskAlert team" on both. No budget, no buyer's note, no phone number. The WhatsApp alert, if any, has no label | Lead |
| S19 | A request with no vendor **[SWITCH: manual_match_enabled]** | Operations | "Keep it for a prospect". Approve that prospect's account | They see nothing before approval, and the lead within ten minutes after | Lead |
| S20 | `/supply/`, Recruiters | Super admin | Look at it before terms are saved, and try the switch in Settings, Features | "There are no terms yet". The switch does not go on | Both |
| S21 | `/app/recruiter/` **[SWITCH: recruiter_rewards_enabled]**, test site only | Buyer | Tick the terms and get the link | The link and three counts. No vendor name anywhere | Page |
| S22 | `/supply/`, Recruiters **[SWITCH: recruiter_rewards_enabled]** | Finance, then a second person | Ask to pay, approve as the second person, record the reference | You cannot approve your own request. The second person needs a code. AskAlert moves no money | Each state |
| S23 | `/supply/`, Recruiters **[SWITCH: recruiter_rewards_enabled]** | Finance | Download the CSV for the accountant | One line a month: gross, withholding tax, net. No names | File |
| S24 | `/usage-costs/`, "Finding vendors", "Google Places", "Recruiter rewards" | Super admin | Read the settings | The Places caps, the reward and the budget are 0 | Groups |

## The WhatsApp card, photos and the confirm button (6 steps)

| No. | Open | Account | Do this | You must see | Shot |
|---|---|---|---|---|---|
| W01 | `/app/?window_preview=open` | Super admin, signed in to the app with the authenticator code | Press "Open", "Ending soon" and "Closed" | The three cards, with the line "Preview. Only you see this. Nothing is saved or sent." No switch is needed | Each card |
| W02 | The same page | Super admin | Press "Show the pull-up", then "Open WhatsApp". Then press "Show the success" | Three steps and the message that will be sent. The button only closes it: WhatsApp does not open. The success has a tick and the time left | Both |
| W03 | `/vendor/?window_preview=closed` | Super admin who is also a vendor | Look | The same card with the vendor's words | Card |
| W04 | `/app/?window_preview=open` | Any other person, or signed out | Look | The normal home page. No preview | Page |
| W05 | `docs/TEST_CONFIRM_BUTTON.md` | You and a test buyer | Run its query, then look at each case | The button on case C only | Case C and D |
| W06 | `docs/TEST_PHOTO_RELAY.md` **[SWITCH: chat_media_into_whatsapp]** | Two phones on the allowlist | Do the eight steps and turn the switch off | As written there | Both phones |

## User IDs, profiles and notices (14 steps, after the third round)

| No. | Open | Account | Do this | You must see | Shot |
|---|---|---|---|---|---|
| U01 | `/users/detail/`, Plan and usage | Super admin | Open the person whose plan did not load. Open the browser console | The plan shows. No repeated red 500 lines | Panel |
| U02 | The same panel | Super admin | Turn the network off and open the panel | After one more try: a plain message and a Retry button. No endless loading | Message |
| U03 | `/app/menu/`, then `/vendor/menu/` | A vendor who also buys | Compare the ID in both. Tap Copy | The same AK- ID in both, and "Quote this ID if you contact support." | Both |
| U04 | `/app/account/`, `/vendor/profile/`, `/app/help/`, `/app/plan/`, `/contact/` | The same person | Look for the ID. Then open `/contact/` signed out | The ID on each page. Nothing on Contact when signed out | One, and signed out |
| U05 | The public home page | Signed in | Open the round account button | The ID and Copy under the name | Menu |
| U06 | A chat, a quote and a booking | Buyer, then vendor | Look for the other person's ID | It is nowhere | None |
| U07 | `/users/` | Support | Read the User ID column. Search by an AK- ID in small letters without dashes, then by an old BY- code | Both find the person | List |
| U08 | Any admin page, "Find by ID" in the header (on a phone: top of the menu) | Support | Try a user ID, a membership ID, a request, a booking and a payment reference, then nonsense | Each opens its page. Nonsense says nothing has this ID | One, and the message |
| U09 | `/users/detail/` | Support | Open a buyer without a vendor application, then a vendor | Two cards. The first says "This person has no vendor application." The old code is labelled | Both |
| U10 | Requests, Bookings, Payments, Payouts, Refunds, Disputes, Visit photos, Media checks, Audit log | Super admin | Open each | A user ID beside each person | Two pages |
| U11 | `/app/club/` | Club member | Look under the headline | "Your membership ID" with Copy | Card |
| U12 | Ivy Club, Members | Operations | Search by a membership ID. Download the CSV and open it | Name and both IDs on screen. IDs only in the file: no names, phones or emails | List and file |
| U13 | Ivy Club, a shipment, "Who is interested" | Super admin, then Operations | Open it and compare the total with the top of the card | The same total, "1 person" for one. The price is there for the super admin only | Both |
| U14 | The bell | Super admin | Open it. Mark one kind as read, then all | Notices of the same kind are one line with a number. The badge counts kinds, and goes | Before and after |

## Admin dashboard (5 steps, round 4)

| No. | Open | Account | Do this | You must see | Shot |
|---|---|---|---|---|---|
| D01 | `/` on a phone, then on a computer | Super admin | Read the cards. Tap Today, 7 days, 30 days | Numbers change at once. Money cards are there. Nothing scrolls sideways | Both |
| D02 | The same, Custom | Super admin | Choose two days, then a first day after the last day | The first works, the second says why not | Form |
| D03 | The same | Operations, then Finance | Compare | Operations sees no money cards. Finance sees only money, refunds and payouts | Both |
| D04 | Requests and bookings per day | Operations | Touch the lines, then "Show as a table" | The day's numbers, then the same numbers in a table | Both |
| D05 | Needs attention | Operations | Tap each line | Each opens the right page | One |

## Admin vendor pages (6 steps, round 4)

| No. | Open | Account | Do this | You must see | Shot |
|---|---|---|---|---|---|
| V01 | `/vendors/` on a phone, then on a computer | Operations | Tap each status. Search a name, a VN number and a user ID | Cards on the phone, a table on the computer. The numbers on the statuses follow the search | Both |
| V02 | The same, Filters | Operations | Choose a category and "Waiting at least 7 days" | Only those vendors | Drawer |
| V03 | A vendor waiting for review | Operations | Read the banner and tap its button. Open every tab | The right tab opens. The tabs stay on top when you scroll | Page |
| V04 | The same | Super admin, then Operations | Look for "Paid out" | Only the super admin sees it | Both |
| V05 | The same, Notes | Support | Add a note | Your name and the time. "Note added" under Decision and history | Notes |
| V06 | The same, Leads, See all | Support | Open it, then Clear the filter | Only this vendor's leads, then all requests | List |

## Requests (14 steps, round 4)

| No. | Open | Account | Do this | You must see | Shot |
|---|---|---|---|---|---|
| R01 | `/app/requests/` on a phone | A buyer with old requests | Look at the first screen, then tap each chip | Search, Filters, chips with counts, then cards. No sideways scrolling | List |
| R02 | The same page, Filters | The same | Pick a service and tap Show | The number on the button is the number of cards | Sheet |
| R03 | An ended request | The same | Look at its old quotes | "No longer available". No button to select | Page |
| R04 | The same, Send it again | The same | Check the review, pick a day and send | Its own service, details and area, then the new request. No other draft | Review |
| R05 | `/app/new/` | The same | Start a Shortlets request and leave it. Open the page again | "Carry on where you stopped?" names the service and the day it was started | Card |
| R06 | New request, Shortlets, Monthly stay | The same | Go from the first step to the last | No empty step. The step count is right | None |
| R07 | New request, Tailoring | The same | Tap Continue without choosing who supplies the fabric | A message that names the question | Message |
| R08 | Supabase SQL editor | You | Run the query in `docs/REQUEST_FLOW_AUDIT.md` | No rows, or the services to fix in Admin, Catalog | Result |
| R09 | `/app/saved/` on a phone | A buyer with saved vendors | Sort, filter by a service, tap a heart, then Undo | The order changes. The vendor goes and comes back in the same place | List |
| R10 | The same, Ask <vendor> | The same | Send a request to a vendor with several services | Only their services and areas. "This goes to <vendor> first" on the review. One request less in the plan | Review |
| R11 | Vendor, Leads | That vendor, then another vendor of the same service | Look for the request | The first sees it. The other does not | Both |
| R12 | The new request, Send to more vendors | The buyer | Confirm | "Sent to more vendors on <date>". The other vendor now sees it. The plan count does not change | Page |
| R13 | An ended request, Ask a saved vendor | The buyer | Tap Send to <vendor> | A new request opens, sent to that vendor only | Page |
| R14 | A vendor's Work and ratings | The buyer | Open each tab and one photo | No "[number hidden]". Ask <vendor> stays at the bottom | Page |

## The checkout sheet (8 steps, round 4)

On a real phone, with a booking that is ready to pay and paying in two parts on. Do not finish a real payment in step 7 unless you mean to.

| # | Do | You must see |
|---|---|---|
| 1 | Open the booking, tap the Pay button | One sheet, "Check your payment" |
| 2 | Turn on "Pay in two parts", choose 30%, then wait one minute with the sheet open | Nothing flickers or jumps. The switch and 30% stay |
| 3 | Scroll up and down inside, and tap on the text several times | The sheet stays open, and the page behind does not move |
| 4 | Tap the percent box so the keyboard opens | The box and the X stay in view. Typing works |
| 5 | Tap X. Then "Stay here". Do the same with a swipe down on the top bar, and with a tap on the dark area above | "Leave without paying?" each time, and your choice is still there after "Stay here" |
| 6 | Tap "Continue to invoice" | The same sheet now says "Your invoice", with Back and one Pay button. No second sheet |
| 7 | Tap Back, change to 40%, continue, then tap Pay twice quickly | The new parts on the invoice. Flutterwave opens once, with the same total as on the button |
| 8 | On Flutterwave press the browser's Back button | The invoice, with a Pay button that works again |

## Admin: Health, notices and the bell (after 527 and 528)

| Step | Page | Who | Do | You should see | Screenshot |
|---|---|---|---|---|---|
| N01 | Admin, Health | Super admin, then support | Open it on a phone | Every area shows within 2 seconds. "Scheduled jobs" is green, and its details say "Off on purpose" beside Process refunds | Page |
| N02 | Admin, Health, WhatsApp not delivered | Support | Tap a reason | The messages behind that number: time, reason, code and Open the chat. No text and no phone number | Page |
| N03 | Any admin page | Super admin | Open the bell | The number on the bell and beside "Notifications" is the same | Bell |
| N04 | The bell | Super admin | Tap "See the failed messages" on a WhatsApp notice | Health opens on that list | Page |
| N05 | The bell | Super admin | Tap "Mark all as read" | The number on the bell and in the panel both go | Bell |

## The WhatsApp Channel (after 531 to 533)

| Step | Page | Who | Do | You should see | Screenshot |
|---|---|---|---|---|---|
| C01 | /channel/ and /community/ | Signed out | Open both while the switch is off | "Our WhatsApp Channel is not open yet" and a button to AskAlert. No Channel link in the website footer or on Help | Page |
| C02 | Admin, Settings, Community and Channel | Support | Open it | The links and the history, with no Save and no Turn on | Page |
| C03 | The same | Super admin | Turn on with no link saved. Then save `http://example.com` as the Channel link | Turn on cannot be pressed. The link is refused, with the right form in the message | Page |
| C04 | The same | Super admin | Write a reason, save the real link, press Test link, turn it on | A new tab with the Channel. Two lines in the history, with your reason | Page |
| C05 | /channel/?src=flyer, on a phone | Signed out | Open it | WhatsApp opens on the Channel. "Flyer or QR code" is one higher in Admin | None |
| C06 | Buyer home, 360 and 412 px | A buyer with one request | Look at the end of the page. Close the card, sign out and in again | The card, then no card. Nothing above it moves when it comes | Page |
| C07 | Vendor home | An approved vendor | The same | The same | Page |
| C08 | WhatsApp, a number on the pilot list | A new contact | Save a request. Then save a second one | One message with `askalert.com/channel?src=welcome` after the first. None after the second | Chat |
| C09 | Sign up, "Check your email" | A new person | Sign up | A button "Follow AskAlert updates" at the end | Page |
| C10 | Admin, Growth, Channel post helper | Operations, then support | Write the post. Paste a post with a phone number in "Check a post" | The text with no count under 5, or "not enough". A warning. Support cannot use the page | Page |

## The Plug Track and Prize Draw pages (after 534 and 535)

Use a real Android phone with Chrome for P01 to P06, signed in as a buyer with a verified number.

| Step | Page | Who | Do | You should see | Screenshot |
|---|---|---|---|---|---|
| P01 | /app/plug/ | Buyer | Open it | The navy card with your credit, then Invite, Rewards, Friends. Nothing is cut off at the sides | Page |
| P02 | The same | Buyer | Tap the code, then paste it in a note | "Copied", and the note has the code with no space | None |
| P03 | The same | Buyer | Tap Copy link, then paste it in Chrome | "Copied", and your own invite page opens | None |
| P04 | The same | Buyer | Tap Invite friends and choose WhatsApp | The phone's own share sheet. The WhatsApp message has your code and your link once each. Go back without sending: no error | Share sheet |
| P05 | The same | Buyer | Tap Show QR and scan it with another phone | The same code under the QR, and the same invite page | QR |
| P06 | The same, in Firefox on a computer | Buyer | Tap Invite friends | A small sheet with WhatsApp, Copy link and Copy code | Sheet |
| P07 | The same | A test buyer | Tap Get a new code, then "Get a new code". Open the old link. Do it until it is refused | A new code. The old link no longer gives an invite. After three in one day: "You have changed your code too many times today" | None |
| P08 | The same | Buyer | Turn on "Show my first name", then tap Undo | A message each time, and the switch goes back | None |
| P09 | Admin, Usage costs, Plug Track | Super admin, then support | Change the invite words. Then take {link} out | Saved, and the buyer page shares the new words. It cannot be saved without {link}. Support can read but not change | Page |
| P10 | /app/prize-draw/ | Buyer | Open it while the Prize Draw switch is off | "The Prize Draw is not open right now", and no link to it on Plug Track | Page |

The other Prize Draw states cannot be seen in production while its switch is off. They are checked with test data on a computer.

## Late payments and replaced payments (after 536)

Only while payments are in test mode. Use a test buyer and a test booking.

| Step | Page | Who | Do | You should see | Screenshot |
|---|---|---|---|---|---|
| L01 | A booking that waits for payment | Test buyer | Tap Pay, wait for the Flutterwave page, go back without paying, choose another split and continue | A new invoice with the new amounts, after a short wait. The old Flutterwave page, opened again, cannot be paid | Old page |
| L02 | The same | Test buyer | Tap Pay twice, very fast | One Flutterwave page | None |
| L03 | The same | Test buyer | Pay the test card on the Flutterwave page. In a second tab that was open before, choose another split | "This was already paid, so nothing changed." The booking is paid once | Second tab |
| L04 | The invoice | Test buyer | Make a new invoice, tap Pay, then Cancel invoice in a second tab | The invoice is cancelled, or one clear line says why not | None |
| L05 | Admin, Payments, Late payments | Super admin, finance, then operations | Open it | "Nothing to return", or the list. Operations can read, and the buttons say who to ask | Page |
| L06 | The same, only if a row is there | Finance | Follow [LATE_PAYMENT_RUNBOOK.md](LATE_PAYMENT_RUNBOOK.md) | The row moves to Returned with the refund number, and the buyer's invoice says "We have returned it." | Page |

## Test fixes of 31 December (after 537)

On an Android phone in Chrome, after the web and admin apps are live. Close every AskAlert tab first, then open the site again, so the phone takes the new page rules.

| Step | Page | Who | Do | You should see | Screenshot |
|---|---|---|---|---|---|
| M01 | New request, "Add photos or a note" | Test buyer | Tap Say it instead. Chrome asks for the microphone: tap Allow | A red dot, a timer and moving bars, with Stop and Cancel | Recording |
| M02 | The same | Test buyer | Say two sentences and tap Stop | "Turning your voice into words…", then your words in the box, which you can change, and Try again | Words |
| M03 | The same | Test buyer | Start again, then tap Cancel | Back to the first button. The words in the box did not change | None |
| M04 | The same | Test buyer | Start again and keep going past 60 seconds | It stops by itself at 1:00 and writes the words | None |
| M05 | The same | Test buyer | In Chrome tap the icon left of the address, Permissions, turn Microphone off, reload, tap Say it instead | It says the microphone is turned off for this site and where to turn it on. Turn it on again after | Message |
| M06 | The same | Test buyer | Start a phone call or a voice recorder, then tap Say it instead | It says another app is using the microphone. Some phones let both run: then it records, which is fine | Message |
| M07 | The same | Test buyer | Record, turn on flight mode, then tap Stop | It says the service could not be reached, with Try again. Nothing else is lost | Message |
| M08 | The same page, opened from a link inside Facebook or Instagram | Test buyer | Tap Say it instead | It works, or it says to open the page in Chrome | Message |
| V01 | A request with two photos | Test buyer | Tap a photo | It fills the screen with "Being checked" or "Vendors can see it". Pinch, swipe to the next one, then the phone's Back button: the viewer closes and you are still on the request | Viewer |
| V02 | The same lead, before the photo is approved | Test vendor | Open the lead | No photo, only that photos are being checked | None |
| V03 | Admin, Media being checked | Operations | Tap the photo, then Approve in the viewer | It moves on. The vendor now sees it and can open it in the viewer | Viewer |
| W01 | Admin, Health, Watchdogs and runbooks | Super admin | Open it on the phone, tap Show raw, then Copy | A list of names and values. Only the raw box scrolls sideways, never the page | Page |
| S01 | Admin, Settings, Community and Channel | Super admin | Paste the real Channel link, then the real group link with its ?mode= end. Save each one | Saved, and shown without the end part. A wrong link says what is wrong with it | None |
| S02 | Admin, Usage costs and limits, Plug Track | Super admin | Look at the invite words, type a place in "Area", save, look, then empty it and save | With an empty place the sentence still reads well | Preview |

## Buyer home, vendor home, bookings and leads (after 543)

| Step | Page | Who | Do | You should see | Screenshot |
|---|---|---|---|---|---|
| N01 | Buyer home | Test buyer with a booking | Open it, then tap a row under "Needs you" | The request opens on the right step. Titles are plain words, with no "Mode:" line | Page |
| N02 | Vendor home | Approved test vendor | Close "You are approved", then sign in on another phone | It does not come back on either phone | None |
| N03 | Vendor home | The same | Compare "Leads to answer" with the Open tab, then tap an upcoming job | The same number, and that job opens, not the list | Page |
| N04 | Bookings | The same | Open Needs action, then the "Older" line if it is there | Only jobs from the last 90 days first, the old ones behind the line | Page |
| N05 | Leads | The same | Tap Send quote on a new lead, wait one minute without typing | The form opens at once. Photos, earlier versions and the reference stay on the page | Lead |
| N06 | Chat | Test buyer and vendor | Send "Come on 20 December 2026 at 10:00", then a phone number | The date and time stay. The phone number is hidden | Chat |

## Editable limits and refund status (after 545)

| Step | Page | Who | Do | You should see | Screenshot |
|---|---|---|---|---|---|
| O01 | Admin, Mail | Super admin | In Limits, set "Emails a day from Admin mail" to 101 and save with a reason | Refused, with the words about your email provider | Message |
| O02 | The same | Super admin | Set it to 30, save, then Reset to default | 30, then 40 again. The composer shows "0 of 40 sent today" | Page |
| O03 | The same | Operations | Open the page | The numbers are not editable | None |
| O04 | Admin, Payments, Refunds to send | Super admin | Press Check status on the refund that says Sending | It leaves the list and is under Recently sent, or a message says exactly what Flutterwave answered, with "Last checked" | Row |

## Account, vendor profile and Ivy Club (after 549)

| Step | Page | Who | Do | You should see | Screenshot |
|---|---|---|---|---|---|
| P01 | Account | Test buyer | Open each of the four tabs, turn one switch off, reload | The switch is still off | Page |
| P02 | Vendor profile | Approved test vendor | Open Service areas and close it without saving, then open it again | Every saved area is still there | Sheet |
| P03 | Vendor profile | The same | Change About, save, reload | The new words | None |
| P04 | Ivy Club | Test member | Open the four tabs, tap Club group | Your Ivy ID, no raw link on the page, WhatsApp opens | Page |
| P05 | Ivy Club, vendor side | Test vendor | Send the form, then tap Update | "Received" with the day, and every answer filled in | Page |
| P06 | Admin, Ivy Club, Export, Interest | Super admin, then support | Open the list | The super admin sees it. Support does not, until you give the permission | Page |
| P07 | A payment page and its receipt | Test buyer | Read the line about the processing fee | It says what really happens to the fee on a refund | Receipt |

## Public Export and Import pages (after 551)

Turn a switch on for these, and off again after. A change can take 5 minutes to show.

| Step | Page | Who | Do | You should see | Screenshot |
|---|---|---|---|---|---|
| R01 | askalert.com/export/ and /import/ | Signed out | Open both with the switches off | "This page is not here" on both | None |
| R02 | /export/ | Signed out | Turn on `public_export_page`, wait 5 minutes, open it, tap a product | The products with pictures, no price, no demonstration item, no vendor name | Page |
| R03 | /import/ | Signed out | The same with `public_import_page` | The open shipments with a price, the progress and the closing time | Page |
| R04 | askalert.com | Signed out | Turn on `public_home_export_import_sections`, scroll past "How it works" | Both parts, and one orange button | Page |
| R05 | Buyer home | Test buyer | Turn on `buyer_home_export_section`, tap "Tell me when Export opens", reload | "We will tell you in the app when Export opens." | Page |
| R06 | The four pages above | Signed out and test buyer | Turn all four off, wait 5 minutes | Everything is hidden again | None |

## If a step fails

Write down the step number, the time, the account type (not the name), and what you saw. Take the screenshot. Do not retry a payment.

## Changes after approval and the buyer notice (after 552)

| Step | Page | Who | Do | You should see | Screenshot |
|---|---|---|---|---|---|
| T01 | Vendor app, details | Approved test vendor | Change the business address and save | It saves and shows at once | Page |
| T02 | Admin, Vendors, "Changed after approval" | Operations | Open the vendor, tab Profile | Before, Now and the time. One bell notice, with no name or address in it | Page |
| T03 | The same | Operations | Press Reviewed | "Reviewed by" with your name and the time. The vendor leaves the list | Page |
| T04 | Admin, Usage costs and limits | Super admin | Find "Service areas one vendor can have" | 15, with Reset to default | Row |
| T05 | Admin, Ivy Club, Export, Interest | Super admin | Look at "Tell buyers Export is open" with the switch off | The number of buyers waiting, and a button that cannot be pressed | Panel |

## Background jobs and load (after 553)

| Step | Page | Who | Do | You should see | Screenshot |
|---|---|---|---|---|---|
| U01 | Admin, Health, "Background jobs and load" | Super admin, on a phone | Open it | The days and seconds as settings, each with "Back to normal", and "Reset everything to normal" | Panel |
| U02 | The same | Super admin | Under "Repeated rows in the audit log", press "Count the rows" | How many rows would go and how many stay. Nothing is removed yet | Panel |
| U03 | The same | Super admin | Write a reason, press "Remove", confirm, and keep the page open | The number goes up in steps, then "removed". The rows by people stay the same | Panel |
| U04 | Admin, any page | Any staff | Leave the tab for 2 minutes and come back | The bell is up to date at once | None |

## Audit log page (after 554)

| Step | Page | Who | Do | You should see | Screenshot |
|---|---|---|---|---|---|
| V01 | Admin, Audit log | Super admin, on a phone | Open it | Staff and Today are chosen, plain sentences, and one dashed line "System activity" with a number. The page does not move sideways | Page |
| V02 | The same | Super admin | Open your own newest entry | Before, After, Where, Who and When. Codes only under "Technical details" | Row |
| V03 | The same | Super admin | Press Show on the system line | One line for each quiet hour, and a card for each check with something new | Page |
| V04 | The same | Operations | Search a vendor by name with 30 days | Only entries about that vendor | Page |
| V05 | The same | Finance | Open the page | Still refused | None |
