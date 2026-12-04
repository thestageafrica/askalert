# AskAlert completion audit (Prompt 61)

Audit date: 2 December 2026. Source of truth is the code in this repository. Live clicks at 360, 390, 768, and 1280 pixels were **not verified** in this pass. Where a behaviour was not opened in a browser, the cell says **not verified**. Where a screen or table does not exist, the cell says **not found**.

No product code was changed.

## How to read status

| Status | Meaning |
| --- | --- |
| Real | Reads or writes Supabase (or Auth) in this build |
| Mixed | Some real data, some mock or local-only state |
| Mock | Browser `localStorage` or hard-coded seed data |
| Placeholder | Page exists and explains that the feature is not built |
| Not found | No route for this step |

---

## 1. Screen inventory

Responsive layout, keyboard focus, and dark mode were **not verified** per screen. Shells use mobile-first Tailwind, 44px targets in many controls, and design tokens. Dark mode classes exist on some auth fields. That is not a pass for every screen.

### Public site (`apps/web`)

| Route | Data | Loading / empty / error / permission | Gaps | Effort |
| --- | --- | --- | --- | --- |
| `/` | Mixed. Categories can come from Supabase when `NEXT_PUBLIC_USE_SUPABASE` is on, otherwise seed data | Landing sections. Empty and error for the hero not verified | “Android app · Coming soon” is intentional. Viewport not verified | S |
| `/plans` | Real copy. Plan cards are code, not a live checkout | Not verified | Does not start a Flutterwave payment | M |
| `/contact` | Real when site pages are loaded from Supabase | Not verified | Not verified | S |
| `/privacy` | Real site-page content, including the speech-to-text sentence in the seed | Not verified | Lawyer placeholders remain in the draft policy | S |
| `/terms` | Real site-page content | Not verified | Draft legal placeholders | S |
| `/offline` | Static | Offline shell only | Not verified | S |
| `/design-system` | Static tokens | Returns not found in production | Dev only | S |
| `/auth/sign-in` | Real Supabase Auth | Loading and error states exist in the auth shell. Not verified in browser | Viewport not verified | S |
| `/auth/sign-up` | Real Supabase Auth | Same | Viewport not verified | S |
| `/auth/forgot-password` | Real Supabase Auth | Same | Not verified | S |
| `/auth/reset-password` | Real Supabase Auth | Same | Not verified | S |
| `/auth/check-email` | Real | Same | Not verified | S |
| `/auth/callback` | Real Supabase session exchange | Error path not verified | Not verified | S |
| `/auth/complete-profile` | Real. Requires a phone on the profile | Redirects if Supabase is off or the user is missing | Not verified | S |

### Buyer app (`/app`)

The `/app` layout always wraps children in `MockStoreProvider`. Requests, quotes, checkout, and chat use that store (`askalert.mock.v1` in `localStorage`). Sign-in itself is real.

