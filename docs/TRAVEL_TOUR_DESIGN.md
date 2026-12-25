# Travel & Tour: audit and design

Status: design. Slice 1 (switches, booking kind, airport pickup) is being built; nothing else is. Read against the repository at commit `037c628` (highest migration `20261211000241`). All example names and numbers are invented.

Scope: **all eight services**, four booking kinds, everything switched off at deploy.

| Service | Slug (proposed) | Booking kind | Unit word |
|---|---|---|---|
| Flight booking | `flight-booking` | `travel_ticket` | passenger(s) |
| Bus, train and ferry tickets | `ground-tickets` | `travel_ticket` | seat(s) |
| Hotel and short-let booking | `hotel-short-let` | `scheduled_service` | room(s), with guests and nights |
| Airport pickup and transfer | `airport-pickup` | `scheduled_service` | passenger(s) |
| Car hire with driver | `car-with-driver` | `scheduled_service` | day(s), with vehicles |
| Tour packages and day trips | `tours` | `scheduled_service` | traveller(s) |
| Visa assistance | `visa-assistance` | `document_service` | traveller(s) |
| Travel insurance | `travel-insurance` | `document_service` | traveller(s) |

Category slug: `travel-tour`, name "Travel & Tour". `on_site_job` (today) is the default kind for every other service.

---

## 0. Owner decisions (these override anything below that differs)

**Scope and switches**
1. Everything is built but off by default. Only Airport pickup and transfer goes on first. Flights and every ticket kind wait for the lawyer and Flutterwave.
2. Airport transfer, car rental and short-lets stay where they are. Travel & Tour lists the same service through a link, with no duplicate service. Shortlets stay. Hotel booking is a new service.
3. Domestic flights first.
4. When a service is switched off, requests already made continue and vendors may still be added to them. No new requests are accepted.
5. No vendors are ready. The owner will create test vendors only. Every ticket kind stays off.

**Money**
6. Ticket payments follow the platform's existing payment model. With staged payouts on, the buyer's payment is paid out in stages as that model defines. With them off, the money goes to the vendor as the buyer pays. There is no special ticket rule.
   - **Risk:** with staged payouts off, a vendor who fails to issue a ticket must make the refund themselves. AskAlert does not have the money to return.
7. Commission is charged on the vendor's amount only (for tickets, the service fee, never the fare), and never on the processing line or on VAT.
8. The buyer pays Flutterwave's processing fee as a separate line on every payment, local and international. AskAlert does not pay it out of commission and must not lose money on any payment.
9. VAT keeps today's model: only on AskAlert's own fee. Vendors handle VAT on their own sales.
10. The vendor still absorbs the payout fee.
11. Payments are in naira (NGN) only for now.
12. All payment figures are admin-editable. `docs/PAYMENT_FIGURES_AUDIT.md` is the source for the figures; this document only refers to it.

**Worked example (500,000 naira fare + 10,000 naira service fee)**

| Line | Local methods | International cards |
|---|---|---|
| Fare | ₦500,000 | ₦500,000 |
| Service fee (the only commission base) | ₦10,000 | ₦10,000 |
| Processing fee, paid by the buyer | about ₦11,206 | about ₦27,748 |

**Hotel and identity data**
13. Hotel caution deposits are collected by the hotel at check-in.
14. Identity data is deleted 30 days after the trip date. Passport numbers are deleted 30 days after the ticket is issued. An open dispute pauses deletion.

**Test plan: 13-digit ticket numbers in travel_ticket chats** (run in slice 5)
- Send, in a paid and an unpaid travel_ticket chat: `000-0000000000`, `0000000000000`, the number with spaces, and in a sentence with a booking reference. Use invented digits.
- Pass: the ticket number arrives unchanged in both chats.
- Also send invented phone numbers in every local and international format: they must still be masked while unpaid.
- Cover all paths: app chat, relay from WhatsApp, photo captions, staff viewer.
- If a ticket number is masked, add a set-aside pattern that applies only to travel_ticket chats and repeat the phone cases.