| Route | Data | Loading / empty / error / permission | Gaps | Effort |
| --- | --- | --- | --- | --- |
| `/app` | Mixed. Category list can be Supabase. Latest request, search memory, and notify-me are mock | Home has a skeleton. Empty search not fully verified | Continues a mock request, not a Supabase request | M |
| `/app/menu` | Mixed. Mode switch is real auth state. Badges come from the mock store | Not verified | “Quotes” in vendor mode links to leads. “Reviews” links to the profile preview | S |
| `/app/requests` | Mock | List from mock store | Not the `requests` table | L |
| `/app/request/open` | Mock | Static hand-off into a stored mock id | Not verified | M |
| `/app/request/[id]` | Mock | “Request not found” if the id is not in this browser | No live quote compare, no distance, no inspection offers | L |
| `/app/request/[id]/success` | Mock | Not verified | Explains a mock booking | M |
| `/app/request/done` | Mock | Not verified | Not a server confirmation | S |
| `/app/new/[category]` | Mixed. Catalog questions can use seeds or Supabase categories. Submit writes the mock store | Step validation exists in the flow. Not verified at each width | No photo or voice-note upload on this flow. No inspection-required branch | L |
| `/app/chats` | Mock | Empty state from mock chats | Not `threads` / `messages` | L |
| `/app/chat/open` | Mock | Not verified | Not verified | S |
| `/app/chat/[id]` | Mock | “Chat not found” | No vendor thread, no masking notice tied to a real booking | L |
| `/app/notifications` | Mock seed in memory | Mark read is local | Table `notifications` exists and is not read here | M |
| `/app/plan` | Mock purchase (`completeMockPurchase`) | States exist in the view | Copy says “Mock payment only. Paystack will replace this later.” | M |
| `/app/account` | Mixed. Profile, phone, sign-out, and deletion call Supabase when configured. Name edits also touch the mock account | Permission via `RequireAuth` | Notification preferences and data export not found on this screen | M |
| `/app/saved` | Placeholder | Empty copy only | Save vendor is not found | M |
| `/app/invoices` | Placeholder | Empty copy only | No invoices table | L |
| `/app/disputes` | Placeholder | Empty copy only | No claims table. No “Fault returned” control | L |
| `/app/help` | Placeholder | Points at `/contact` | No FAQ and no support-ticket form | M |

### Vendor app (`/vendor`)

Onboarding, leads, bookings, availability, and rate cards persist in `localStorage` (`vendor-store`). Seed leads ship in `mock-leads.ts`.

| Route | Data | Loading / empty / error / permission | Gaps | Effort |
| --- | --- | --- | --- | --- |
| `/vendor` | Mock | Dashboard counts come from the local store | Today’s tasks are not Supabase leads | L |
| `/vendor/onboarding` | Mock, with a submit path that can create a `vendor_profiles` row | Wizard steps exist. Not verified | Payout step says “Paystack verification comes later.” | L |
| `/vendor/leads` | Mock seed | Filters and empty states exist in the inbox component. Not verified | Does not read `vendor_leads` | L |
| `/vendor/bookings` | Mock. Seed list is empty | Empty state is real copy | Does not read `bookings` | L |
| `/vendor/availability` | Mock. “Changes save on this device.” | No error state found | Not a shared calendar | M |
| `/vendor/earnings` | Placeholder empty state | Empty only | Copy says payouts “will appear here with Paystack” and mentions “held amounts” | M |
| `/vendor/services` | Mock draft plus catalog seeds | Not verified | Not admin-approved services from the server | M |
| `/vendor/rate-cards` | Mock | “Service not found in catalog” | Not verified | M |
| `/vendor/profile` | Mock preview | Not a public vendor page backed by `vendor_profiles` | Reviews are not found. Menu item “Reviews” lands here | M |
| Vendor WhatsApp linking screen | Not found | — | Tables `vendor_whatsapp_links` and `vendor_whatsapp_link_codes` exist. No `/vendor` screen reads them | M |
| Vendor reviews screen | Not found | — | No reviews table | M |
| Vendor documents expiry screen | Not found as its own route | Documents are a step inside onboarding | Virus scan is a stub (`documents.ts` always “queued”) | M |

### Admin (`apps/admin`)

| Route | Data | Loading / empty / error / permission | Gaps | Effort |
| --- | --- | --- | --- | --- |
| `/` | Mixed. Category counts from the admin store. Headline numbers are hard-coded (128 vendors, 46 requests, 31%) | Copy says “mock numbers for Phase 1” | Not a live operations count | M |
| `/sign-in` | Real Supabase Auth plus admin role | Not verified | MFA enforcement not re-tested here | S |
| `/vendors` | Real. `useOpsStore` loads vendors through Supabase | Loading flag exists. Permission via `canReviewVendors` | Not verified at 360px | M |
| `/vendors/[id]` | Real review of a vendor profile | Not verified | Not verified | M |
| `/users` | Real admin user list | Not verified | Not verified | S |
| `/users/[id]` | Real | Not verified | Not verified | S |
| `/audit` | Real audit rows from ops store | Not verified | Not verified | S |
| `/categories` | Admin category store | Not verified | Overlaps `/catalog` | M |
| `/categories/[id]` | Editor. Can say “Version saved in memory (mock mode).” | Not verified | Escrow fields still on the category editor | M |
| `/categories/edit` | Same family | Not verified | Not verified | M |
| `/catalog` | **localStorage** (`catalog-admin.ts`), seeded from code | Ready flag exists | Does not write the Supabase catalog the public site reads | L |
| `/areas` | **localStorage** (`geo-admin.ts`) | Not verified | `geo_nodes` is the live geography table. This screen does not write it | L |
| `/whatsapp` | Real Live WhatsApp desk. Threads, media, take-over, notifications | Loading, empty, and send errors exist. Verified in daily use, not re-measured at 360px this pass | Transcript quality varies. Old notes are not backfilled | S |
| `/templates` | Real `whatsapp_templates` | Not verified | Meta approval is an operations step, not a missing screen | S |
| `/simulator` | Local capture simulator | Not a live webhook | Fine as a tool. Not a buyer journey | S |
| `/notifications` | Real `admin_notifications` | Not verified this pass | Buyer and vendor bells are a later prompt (66) | S |
| `/payments` | **localStorage** (`payments-admin.ts`) | Not verified | Not Flutterwave settlements | L |
| `/provider-settings` | Local payments settings. Hint text “events=mock” | Not verified | Not found as live provider config in Supabase | M |
| `/plans` | Admin plan editor. Confirm whether saves hit `plans` — screen exists; full write path not re-traced | Not verified | Not verified | M |
| `/usage` | Can show “No mock users.” | Not verified | `usage_events` exists. This screen is not confirmed as that table | M |
| `/cost` | Settings-style cost view | Not verified | Not verified | M |
| `/cost/settings` | Unit costs | Not verified | Not verified | S |
| `/settings` | Desk and admin settings | Not verified | Not verified | S |
| `/public-pages` | Real `site_pages` family | Not verified | Not verified | S |
| `/public-pages/header` | Real | Not verified | Not verified | S |
| `/public-pages/privacy` | Real | Not verified | Not verified | S |
| `/public-pages/terms` | Real | Not verified | Not verified | S |
| `/public-pages/contact` | Real | Not verified | Not verified | S |
| `/requests` | Placeholder | None | “Live asks, quotes and booking outcomes” are not on this page | L |
| `/disputes` | Placeholder | None | Claims are not found | L |
| `/payouts` | Placeholder | None | No payout ledger screen | L |

---

## 2. Journey matrix