---

## 1. Audit: where today's flow assumes a visit and an address

| Area | What exists (where) | What a ticket or document booking breaks or needs |
|---|---|---|
| Catalog | Service fields include `inspection_mode`, `requires_inspection`, `inspection_fee_bounds`, `milestone_template`, `handover_check`, `security_deposit`, unit words (`packages/catalog/src/schemas.ts`). The schema is `.strict()`. | No booking kind. A published snapshot with a new field is rejected by code deployed before the field exists, so **deploy code first, publish second**. |
| Intake, app | `new-request-flow.tsx`: services, details (quantity, inspection block), date, area, budget. | Needs per-kind details steps. A flight has airports, not an area. `requests.area_slug` must accept a "home area" used only for vendor matching. |
| Intake, WhatsApp | `packages/conversation/src/machine.ts`: services, details, date, location, budget. Lists hold 10 rows. | Needs a flight branch, city search and an app link for identity data. Typed answers already stay with the draft (migration 240). |
| Matching | `request_run_matching` matches category and area coverage (`20260374000001`). | Ticket vendors are not local. Needs "serves nationwide" for ticket and document kinds. |
| Quote model | `quotes`: one `amount_minor`, `kind` in instant, rate_card, custom, inspection_offer; `quote_type` fixed or inspection_first (`20260375000001`, `20261211000001`). | No fare/fee split, no itinerary, baggage or fare rules. `valid_until` exists and can carry price validity. |
| Booking states | `bookings.current_stage`; `compute_stage_plan(quote_type, skipped)` returns the visit path or `pay → service → done` (`20261210000015`). `booking_advance_stage` checks a fixed list of stages. | The fixed-price path is close. No `ticketing`, `documents` or `review` stages. |
| Inspection fee and skip | `request_skip_inspection`, `respond_skip_inspection`, visit codes, arrival check-in, no-price deadline, visit photos. | Must never appear for ticket or document kinds. Guard by kind in the server, not only by hiding buttons. |
| Invoice-first checkout | Invoice with purpose, then provider (`20261209000003`, `20261211000006`). Purposes: `inspection_fee`, `inspection_balance`, `service_payment`, `change_order`. | `service_payment` fits full payment. Invoice expiry is 168 hours in `purpose-registry.ts`; a fare is valid for minutes. |
| Payments and ledger | `split_payment` takes commission as a percentage of the **whole** amount and VAT on the commission (`20261211000015`). | On a ticket this charges commission on the fare. Needs a fee-only base. This is payment code: it needs its own approved slice. |
| Payout and completion | Vendor marks done, buyer confirms; admin review queues (`20261211000017`, `…037`, `…050`). | "Done" for a ticket means "ticket issued and accepted". The vendor may need the fare before issuing (see 2.5). |
| Refunds and cancellation | Visit-based text in `get_booking_refund_rules`; no refund runs without an admin (`…037`). | Flights depend on airline fare rules. Needs rule text per quote. |
| Disputes | `booking_dispute`, `admin_resolve_booking_dispute` (`…016`). | New reasons: not issued, wrong name or date, hotel not honoured, refused visa support. |
| Push and WhatsApp templates | `booking_*` notification keys and templates say visit, job, inspection. Vendor lead template says "n unit(s)". | New template keys are needed and need Meta approval before sending outside the 24-hour window. |
| Emails | Vendor event facts list `Name` and quantity (`…108`, `…241`). | New templates; no traveller data, routes or ticket numbers in subjects. |
| Staff screens | Admin bookings, inspections, disputes, payouts. | Ticketing queue, document review queue, switches screen. |
| Chat and masking | `mask_contact_text` hides phone-like digit runs; dates and `AA-` references are set aside (`…217`). Phone and address open after payment (`…220`, `…221`). | E-ticket numbers (13 digits) and passport numbers are likely to be masked or, worse, kept in chat. Test this. Traveller data must have no chat path. |
| Address card | `post_visit_address_card` posts the request address when a visit booking is paid. | Must not post for ticket or document kinds. For transfers and car hire the card should carry the pickup point. |