| Step | Status | Evidence |
| --- | --- | --- |
| Buyer sign up | Working | `/auth/sign-up`, Supabase Auth, `/auth/complete-profile` |
| Buyer mode switch | Working | `menu-view.tsx` calls `switchTo` |
| Buyer create request in `/app` | Mock | `new-request-flow.tsx` calls `createRequest` on the mock store |
| Buyer create request on WhatsApp | Working | Capture writes `requests` with `request_source=whatsapp`. Separate from `/app` |
| Buyer sees quotes in `/app` | Mock | Quotes are built inside the mock request flow |
| Buyer books | Mock | `checkout-sheet.tsx` calls `markBooked` |
| Buyer pays with Flutterwave sandbox | Not found | No Flutterwave call in `apps/web`. Plan screen is a mock payment and names Paystack |
| Buyer chats with a vendor in `/app` | Mock | `chat-view.tsx` |
| Buyer confirms the job | Not found | No “Job done” control wired to `bookings` |
| Buyer invoice | Placeholder | `/app/invoices` |
| Buyer review | Not found | No review route or reviews table |
| Buyer claim | Placeholder | `/app/disputes`. No claims table |
| Buyer settings | Partial | Account, phone, sign-out, deletion are real. Plan purchase is mock. Export is not found |
| Vendor onboarding | Partial | Wizard is local. A profile row can be submitted for admin review |
| Vendor approval | Working in admin | `/vendors` reads Supabase and can approve |
| Vendor lead inbox | Mock | Seed leads in `localStorage`, not `vendor_leads` |
| Vendor quote (rate card and custom) | Partial | Rate-card maths exist on the vendor editor. Sending a quote to a real buyer request is not found |
| Vendor booking management | Mock | `/vendor/bookings` |
| Vendor availability | Mock | This device only |
| Vendor earnings | Placeholder | Paystack sentence. No rows |
| Vendor reviews | Not found | Menu links to `/vendor/profile` |
| Vendor WhatsApp linking | Not found | Tables exist. No screen |
| Admin vendor review | Working | `/vendors`, `/vendors/[id]` |
| Admin catalog | Mock | localStorage. Public categories can still be read from Supabase |
| Admin geography | Mock | localStorage. `geo_nodes` is separate |
| Admin Live WhatsApp | Working | `/whatsapp` |
| Admin notifications | Working | `/notifications` |
| Admin payments | Mock | localStorage console |
| Admin claims | Placeholder | `/disputes` |

---

## 3. Data and security

### Tables that exist and matter

`requests` and `bookings` exist (`20260334000001_mission_engine.sql`). `vendor_profiles` exists. `vendor_leads` and WhatsApp link tables exist. WhatsApp, plans, usage, notifications, and site pages exist.

### Not found

These names do not appear as `create table` in `supabase/migrations`:

- `quotes`
- `payments`
- `payment_events`
- `reviews`
- `claims`
- `invoices`

The buyer and vendor screens that need them are mock or placeholder.

### Inconsistent

| Item | What the code does |
| --- | --- |
| Catalog | Public `/app` can read Supabase categories. Admin Catalog manager persists to `localStorage` |
| Geography | `geo_nodes` is the database. Admin Areas persists to `localStorage` |
| Vendor leads | `vendor_leads` is in the database. `/vendor/leads` uses seed data in the browser |
| Bookings | `bookings` is in the database. `/vendor/bookings` uses the local store |
| Notifications | `notifications` is in the database. `/app/notifications` uses an in-memory seed |
| Payments admin | No payments table. Screen stores a JSON blob in `localStorage` |

### Security and privacy

| Issue | Notes |
| --- | --- |
| RLS | Policies exist on the WhatsApp, account, and media tables. A full pass as buyer, vendor, admin, and anonymous was **not** run in this audit |
| Secrets in the repo | Not found in source. `.env.example` has blanks. Do not put the service role on Cloudflare Pages |
| Personal data in logs | WhatsApp worker and `process-jobs` are written to log ids and error codes, not transcript text. Not re-audited line by line in this pass |
| Mock stores | Request text, chat text, and vendor onboarding drafts (including a payout account number) sit in `localStorage` on the device |
| Unauthenticated product routes | Auth pages and the public site are public. `/app` and `/vendor` use `RequireAuth` when Supabase is configured. Admin uses an admin session. Not re-tested by logging out in this pass |
| Speech-to-text | Worker is deployed. A voice note can return `unauthorized` if `WHATSAPP_STT_API_KEY` does not match the Worker secret. Quality is uneven. That is expected until the buyer confirms the details |

---

## 4. Inconsistencies

| Kind | Where |
| --- | --- |
| Paystack leftover | `plan-view.tsx` (“Paystack will replace this later”), vendor onboarding payout step, `/vendor/earnings` |
| Escrow wording | Checkout sheet still has an escrow banner path. Category editor still edits escrow percents. Earnings empty state says “held amounts” |
| Duplicated catalog UI | `/categories` and `/catalog` |
| Hard-coded dashboard | Admin home: 128 vendors, 46 requests, 31% |
| Mock payment | `/app/plan` button “Confirm mock payment” |
| Reviews label | Vendor menu “Reviews” opens the profile preview |
| Quotes label | Vendor menu “Quotes” opens leads |

Copy-lint was not re-run as a separate command in this audit. The Paystack and “held amounts” strings are visible in source.

---

## 5. Punch list

### P0 — blocks a real Lekki booking

1. **Buyer `/app` request, quote, book, and chat are mock.** They do not read or write `requests`. A signed-in buyer cannot run the real marketplace loop. Prompt 68 is a hotfix only: a new ask with stored quotes is saved as `quotes_ready` before the page reload, and a reload still shows those quotes. Prompt 64 replaces this mock store.
2. **Flutterwave checkout is not in `apps/web`.** The only payment control found is a mock button that still names Paystack.
3. **Quotes, payments, reviews, claims, and invoices tables are not found.** Bookings exist in the database and are unused by the vendor screen.
4. **Vendor leads and bookings are browser seeds.** Approving a vendor in admin does not fill `/vendor/leads`.
5. **Admin cannot run requests, claims, or payouts.** Requests are closed by Prompt 74 (scenario `50-admin-requests`). Claims and payouts are still placeholders, and the payments console is `localStorage`.

### P1 — important before a public launch

1. Point Admin Catalog and Areas at Supabase (`service_catalog` / `geo_nodes`), or remove the localStorage editors so staff do not edit a private copy.
2. Vendor WhatsApp linking screen is not found. The tables exist.
3. Replace Paystack and “held amounts” copy on plan, onboarding, and earnings.
4. Buyer invoices, disputes, saved vendors, and help are placeholders.
5. Vendor earnings and reviews are not real screens.
6. Buyer notifications should read `notifications`, not the in-memory seed.
7. Admin home metrics should come from the database. Closed in code by Prompt 74: the dashboard reads `admin_ops_summary`, and scenario `50-admin-requests` checks each figure moves by what was added. Not clicked in a browser yet.
8. Keep WhatsApp in allowlist until the desk checks stay healthy.

### P2 — polish

1. Speech-to-text will miss Pidgin, Yoruba, and place names. Keep the confirm step. Test more real notes before tuning language hints.
2. Verify every main screen at 360, 390, 768, and 1280, including keyboard focus and dark mode.
3. Design-system route is already hidden in production.
4. Android app “Coming soon” on the public home is fine for Phase 1.

---

## 6. Recommended order

1. Stay on WhatsApp allowlist.
2. Add the missing money and job tables (quotes, payments, reviews, claims, invoices) only as part of the buyer and vendor prompts, with Flutterwave sandbox as the payment path. Do not add another mock layer.
3. Replace the buyer mock store for requests, quotes, checkout, and chat (Prompt 64).
4. Replace the vendor local store for leads, quotes, bookings, and earnings (Prompt 65). Wire leads to `vendor_leads` and bookings to `bookings`.
5. Point admin catalog, geography, requests, payments, and disputes at the same database (can start inside 64 and 65 where those screens block the journey).
6. Then user notifications (Prompt 66) and launch hardening (Prompt 67).

Catalog restructure (Prompt 62) and inspection jobs (Prompt 63) should land before the buyer flow is finished, or the new request flow will be rebuilt twice.

---

## 7. Founder checklists

### Before calling the buyer app real

- [ ] Create a request on `/app` and see the same row in Supabase `requests`
- [ ] Receive a quote that is not stored in `localStorage`
- [ ] Pay a sandbox Flutterwave charge and see a payment row
- [ ] Open the chat from that booking and refresh without losing it
- [ ] Confirm the job, then see an invoice
- [ ] Open a claim from that job
- [ ] No screen says Paystack or “mock payment”

### Before calling the vendor app real