---

## 2. Booking kinds

### 2.1 Where the kind is stored

- Catalog service: `booking_kind` (`on_site_job` when absent), plus `booking_kind` default on the category.
- Copied to `requests.booking_kind`, then `bookings.booking_kind`, when each row is created. A later catalog edit never changes a live booking.
- A small table `catalog_booking_kinds(category_slug, service_slug, booking_kind)` lets SQL read it without parsing the snapshot (same pattern as `catalog_unit_words`).
- One request holds one booking kind. Mixing a flight and an airport pickup creates two requests.

### 2.2 State machines

```
on_site_job        (unchanged)
  vendor_chosen → inspection_fee → visit → job_price → pay_balance → service → done
  vendor_chosen → pay → service → done

scheduled_service
  vendor_chosen → pay → confirmed → service → done
                                   └→ cancelled / disputed

travel_ticket
  vendor_chosen → pay → ticketing → ticket_review → ticketed → done
                   │        │             └→ correction → ticket_review
                   │        └→ not_issued → refund case (admin)
                   └→ expired (price no longer valid)
  done = travel date passed with no open case

document_service
  vendor_chosen → pay → documents → review ⇄ more_documents
                        → submitted (to embassy or insurer) → outcome → done
                                                              (approved | refused | policy_issued)
```

`cancelled`, `expired` and `disputed` stay as today. `compute_stage_plan` gains a `p_kind` argument with a default of `on_site_job`, so existing callers are unaffected.

### 2.3 Money steps

| Kind | When the buyer pays | Purpose | Inspection fee |
|---|---|---|---|
| on_site_job | as today | as today | yes |
| scheduled_service | in full on choosing (deposit later, if wanted) | `service_payment` | no |
| travel_ticket | in full on choosing | `service_payment` | no |
| document_service | in full on choosing; government or insurer charges shown as their own line | `service_payment` | no |

### 2.4 Commission and VAT

Quote components, all integers in kobo:

| Component | Example | Commission | VAT (current rule: on commission) |
|---|---|---|---|
| `pass_through_minor` (fare, ticket taxes, government fee, premium) | ₦180,000 | none | none |
| `service_fee_minor` (vendor's own charge) | ₦10,000 | commission % | on the commission |
| `total_minor` = sum | ₦190,000 | | |

- For `scheduled_service`, `pass_through_minor` is 0, so today's rule applies unchanged.
- A vendor could move margin into the fare to reduce commission. Spot checks against airline receipts are the control to consider.
- The processing fee is a separate buyer line on every payment (section 0).
- Buyers see fare, service fee, VAT if charged, and total. Commission is never shown to buyers.
- VAT applies to AskAlert's own fee only (section 0).

### 2.5 When the vendor is paid

All kinds, tickets included, follow the platform's existing payment model (section 0, decision 6): stages when staged payouts are on, payment to the vendor as the buyer pays when they are off.

### 2.6 Refunds and cancellation

No refund runs by itself (existing rule). Every case goes to the admin queue with the rule text the buyer accepted.

| Kind | Before payment | After payment, before delivery | After delivery |
|---|---|---|---|
| scheduled_service | free | the cancellation window on the quote (for example free until 48 hours before) | dispute |
| travel_ticket | free | full refund if the vendor cannot issue at the quoted price | airline or operator rules copied into the quote; service fee refundable only if the vendor made the error |
| document_service | free | service fee refundable until review starts; government or insurer charges follow their rules | a refused visa is not a fault by itself; fault is judged on the vendor's work |

`fare_rules_text` is required on every ticket quote, shown before payment, and saved with the booking as accepted.

### 2.7 Disputes

Same case tables and admin screen, with a reason list per kind. Evidence: the accepted quote snapshot, rule text, uploaded ticket or policy, status history. Staff open traveller documents only with a typed reason, and each opening is audited. Payout pauses while a case is open (as today).

---

## 3. Flight booking in detail

### 3.1 Request fields

| Field | Values |
|---|---|
| Trip type | One way, Return, Multi-city (app only, later) |
| From, To | IATA airport codes |
| Departure date, Return date | dates, Lagos time for "today" |
| Flexible dates | none, ±1 day, ±3 days |
| Adults (12+) | 1 to 9 |
| Children (2 to 11) | 0 to 8 |
| Infants (under 2) | 0 to number of adults |
| Cabin | Economy, Premium economy, Business, First |
| Checked bags per person | 0, 1, 2 |
| Budget ceiling | optional, all-in total, never vendor-facing |
| Note | optional, contact details masked |

### 3.2 Airport picker

- One static list of airports (code, city, name, country, aliases such as "Lagos / Ikeja") in `packages/geo`. No outside service.
- Web: a type-ahead on city, name or code; recent and common airports first.
- WhatsApp: ask for the city as text, then a list of up to 9 matches plus "Type again". One match skips the list. No match: ask again and offer the app.

### 3.3 Quote (offer) model

`travel_offers`, one row per quote:

`airline`, `flight_numbers`, legs (from, to, departs, arrives, stops), `cabin`, `baggage_text`, `refund_rule`, `change_rule`, `no_show_rule`, `fare_minor`, `taxes_minor`, `service_fee_minor`, `total_minor`, `currency`, `valid_until`.

- **Price validity:** `valid_until` is set by the vendor, at least 30 minutes and at most 24 hours ahead. The payment link expires at the earlier of `valid_until` and 30 minutes after it is created.
- A choice after `valid_until` is refused on the server: "That price has expired. Ask for a new one."
- A payment that arrives after expiry opens an admin case: the vendor either issues at that price or the buyer is refunded.

### 3.4 Traveller details (app only)

Fields: title, given names and surname **as on the ID**, date of birth, gender if the airline requires it; passport number, nationality and expiry **for international trips only**. Contact for the airline is the account's own.

| Topic | Rule |
|---|---|
| Collected | after choosing an offer, before payment, on a web screen |
| Never in | WhatsApp, chat, push, email, logs, analytics, AI model prompts, `localStorage` or `sessionStorage` |
| Stored | separate table with no client read access; sensitive columns encrypted by an Edge Function with a key outside the database |
| Who can see | the buyer; the chosen vendor after payment, for that booking only; staff with a typed reason |
| Audit | every read writes actor, booking id, reason and time (no values) |
| Retention | identity data 30 days after the trip date; passport numbers 30 days after the ticket is issued; an open dispute pauses deletion |
| Deletion | scheduled job; the buyer can ask sooner once travel is complete; account deletion includes it |

### 3.5 Ticketing

1. Payment confirmed → stage `ticketing`, vendor deadline (proposal: 2 hours, never later than the price validity).
2. Vendor uploads the e-ticket PDF or image and enters the booking reference. Files are virus scanned in a private bucket, using the vendor document pattern.
3. Buyer checks names, dates and route, then taps "Details are correct" or "Something is wrong".
4. "Something is wrong" opens a correction with a reason: name, date, route, other. The vendor re-uploads. If the vendor made the error, the vendor bears the airline charge.
5. A change asked by the buyer after issue is a `change_order` payment under the change rule on the offer.
6. No upload by the deadline: admin case, buyer told, refund if it cannot be issued.

### 3.6 WhatsApp journey

Button titles are 20 characters or fewer; at most 3 buttons; lists at most 10 rows.

| # | Message | Buttons or list |
|---|---|---|
| 1 | "Flight booking. Is this one way or a return trip?" | One way · Return · Cancel |
| 2 | "Which city are you flying from? Type the city name." | |
| 3 | "Choose your departure airport." | list + Type again |
| 4 | "Which city are you flying to?" then "Choose your arrival airport." | list + Type again |
| 5 | "What date do you want to leave? For example 14 March." | |
| 6 | (return) "What date do you want to come back?" | |
| 7 | "Are your dates flexible?" | Exact dates · 1 day either way · 3 days either way |
| 8 | "How many adults (12 and over)?" then "How many children (2 to 11)?" then "How many infants (under 2)?" | |
| 9 | "Which cabin?" | list: Economy, Premium economy, Business, First |
| 10 | "Checked bags for each person?" | No checked bag · 1 bag · 2 bags |
| 11 | "What is the most you want to pay in total? Vendors never see this. Send an amount or tap Skip." | Skip |
| 12 | "Please check: {from} to {to}, {dates}, {people}, {cabin}, {bags}. Send it to travel vendors?" | Send · Edit · Cancel |
| 13 | "Sent. We will message you when prices arrive. Reference {ref}." | |
| 14 | "{vendor}: {airline}, leaves {time}, {stops}. {bags}. Total ₦{total}. Price valid until {valid}. Rules: {short rules}." | Choose · Details · Ask |
| 15 | "You chose {vendor}. Add traveller names in the app, then pay ₦{total} before {valid}. Do not send ID or passport details here." | link: Add travellers |
| 16 | "Payment received. {vendor} is issuing your ticket." | |
| 17 | "Your ticket is ready. Open the app to check names, dates and route." | link: Check ticket |
| 18 | "Thank you. Have a good trip." | |
| E | "That price has expired. Do you want new prices?" | Ask again · Cancel |

If a buyer types a passport or ID number in chat or WhatsApp: it is masked, not relayed, and the reply is "Please do not send ID or passport details here. Add them in the app."

### 3.7 Web screens

Buyer: flight request form; airport picker; offers list; offer detail with rules; traveller details; invoice and payment; ticket check; correction form; booking detail with ticket download.
Vendor: flight lead; offer form; ticketing task with traveller details and upload; correction task; bookings.
Admin: ticketing queue with deadlines; refund cases; access log for traveller data; switches.

### 3.8 Notifications and email

| Event | Push and WhatsApp text | Email subject |
|---|---|---|
| Offers arrived | "New prices for your request {ref}." | "New prices for your request" |
| Pay before expiry | "Your chosen price expires soon." | "Complete your payment" |
| Payment received | "Payment received for {ref}." | "Payment received" |
| Ticket ready | "Your ticket is ready to check." | "Your ticket is ready" |
| Correction, delay, refund decision | "There is an update on {ref}." | "Update on your booking" |

No names, routes, ticket numbers or passport data in any of these. Email bodies link to the app; they attach nothing.

---

## 4. All eight services

"Fields" are the same in app and WhatsApp unless marked. Sensitive data is app only.

| Service | Request fields | Offer model | Buyer provides, and when | Money | Refund and cancellation | Completion proof | Vendor delivers |
|---|---|---|---|---|---|---|---|
| Flight | section 3.1 | `travel_offers` | traveller details before payment | full on choosing: fare + taxes + service fee | fare rules on the offer | ticket uploaded and confirmed | e-ticket and booking reference |
| Bus, train, ferry | from, to (city or terminal), date, time window, seats, one way or return | operator, departure, arrival, seat class, luggage rule, fare + fee, validity | passenger names; ID only if the operator requires it, before payment | full on choosing | operator rule text on the offer | ticket uploaded and confirmed | ticket or boarding code |
| Hotel and short-let | city or area, check-in, check-out, guests, rooms, hotel or short-let, must-haves | property, room type, nights, inclusions, nightly rate, total, caution deposit, cancellation rule | lead guest name before payment; ID shown at the property, not uploaded | full on choosing; the hotel collects any caution deposit at check-in | window on the offer | buyer confirms check-in, or check-in date passes with no case | confirmation and address after payment |
| Airport pickup and transfer | airport, direction, flight number (optional), date, time, drop-off area, passengers, bags | vehicle, waiting time, fixed price | passenger name and pickup point before payment; phone opens after payment | full on choosing | free until the window; after it, a stated share | buyer confirms, or arrival code at pickup | driver and vehicle details |
| Car hire with driver | pickup area, start date and time, days, hours a day, vehicles, vehicle type, in or out of city | vehicle, daily rate, fuel and overtime terms, total | pickup point before payment | full on choosing; overtime as `change_order` | window on the offer | buyer confirms the last day | driver and vehicle details |
| Tour packages and day trips | destination, date or range, travellers (adults, children), days, interests | itinerary, inclusions, exclusions, meeting point, per-person and total price, minimum group | names before payment; ID only where a site requires it | full on choosing | window on the offer; vendor cancels = full refund case | buyer confirms after the date | itinerary and confirmations |
| Visa assistance | destination country, visa type, intended travel month, travellers, passport country | checklist, service fee, government fee line, expected timeline. No promise of approval | documents **after** payment, app only | full on choosing; government fee separate line | service fee until review starts | submission receipt, then outcome | review, checklist, submission |
| Travel insurance | destination, start and end dates, travellers with ages, cover level | insurer name, cover summary, exclusions, premium, fee, policy wording link | names, dates of birth, passport if required, before issue | full on choosing: premium + fee | insurer's cancellation terms | policy uploaded and confirmed | policy document and number |

WhatsApp for each: the same draft engine asks the fields one at a time, uses lists for fixed choices, and sends an app link for names, dates of birth and documents.

Unit words go into the existing catalog fields. Flight and document services use `quantity_mode: none` and their own traveller counts; `ground-tickets` counts seats; `hotel-short-let` counts rooms; `tours` counts travellers.

### 4.1 document_service in full

Steps: choose and pay → upload documents → vendor review (accept, or ask for more, per document) → submission (with proof) → outcome or policy → done.

| Topic | Rule |
|---|---|
| Documents | passport data page, photo, bank statement, letters. Each type is listed per service and country; ask for nothing else |
| Upload | app only, private bucket, virus scan, size and type limits, no file names in logs |
| Access | buyer; chosen vendor after payment and until outcome plus a short period; staff with a typed reason. Short-lived signed links, no download list |
| Audit | upload, view, download, delete: actor, document id, reason, time |
| Retention | proposal: delete 30 days after the outcome or policy end; keep only that a document existed |
| Deletion | scheduled job that removes the stored object and the row's content; open cases pause it |
| AI | documents and their contents are never sent to a model |

---

## 5. Contact, masking, ceiling and vendors

### 5.1 Contact and masking

- Same paid-booking rule: phones stay masked until a payment is verified (`conversation_paid_booking`).
- Ticket and document kinds: no address card. Transfers, car hire and tours: the card shows the pickup or meeting point after payment.
- Booking references and ticket numbers live in structured fields, shown on booking screens, not typed into chat. Add them to the set-aside patterns only after tests show masking damages them.
- Passport, ID and date-of-birth patterns are masked in chat in every state, paid or not.
- Relay mode works as today. Autopilot and Assist should not negotiate fares in the first release.

### 5.2 Buyer ceiling

The ceiling on the all-in total stays in `requests.budget_max_minor`, is stripped from every vendor payload (`vendor_safe_json`), and is never in lead cards, chats, templates or model prompts that write to vendors. The buyer sees "Above your limit" on an offer. The vendor is told nothing.

### 5.3 Vendor onboarding

| Service | Proof to ask for (list to confirm with the lawyer) |
|---|---|
| All | business registration, verified identity, bank account |
| Flights | travel agency licence; airline or ticketing-system accreditation or a named consolidator |
| Ground tickets | operator or authorised agent letter |
| Hotel, short-let | ownership or management authority |
| Transfers, car hire | driver licences, vehicle papers, insurance |
| Tours | tour operator registration |
| Visa | agency registration; a signed statement of no approval promise |
| Insurance | insurance broker or agent licence, named insurer |

Uses `regulated` and `required_documents` on each service, which the vendor review screen already reads. Accreditation expiry dates need a new field and a reminder.

### 5.4 How vendors quote and deliver

A structured offer form per kind (app). WhatsApp vendors get the lead and a link to the form; free-text prices are not accepted for flights. Ticket upload is in the app only.

### 5.5 Performance measures

Time to first offer; offers chosen; tickets issued on time; corrections caused by the vendor; "not issued" count; cancellations by the vendor; dispute rate; document review time. Shown to staff first. Nothing penalises a vendor automatically.

---

## 6. Admin switches

- Table `service_switches(category_slug, service_slug, enabled, updated_by, updated_at)`; `service_slug = ''` is the category switch. Migration inserts all nine rows **off**.
- A service is available only if the category and the service are both on. Categories with no category row are unaffected.
- `admin_set_service_switch(category, service, enabled, reason)`: checks `admin_super` inside, reason required to turn on (`admin_reason_clean`), one `audit_log` row per change, nothing when unchanged. Same shape as migration 212.
- `admin_get_service_switches()`: state, last change, who, reason. Screen `/service-switches`, like Agent modes.
- `public_service_switches()`: readable signed out, returns only the off and on flags.

**Server refusal (the important part).** The Assist switch had a hole because only one entry point checked it. Here the check is a trigger on the tables, so every path is covered (`buyer_create_request`, `request_create`, `request_create_stub`, WhatsApp, assistant tools):

| Guard | Refuses | Message |
|---|---|---|
| Insert on `requests` and `request_items`, and a change of their category or service | a switched-off service | "This service is not available right now." |
| Vendor service selection save | not refused: vendors may still be added to requests already made (decision 4) | |
| Matching | new matching for requests created while the service is off (none can be) | n/a |

Requests and bookings already created carry on: their messages, payments, ticketing and matching are not blocked.

**Hidden when off:** app service lists and search, WhatsApp lists and free-text matching, public pages and sitemap, vendor onboarding pickers, assistant suggestions. Web pages are static exports, so they read `public_service_switches()` in the browser and hide travel content until it answers "on".

---

## 7. Risks and open legal questions

For a lawyer and Flutterwave. No conclusions are given here.

**Money**
1. May AskAlert collect the full fare and pass it to an agent? Is any licence needed for that?
2. Does Flutterwave allow airline ticket, visa service and insurance premium sales on the current account type? Any category approval, reserve or settlement delay?
3. Who bears card chargebacks on an issued, non-refundable ticket?
4. How are refunds timed when the airline refunds the agent weeks later?
5. How does VAT apply to the fare, the premium, government fees and the service fee?

**Personal data (Nigeria Data Protection Act and rules)**
6. Lawful basis and consent wording for passport, date of birth, financial documents and children's data.
7. Cross-border transfer: airlines, embassies, and where the database and files are hosted.
8. Retention periods, breach notification, whether a data protection impact assessment or registration is needed.
9. Is AskAlert controller, processor or joint controller with vendors?

**Per service**

| Service | Questions |
|---|---|
| Flights | Who may sell or broker air tickets? Aviation authority licence, agency accreditation, rules for a marketplace listing agents; passenger-rights duties; how fares must be advertised |
| Bus, train, ferry | May third parties resell these tickets? Operator authorisation |
| Hotel, short-let | Permits for short-lets (state level); caution deposit handling; liability for a property not as described |
| Transfers, car hire | Commercial transport permits, driver and vehicle requirements, insurance and accident liability |
| Tours | Tour operator registration; package cancellation duties; liability for injury |
| Visa | Who may give visa or immigration help? Embassy rules on agents; misrepresentation and forged document risk; duties if a document looks false |
| Insurance | Who may sell, broker or advertise insurance? Insurance regulator licence; whether a referral fee is allowed; required disclosures; who handles claims |

**Advertising:** may we say "Verified vendors" for accreditation? What may be said about price, availability and visa success?

**Product risks:** fare expires during payment; vendor takes payment and cannot issue; wrong names on non-changeable tickets; fake ticket uploads (check the reference with the airline or operator during the pilot); document leaks; vendors asking for passports in chat.

---

## 8. Build plan

List `supabase/migrations` first and take the next free numbers. Every migration has a rollback. Every new function checks the caller and is granted explicitly. Tables get RLS.

### Slices

| # | Slice | Migrations | Screens | Tests | Main files touched |
|---|---|---|---|---|---|
| 0 | **Switches and catalog entries (all off)** | switches, triggers, `booking_kind` columns | admin Service switches | every entry point refused when off; audit; rollback; lists hide | new migration; `packages/catalog/src/schemas.ts`, `seeds/travel-tour.json`, `seeds/index.ts`; `packages/conversation/src/machine.ts`, `free-text.ts`; `new-request-flow.tsx`; `onboarding-wizard.tsx`, `services-step.tsx`; `sitemap.ts`; `admin-shell.tsx` |
| 1 | **Kind plumbing** | stage plan by kind; guards against inspection, skip, address card | none | every visit scenario still passes; visit actions refused on other kinds | booking state migrations; `packages/core/src/booking-copy.ts` |
| 2 | **scheduled_service** | confirmed stage, cancellation window on quote | offer form, booking timeline | app and WhatsApp full journey | `booking-copy.ts`, `booking-wa.ts`, vendor offer form, `request-detail-view.tsx` |
| 3 | **Secure data and files** | traveller, documents, access log, retention job, private bucket | traveller form | no client read; audit; deletion; nothing in logs or push | new Edge Function; new components; `mask-contact.ts` |
| 4 | **Ticket money** (needs written approval: payment code) | quote components, fee-only commission, short invoice expiry, late payment case | invoice lines | split totals in kobo; expiry; late payment | `split_payment`, `purpose-registry.ts`, `invoice-line-items.tsx` |
| 5 | **travel_ticket** | offers, ticketing stages, deadlines | section 3.7 | journey, correction, not issued | new travel modules; `machine.ts`; admin queue |
| 6 | **document_service** | review stages | upload, review, outcome | per-document review; retention | new modules; admin queue |
| 7a | Airport pickup, car hire | data and copy | | per-service question and offer tests | seed JSON and copy only |
| 7b | Hotel, tours | data and copy | | same | same |
| 7c | Flights | airport list, picker | picker | search, list rows | `packages/geo`, picker component |
| 7d | Ground tickets | data and copy | | same | seed JSON and copy |
| 7e | Visa, insurance | document types per service | | same | seed JSON and copy |

### Order and parallel work

- 0 then 1, one session at a time.
- After 1: **2 and 3 can run in parallel** (booking copy and screens against new secure storage).
- 4 runs alone. 5 needs 2, 3, 4. 6 needs 2, 3.
- 5 and 6 can run in parallel if each keeps its own modules; both add branches to `machine.ts` and `booking-copy.ts`, so one session makes those shared dispatch points first, in slice 1.
- 7a to 7e share `seeds/travel-tour.json`: **run them one at a time**, or split the category seed into one file per service in slice 0, after which they can run in parallel.
- Bundles under `supabase/functions/process-jobs` are generated: only one session regenerates and commits them at a time.

### Minimum pilot slice

The design covers all eight. The smallest first switch-on is **Airport pickup and transfer**: slices 0, 1, 2 and 7a. It needs no identity documents, no new money split and no ticket upload. Flights (the required service) follow with slices 3, 4, 5 and 7c.

### Stays behind switches

The category and every service (off at deploy); traveller and document collection (only with its service on); ticket money rules (only after legal and Flutterwave answers); Assist and Autopilot for travel (off); new WhatsApp templates (until approved by Meta). `WHATSAPP_REPLY_MODE` stays `allowlist` until its existing gate is passed.

---

## 9. Open questions for the owner

Answered in section 0. Still open: AskAlert's fee on tickets if a percentage of the service fee alone is too small (a flat or minimum fee).

## Copy rule

All user-facing strings above avoid the banned payment words and use neutral wording. Every new string must pass `scripts/copy-lint.mjs`.