- [ ] Finish onboarding on a phone and see `vendor_profiles` update (database side proven by `51-journey` "Journey A, steps 1 and 2"; phone walkthrough not run)
- [ ] Get approved in admin and see that status in the vendor app (database and notification proven by `51-journey` "Journey A, steps 4 to 6", which checks the "You are approved" message and its link; the vendor screen was not clicked)
- [ ] Receive a lead that matches `vendor_leads`, not the seed list
- [ ] Send a rate-card quote and a custom quote
- [ ] See the booking after the buyer pays
- [ ] See earnings that match the payment split
- [ ] Link WhatsApp from a screen that writes `vendor_whatsapp_links`

### Before calling admin real

- [ ] Catalog edits change what a buyer sees on `/app`
- [ ] Area edits change Lekki Phase 1 matching
- [ ] Requests list shows the WhatsApp request and the in-app request (data proven by `50-admin-requests` "queue: every column" and "queue: a WhatsApp request keeps its own reference"; screen not clicked)
- [ ] Payments list shows the sandbox charge
- [ ] A claim appears on `/disputes`
- [ ] Dashboard numbers match the database (proven by `50-admin-requests` "operations numbers"; screen not clicked)

### Already true

- [x] Buyer can sign up and sign in
- [x] Buyer can switch toward vendor mode
- [x] Admin can open a vendor and review them
- [x] Live WhatsApp desk shows threads, voice notes, and a transcript when the Worker key matches
- [x] Admin notification centre exists

## Phase 8: Prompts 69 and 70 (vendor profile, documents, scanner)

- Vendor onboarding saves to the database. The ID number is encrypted. Status cannot be changed by the vendor.
- Vendor documents are real: private bucket, 2 MB limit, JPEG, PNG, WebP or PDF, checked by content.
- Scanning uses ClamAV in apps/scanner. It is not live until the steps in DEPLOY.md, Document scanner, are done.
- With no scanner, uploads still work. The file shows 'Not scanned. A person will check it.' and admins see the reason.
- Migrations: 20260358000001, 20260359000001, 20260359000002, 20260360000001. Down steps are in supabase/rollbacks.
- All services page: Start Request opens at step 2 (category type).

## Phase 8: Prompts 71 to 75 (verification, admin review, requests, gate)

Prompts 71 to 75 are built and deployed to production (`askalert`), with follow-up fixes for camera permissions, BytID CORS, and vendor business description.

- Migrations applied on production: `20260358000001` through `20260365000001`.
- Edge Functions deployed on production: `vendor-identity-check`, `send-vendor-status-email`, `send-auth-email`, `process-jobs`, `ingest-webhook`.
- Admin review, status feedback and the requests desk are in DEPLOY.md. Rollback files are in `supabase/rollbacks`.

### Gate result (Prompt 75)

- `pnpm verify:db`: 166 passed, 0 failed (53 migrations replayed on a throwaway Postgres, plus real Deno Edge Function checks).
- Playwright + axe browser checks (`apps/web/e2e/`): 8 of 8 passed across `mobile-390` and `desktop-1280` viewports.
- `pnpm typecheck`, `pnpm lint`, and `pnpm test`: all passing across the workspace.

### What the gate and live testing found and fixed

- **A replaced document still blocked approval.** A rejected or expired file blocked approval for good, and nothing could remove it. Fixed in `20260364000002_document_replacement_blockers.sql`, mirrored in `documentApprovalBlockers()`. Proven by `51-journey` "Journey C: an expired document stops counting…" and two unit tests in `vendor-documents.test.ts`.
- **Small orange text failed WCAG contrast.** Swapped `text-orange-600` to the brand `--orange-text` token (`orange-700` light, `orange-400` dark) across web and admin.
- **Invalid `<p>` inside `<dl>` on the ask wizard summary.** Moved the empty-state `<p>` outside `<dl>`.
- **Camera blocked on live site despite browser permission.** `apps/web/public/_headers` and `security-headers.ts` sent `Permissions-Policy: camera=()`. Changed to `camera=(self)`.
- **BytID face check unreachable from browser.** `vendor-identity-check` CORS lacked `apikey` and `x-client-info` (sent by `supabase.functions.invoke`) and only allowed `www.askalert.com` (not apex `askalert.com`). Also `BYTID_API_KEY` had not been pushed to Supabase production secrets.

### Gaps closed, with the test that proves each one

| Gap | Proof | Browser check |
| --- | --- | --- |
| Sandbox plumbing ask stayed in "Asking vendors" and lost quotes on reload | `apps/web/e2e/journey-b-inspection.spec.ts` "Journey B: a plumbing ask shows the inspection offer, survives a reload, and shows the code only after the visit fee" | Passed (390 and 1280 px) |
| Accessibility on buyer ask, wizard, vendor onboarding and vendor home | `apps/web/e2e/journey-b-inspection.spec.ts` "Accessibility: the buyer ask and the sandbox wizard screens" and `apps/web/e2e/accessibility-vendor.spec.ts` ("Accessibility: vendor onboarding", "Accessibility: vendor home") | Passed (390 and 1280 px) |
| Vendor onboarding was local only | `51-journey` "Journey A, steps 1 and 2" (rows in `vendor_profiles` and `vendor_documents`, business fields saved) | Database harness (sandbox UI checked by axe) |
| A vendor with missing files could be approved or submitted | `51-journey` "Journey A, step 3" (submit refused, missing list shown) | Database harness |
| Admin could not ask for one item and wait for the fix | `51-journey` "Journey A, steps 4 to 6" (ask for one item, resubmit, approve, tiers `business`, `id`, `phone`) | Database harness |
| Approval could happen while a file was still scanning | `51-journey` "Journey C: approve is blocked while a file is still scanning" | Database harness |
| A person who is not an admin could approve | `51-journey` "Journey C: a person who is not an admin…" (vendor, stranger, support and read-only all refused) | Database harness |
| Admin could not run requests | `50-admin-requests` (31 tests: queue, detail, nudge, widen, narrow, add vendor, message, cancel, reassign, close, roles) | Database harness |
| Admin home numbers were hard-coded | `50-admin-requests` "operations numbers: every figure moves by exactly what was added" | Database harness |
| Vendor business description saved and shown in admin review | `52-vendor-business-description` (saved by vendor, 500-char limit enforced, returned by `admin_get_vendor`) | Unit + database harness |

### Still open (not closed by any test)

- **Prompt 64 foundation is now in place (local, pending deploy):** added `saved_vendors`, `payments`, `reviews`, `claims`, `support_tickets` and buyer RPCs (`buyer_create_request`, `buyer_cancel_request`, `buyer_accept_offer`, `buyer_confirm_job_done`, `buyer_list_requests`) in `20260366000001_buyer_journey_tables.sql` (proven by `53-buyer-journey.mjs`, 168/168 in `verify:db`). Wired live request creation/loading in `/app`, replaced `/app/saved`, `/app/invoices`, `/app/disputes`, and `/app/help` placeholders with Supabase-backed screens, and removed Paystack / "held amounts" / "mock payment" copy. Remaining in Prompt 64: live Flutterwave checkout wiring on `/app/request`, in-app chat persistence against `threads`/`messages`, photo/voice attachments on `/app/new`, and buyer Playwright journeys for direct-quote and milestone flows.
- **Prompt 65 (vendor leads, quotes, bookings, earnings)** is not built yet.
- **Claims and payouts admin screens** are still placeholders in `apps/admin`.
- **Expired wording.** When an expired passport is the only gap, approve says "missing" (`incomplete:doc:passport_photo`). The admin list says "expired". A later pass could make approve say "expired" too.
- **The scanner is not deployed.** Uploads show "Not scanned. A person will check it." until the Fly.io steps in DEPLOY.md are done.
