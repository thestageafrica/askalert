# AskAlert: Phase 8 prompts (gap closure before real vendor testing)

Run these after Prompt 61 (the audit), and after the 63 inspection work where noted. They close two gaps found in testing:

1. **The sandbox buyer request never leaves "Asking vendors".** The inspection offers are stored but hidden.
2. **Vendor onboarding is local only.** Nothing reaches `vendor_profiles`, the vendor documents bucket, or the admin review. Admins cannot review a real vendor, and Approve is not based on files.

Admin vendor review and admin request management are included, because Prompt 61 found both are placeholders or static.

## Order

1. **68**: sandbox hand-off hotfix. **Decided: run it now**, before 69. It is throwaway once Prompt 64 replaces the mock store. Prompt 64 stays after 75.
2. **69**: vendor profile persistence.
3. **70**: documents and the verification schema.
4. **71**: verification rules by vendor type.
5. **72**: admin vendor review (real data, file-based Approve).
6. **73**: vendor status feedback (what the vendor sees after review).
7. **74**: admin request management.
8. **75**: end-to-end gate for onboarding and request flows.

Prompts 64 and 65 should be run after 75 passes. Use the updated checklist below, not the old one.

## Shared context block (paste at the top of every Phase 8 prompt)

```
Context for Phase 8 (read first):
- Read COMPLETION_REPORT.md, Product Spec sections 39, 47, 51, 52 and 53, and Prompts 26, 27, 48, 62, 63 and 64 in the Phase 1 pack. Section 27.1 colours are placeholders. The live brand is Prompt 3: navy, orange, Plus Jakarta Sans, tokens only.
- INSPECT THE REPOSITORY FIRST. Names in these prompts may differ from the real ones. List what you found, adapt, and tell me about any mismatch before changing things.
- Extend tables that already exist. vendor_profiles, vendor_documents, vendor_rate_cards, vendor_payout_details and the private vendor-documents bucket already exist. Do not create a second copy of any of them.
- The apps are static exports (Cloudflare Pages). Do NOT use dynamic routes with dynamicParams = false for live records. Use query-string detail pages, for example /vendors/detail/?id=<uuid>, or client-side loading. Keep the trailing slash the static export already uses.
- Mock stores must not hold real data. Do not put any personal data, identity numbers or payout account numbers in localStorage or sessionStorage. Use Supabase with RLS.
- Privacy: never log names, phone numbers, NIN/BVN, account numbers, file names or message text. Log ids and error codes only.
- Money: integers in kobo, with a currency code. Copy: no escrow, hold, protected, or Paystack wording (copy-lint). Payments are Flutterwave (Prompt 48). Payout verification waits for Flutterwave subaccounts.
- Roles: use the existing helpers in @askalert/db. The database stores admin_super, admin_operations, admin_support and admin_readonly. The admin UI says super_admin, operations, support and read_only. Do not add a second role list.
- Screen standard: use the existing vendor shell, admin shell, and packages/ui. Do not invent a pale form page. Each screen has an orange eyebrow, a large extrabold title, one short sentence, and one primary action. Primary buttons are the existing orange pill with navy text, at least 44px tall. Never put small white text on orange. Status is a chip, not a raw enum. Phone layouts are stacked cards. From 768px up, queues are real tables. Empty states say what to do next. Document slots keep the orange outline until the file is in, with one line on why the file is needed. Dark mode uses the navy surfaces already in the theme. Admin review is a decision desk: name and tier at the top, checklist in the main column, file previews beside it. Trust copy is "Verified" and "Paid on AskAlert".
- Test at 360, 390, 768 and 1280 px, in light and dark mode, with keyboard access.
- Ask before adding a dependency. Playwright is named in Prompts 34, 63, 64 and 75 and is not installed.
- Run lint, typecheck and tests. Report the migrations and every file changed.
```

---

## Prompt 68: Sandbox hand-off hotfix (P0)

```
Fix the buyer request hand-off so a sandbox request reaches its quotes. Smallest safe change.

Known bug: createRequest saves the ask with status 'asking' and schedules 'quotes_ready' after 1.2 seconds. navigateStatic then does a full page load, which cancels the timer. request-detail-view.tsx hides quotes, including inspection offers, while the status is 'asking' or 'searching'. The mock key askalert.mock.v1 is in sessionStorage, not localStorage.

1. Make the status change happen BEFORE navigation, or make the detail page render stored quotes and inspection offers whatever the status is, with a clear 'Quotes are arriving' banner for 'asking'. Prefer the first option: write the status transition synchronously in createRequest, then navigate.
2. Show the inspection cards from Prompt 63 (visit fee, 4-digit code, the quote) when the stored data contains them.
3. Do not use a timer to change status across a page load. Any delayed change must be stored state that survives a reload.
4. Test: submit a plumbing request, then hard-refresh the detail page. The inspection offer and fee must still be visible.
5. Add a COMPLETION_REPORT.md note that this is a hotfix, and that Prompt 64 replaces the mock store.
```

## Prompt 69: Vendor profile persistence (P0)

```
Persist the vendor onboarding wizard to the database. Today it writes only to localStorage (vendor-store) and marks a draft 'pending_review' on the device. Nothing inserts vendor_profiles.

1. Extend public.vendor_profiles. Do not add a second profile table. Keep entity_type. Map the wizard's "business" choice to registered_business in the product copy, and keep the stored value as business unless you add a check constraint that still accepts the existing individual and business rows.
   - Keep display_name. Add legal_name and date_of_birth.
   - Home address is required for both individual and registered business (Prompt 71). Add home_address. Keep business_name and add business_address. business_name and business_address are required when entity_type is business.
   - nin_last4 and bvn_last4 only. The full NIN or BVN is not stored in plain text (Prompt 71). Autosave must send the number to the encrypting function and must not write it to localStorage, sessionStorage, or a plain column.
   - Guarantor fields are Prompt 71.
   - status already allows draft, pending_review, approved, rejected and suspended. Add needs_info. Do not replace the enum with a new one.
   - Add review_reason, review_requested_at, reviewed_at and reviewed_by.
   - verification_tiers is already an array of phone, id, business and trusted. Do not add a second singular column. Prompt 72 is the only writer of that array.
   - Add payout_status: not_started, pending, verified, failed. This prompt does not collect a full account number.
2. Use the tables that already exist before creating new ones. vendor_rate_cards and vendor_payout_details exist. Area coverage is area_slugs on vendor_profiles today, and vendor_services, vendor_rates and vendor_service_areas may already exist from the catalog work. Inspect them. Add a child table only when the column is missing. Weekly hours and blackout dates are already jsonb and date[] on vendor_profiles. Keep those unless a child table is already the source of truth.
3. Autosave: each wizard step saves to the database when the user taps Next, and when a field loses focus after a short delay. Show Saved and Could not save, retry. A signed-in vendor resumes the same draft on another device. Server checks are SQL constraints plus the same Zod schema the wizard uses, called from the app or an Edge Function. Do not claim Postgres runs Zod.
4. Submit: the wizard calls one RPC, submit_vendor_profile(), which validates every required field server-side with Zod-equivalent rules and sets status to pending_review. The client cannot set status directly (RLS and a trigger).
5. Move the existing localStorage drafts into the database once, when a signed-in user opens the wizard, then clear the local copy. Do not migrate account numbers.
6. Payout: store the bank name and the last 4 digits only, in vendor_payout_details. Do not persist the full account number. Show "Bank details will be checked when payments go live." Remove every Paystack phrase. Flutterwave subaccounts arrive with Prompt 48, not in this prompt.
7. Tests: RLS (a vendor cannot read or write another vendor's row; a vendor cannot set status), autosave, resume on another device (simulated), and submit validation.
```

## Prompt 70: Documents and the verification schema (P0)

```
Make vendor documents real: stored, scanned, linked to the vendor, and viewable by admins.

1. Extend the existing vendor_document_kind enum in a reversible migration. Today it is id, business_proof, licence and portfolio. The app also sends id_selfie, which the database rejects. Map old rows and then use one set of names: government_id (was id), selfie_with_id (was id_selfie), passport_photo, live_face, proof_of_address, business_registration (was business_proof: CAC certificate or RC/BN document), business_address_proof, guarantor_id, work_sample (was portfolio), licence. Keep licence as the existing value if adding an alias would break rows. live_face is a camera capture, not a file the vendor picks from their gallery.
2. Alter public.vendor_documents. Do not create a second documents table. Add the missing columns: sha256, status (uploaded, scanning, scan_not_configured, clean, rejected, expired), scan_result, expires_at, reviewed_by, reviewed_at, reviewed_outcome, review_note. The table already has vendor_profile_id, owner_user_id, kind, file_name, mime, bytes, storage_path, scanned and created_at. RLS: the vendor inserts and reads their own rows. Admins read through an audited function.
3. The private bucket vendor-documents already exists. Keep it private. New paths: <vendor_id>/<kind>/<uuid>.<ext>. The vendor writes only in their own folder. No public read. Admin previews use signed URLs that expire in 5 minutes, created through an audited RPC.
4. Upload: compress images on the device, validate MIME type by content (not only extension), max 5 MB, JPEG, PNG, WebP or PDF only. Write the row, then upload, then set status 'uploaded'. Handle a failed upload with a retry and no orphan rows.
5. Scanning: replace the stub that marks every file clean. If no scanner is configured, set status to scan_not_configured and say so on the review screen. A person can still review and approve the vendor. Do not block the first real vendor test on a scanner that does not exist. When a scanner is configured, status moves uploaded, then scanning, then clean or rejected, and Approve is blocked while a required file is scanning, rejected, or expired. Add the pgmq job and an admin scan-status chip. Never set scanned = true without a real result.
6. Expiry: documents may have expires_at (for example a licence). Show reminders before expiry.
7. Tests: RLS for vendor_documents, storage policy (cross-vendor read denied), signed-URL expiry, content-type checks, the enum migration up and down, scan_not_configured does not pretend the file is clean, and Approve is blocked while a configured scan is still running.
```

## Prompt 71: Verification rules by vendor type (P0)

```
Enforce the verification rules in code, on the server, not only in the wizard. This is the rule set agreed in the review, with the decisions below.

Rules by account type (both types):
- Government ID (government_id) AND a selfie holding that ID (selfie_with_id) AND a separate passport_photo.
- A typed home address is required for an individual. It is also required for a registered business, because the owner is a person. The proof_of_address file is not required for every vendor. See the home-visit rule below.

Registered business adds:
- business_registration (CAC certificate or RC/BN document) and business_address_proof for the business address.
- rc_or_bn_number (text, required). Store it.
- The owner's legal name must match the name on business_registration AND on government_id. Do the match in the admin review (Prompt 72) with a checklist. Do not auto-approve.

Presence checks (decided): guarantor, proof_of_address, and work_sample are required when a selected service has presence checks switched on. The admin can switch this on or off per category and per service at any time. A service setting wins over its category. If neither is set, the default is on for inspection_type home_visit or site_measure, and off otherwise.

Seed the switch on for: every home_visit and site_measure service (plumbing, electrical, AC repair, fridge repair, solar, generator, carpentry); the whole beauty-at-home category; the whole security category; and the tutors service home-lessons. Leave online-lessons, tailoring, events, workshop diagnostics, and car rental off. CCTV monitoring stays on with the rest of security until an admin switches that service off.

Store the switch on the catalog category and service that the server reads. The admin Catalog screen must save it to that same source. A browser-only catalog draft is not enough, because vendor_requirements_met() has to see it. Super admin and operations may change it. Turning it off does not delete documents already uploaded.
- guarantor: name, phone (E.164), relationship, and guarantor_id upload. Store the phone encrypted, plus the last 4. Reveal the full number only through the audited function.
- proof_of_address: one file for the home address, and only under this rule.
- work_sample: at least one file under this same rule, not only for electrical or generator.

Regulated services (the catalog flag from Prompt 41): require the service's required_documents (for example licence). One file per required document kind, not a shared 'trade evidence' slot.

NIN and BVN:
- Do not store the full number in plain text. Store it encrypted (pgcrypto or application-level envelope encryption, key in server secrets), plus last 4 digits. Never show it to buyers. Never log it.
- Identity provider is IDAnchor at idanchor.com (NIN, VIN, or phone search). It is not Appdome IDAnchor. Dojah, Prembly, and Smile ID appear only as examples in Spec section 6.3. They are not in the code. Do not build them. The public IDAnchor site does not document a BVN call or a developer API. Do not invent endpoints. Before writing the client, ask for the API docs and a server secret. Call it only from an Edge Function or a Worker. The browser never sees the key.
- A super admin setting, default off, switches the check. Only admin_super can change it. Operations cannot.
  - Off: status is self_declared. The admin confirms the number against government_id by hand in Prompt 72.
  - On: send the check server-side. Store only the result: matched, mismatch, or manual. If IDAnchor is down or the docs are missing, do not reject the vendor. Leave the check for the admin.
- A mismatch does not auto-reject. It sends the vendor to needs_info with a plain-English line. The admin still decides.

Live face check (decided). The app does not have one today. The onboarding control is a file input with capture="user", so a vendor can still upload a saved photo. Replace that for the face step.
- Onboarding requires live_face from the camera only (getUserMedia). No gallery picker. Ask for a short challenge, such as a blink or a turn, and reject the capture if the stream is not a live camera. Explain why: "Buyers see this face before a visit."
- Before any inspection visit, the vendor takes a new live_face. The buyer sees that photo on the inspection screen before they pay the visit fee and before the vendor is due to arrive. The buyer does not get a download. Use a signed URL that expires in 5 minutes. Do not put the photo on the public profile. Keep it for the admin through the warranty window, then delete it.
- A second super-admin setting, face_check_mode, is manual or auto. Default is manual. Only admin_super can change it.
  - Manual: store the capture and show it to the buyer and the admin. A person decides. Do not invent a match score. This mode costs nothing.
  - Auto does not use IDAnchor. IDAnchor is NIN only. Dojah, Prembly, and Smile ID are not the first choice: they do not publish a face-only price, and Smile ID's published SmartSelfie is about $0.10 plus a $50 activation and a $100 wallet.
  - Auto provider: Amazon Rekognition Face Liveness plus CompareFaces. Published price is about $0.015 per liveness check and $0.001 per face compare, with no monthly minimum. Onboarding compares the live face with the government ID photo. Each pre-visit check compares the new live face with the onboarding face. A failed check asks for another capture and leaves the decision with the admin. It does not ban the vendor.
  - Rekognition Face Liveness is not in an African region. The closest published regions are Europe (Ireland) and Asia Pacific (Mumbai). The privacy notice must say the face video is processed outside Nigeria. Keep the images in our private bucket. Do not log them.
  - Optional later, not in this build: Ninja Hosted KYC at ₦300 once per vendor matches a live face to the NIN registry photo. Do not call it on every inspection.
- Secrets: IDANCHOR_* stays for NIN. Face auto uses AWS credentials on the server only. Never NEXT_PUBLIC, never this file, never the browser. Do not log keys or captured faces.

Server rules:
- A function, vendor_requirements_met(vendor_id), returns the missing items for that vendor's type, categories and services. submit_vendor_profile() and approve both call it.
- Submit: blocked when items are missing. Return the list in plain English. Do NOT allow submit with only an ID and selfie.
- Approve (Prompt 72): blocked while any required document is missing, not clean, or expired.

Copy: explain every requirement in plain English on the document step, with examples, and why it is needed ('We check your address so buyers can trust the vendor they book').

Tests: each rule for both types, a plumber with only an ID and selfie is rejected, a home-lessons tutor is rejected without a guarantor, an online-lessons tutor is not asked for one, a registered business without RC/BN is rejected, switching presence checks off for a service removes that requirement, regulated services, expiry, and NIN not returned to the client.
```

## Prompt 72: Admin vendor review, end to end (P0)

```
Build the admin vendor review on real data. Admins must review the vendor who just onboarded.

1. Queue (/vendors): live list from vendor_profiles, filtered by status (pending_review, needs_info, approved, rejected, suspended), account type, category and area. Show days waiting. No hard-coded vendors and no 'documents: []' placeholders.
2. Detail (/vendors/detail?id=<uuid>): a query-string page, not a static route. It shows: profile, account type, legal and display names, addresses, categories, types, services, rate cards, coverage areas, availability, payout status (last 4 only), every document with a secure preview (signed URL, 5 minutes), scan status, the guarantor (audited reveal), and the NIN/BVN check status.
3. Review checklist (required before Approve): government ID matches legal name; selfie holds the same ID; passport photo present; for a registered business, the CAC or RC/BN document shows the same owner name and the number matches; regulated licence checked when the service requires one (licence number recorded). When any selected service has presence checks on, also require: proof of address matches the home address, guarantor was reached (admin records a call date), and the work sample was reviewed. Each item is recorded with the admin id and time. Show the NIN result chip: self-declared, matched, mismatch, or left for a person because the provider is off or down. Show the onboarding live face and the latest pre-visit live face, each opened through a signed URL, and record an audit row when an admin opens one. Show whether face_check_mode is manual or auto.
4. Actions:
   - Approve: only when vendor_requirements_met() is empty and every checklist item is done. Sets status approved and updates verification_tiers. The tier must match the evidence: id needs the ID check, business needs the registration check. Do not offer trusted until Prompt 65 has completed jobs to point at. A missing virus scanner does not block Approve. A configured scanner does: a required file that is scanning, rejected, or expired blocks Approve.
   - Request more information: pick the missing items from a list, write a message to the vendor (masked, no personal data). Sets status needs_info.
   - Reject: required reason and message.
   - Suspend and unsuspend: required reason. Blocks new leads at once.
5. Every action writes audit_log with the admin id, the action, the before and after status, and the reason. Use canApproveVendors from @askalert/db. That is admin_super and admin_operations (the UI labels are super_admin and operations). read_only sees the profile and not the documents or the NIN check. support can view and message, and cannot approve.
6. Document views create an audit row each time (who looked at which file).
7. Tests: approve blocked while a requirement is missing, approve blocked while a file is scanning, tier rules, request-info flow, role permissions, audit rows, and signed-URL expiry.
```

## Prompt 73: Vendor status feedback (P0)

```
Make the vendor app show what the admin decided. Today the vendor always sees 'Submitted for review' after submit.

1. Vendor dashboard and onboarding read the real status from vendor_profiles:
   - pending_review: 'We are checking your details. Most checks take 1 to 2 working days.'
   - needs_info: list the exact missing items from the admin request, each with a 'Fix this' button that jumps to the right step. Show the admin's message.
   - rejected: show the reason and whether they can reapply.
   - approved: show the tier and unlock Leads.
   - suspended: show the reason and the support route.
2. A vendor can resubmit after fixing needs_info items. Resubmit re-runs vendor_requirements_met() and sets pending_review.
3. Notifications: create an in-app notification for each status change (deep link to the relevant step). WhatsApp or email follow the router rules, if enabled.
4. Tests: each status view, 'Fix this' jumps to the correct step, resubmit, and no vendor can change their own status.
```

## Prompt 74: Admin request management (P0 and P1)

```
Build admin request management on the live requests table. Prompt 61 found /requests is a placeholder.

1. Queue (/requests): live list of requests from both sources (app and WhatsApp, request_source). Columns: reference, category, type, services, area, status, source, created, last activity, quotes count, inspection state, buyer (masked, last 4 digits). Filters: status, category, source, area, date range, has quotes, stuck (no vendor response for X hours). Sorting and pagination. Search by reference and last 4 digits.
2. Detail (/requests/detail?id=<uuid>): full timeline of events; the request items and attributes (redacted contact details); the vendors contacted (leads with status and sent time); quotes with prices and status; inspections with fee, check-in and quote stages; bookings and payments linked; claims linked; the catalog_version used; the matching log (why each vendor matched or was skipped).
3. Actions (each writes audit_log and an event row):
   - Nudge vendors (rate-limited, respects the lead allowance). If vendor_leads are still the mock inbox, write the audit row and show "Leads are not live yet." Do not send a pretend WhatsApp.
   - Widen search (raise vendor count within the plan cap) or narrow it. Same rule: no pretend outreach.
   - Add a vendor manually (with a reason). Same rule.
   - Message the buyer. WhatsApp requests go through the desk, masked, and stay on the allowlist. In-app requests get an in-app notification. Do not invent a second outreach sender.
   - Cancel the request (required reason, notifies buyer and vendors).
   - Reassign inspection to another verified vendor.
   - Close as unmet demand, which records it in unmet_demand.
4. Operations dashboard: today's requests, quotes ready, inspections, bookings, and stuck requests. Numbers come from the database. Remove the hard-coded 128 / 46 / 31% on the home page.
5. Inspections funnel (Prompt 63 I): requests, inspections booked, paid, completed, quotes, approvals, jobs, warranty claims, with the date range filter.
6. Roles: operations and super_admin act; support can view and message; read_only views only.
7. Tests: list filters and stuck logic, each action (audit row and event row), role rules, and funnel numbers against a seeded requests row. Prompt 68's plumbing ask lives in sessionStorage and is not a requests row. Do not expect it in this queue until Prompt 64 writes real requests.
```

## Prompt 75: End-to-end gate for onboarding and requests (P0)

```
Write the tests that prove the gaps are closed. Playwright is not installed. Ask before adding it. Until it is approved, cover Journey A and the failure paths with Vitest and the existing Supabase test pattern, and say which clicks were not run in a browser. No real personal data, only demo data from the seed script. Do not turn WhatsApp live. The allowlist stays on.

Journey A, vendor onboarding to approval:
1. Sign up a new account, switch to vendor mode, complete the wizard as a registered business (with RC number, CAC document, owner ID, selfie, passport photo, proof of address, guarantor, work sample, one regulated licence for a regulated service).
2. Check vendor_profiles, vendor_documents and the bucket rows exist.
3. Try to submit a plumber with only an ID and selfie: blocked, with the missing list shown.
4. Admin opens /vendors/detail for that vendor, checks the list, requests more information for one item.
5. Vendor sees needs_info and 'Fix this', uploads the item, resubmits.
6. Admin approves with the correct tier. Vendor sees approved.

Journey B, request to inspection, surviving a reload:
1. Buyer submits a plumbing request in the sandbox.
2. Hard-refresh the request page. The inspection offer and visit fee are still visible. The 4-digit code appears after the sandbox visit fee is paid, not on the first quote card.
3. Do not expect this sessionStorage ask in admin /requests. Seed a requests row for the admin list test.
4. A real vendor accept, check-in, N45,000 quote and admin funnel tick belong to Prompt 64. Prompt 68 does not write those tables. The worked example stays F = N5,000 and P = N45,000 in the payments test. The Lekki catalog default visit fee is N8,000, so the sandbox card will not show a N5,000 fee unless the test pins it.

Journey C, failure paths: approve blocked while a file is scanning; a non-admin cannot approve; a document link expires.

Accessibility (axe) on every screen in these journeys at 390 and 1280 px.

Update COMPLETION_REPORT.md: mark each gap from the onboarding review and the sandbox review as closed, with the test name that proves it. Then run the Prompt 64 and 65 checklist again.
```

---

## Paste into COMPLETION_REPORT.md under P0 (for your agent)

```
P0 additions (Phase 8):
- Sandbox inspection never leaves "Asking vendors". createRequest stores 'asking', then a 1.2 s timer changes it to 'quotes_ready', which a page reload cancels. Quotes and inspection offers are hidden while status is 'asking'. Prompt 68.
- Vendor onboarding is local only. Nothing writes vendor_profiles, vendor_documents or the vendor-documents bucket. Prompt 69.
- The document enum does not accept id_selfie. The app and database names differ. Prompt 70.
- Files are never scanned. The scan stub always returns clean. Prompt 70.
- Identity fields (legal name, date of birth, NIN/BVN, addresses) have no columns. Prompts 69 and 71.
- Admin cannot review a live vendor. /vendors/[id] is a static export of two demo ids. Prompt 72.
- Approve is not based on documents, and the server does not block it. Prompts 71 and 72.
- Vendors always see "Submitted for review" even after a request for more information or a rejection. Prompt 73.
- Admin /requests is a placeholder. Admin home numbers are hard-coded. Prompt 74.
- The payout step must not hold account numbers in local storage. Prompt 69.

P1 additions: the admin funnel for inspections (Prompt 74); buyer and vendor notification centres (Prompt 66) read the new status events from Prompt 73.
```

## Updated checklist for "Before calling the vendor app real"

- [ ] A new vendor finishes onboarding on a phone and sees vendor_profiles and vendor_documents rows (Prompts 69 and 70)
- [ ] Submit is blocked while a required document, a guarantor or a work sample is missing (Prompt 71)
- [ ] An admin can open that same vendor in the admin app and view each file (Prompt 72)
- [ ] Approve is blocked until the checklist and the files are complete (Prompt 72)
- [ ] The vendor sees needs-info items, fixes them, and resubmits (Prompt 73)
- [ ] Approved status unlocks Leads (Prompt 73)
- [ ] Receive a lead that matches vendor_leads, not the seed list (Prompt 65)

## Updated checklist for "Before calling the buyer app real"

- [ ] A plumbing inspection request still shows its visit fee and inspection offer after a hard refresh (Prompt 68). The check-in code appears after the sandbox visit fee is paid.
- [ ] A seeded requests row appears in admin /requests. The Prompt 68 sandbox ask stays in the browser until Prompt 64 (Prompt 74)
- [ ] Admin can nudge, cancel, and close a request, with an audit row each time (Prompt 74)

## Conflicts found and how this file treats them

These are recorded so the next agent does not reintroduce them. The chat reply is the review.

- Spec section 27.1 still says the brand colours are TBD, and 27.3 still says "Protected by AskAlert". Prompt 3 and the copy-lint rules replaced both. Phase 8 follows the live tokens and bans protected, escrow, hold, and Paystack copy.
- Prompt 26's onboarding is lighter than Spec 52.4: optional business name, and a virus-scan placeholder. Phase 8 keeps the stronger 52.4 checks. A missing scanner must not freeze approval.
- Prompt 70 originally said to create vendor_documents and the bucket. Both already exist. The prompt now says alter them.
- Prompt 69's singular verification_tier would duplicate verification_tiers. The prompt now keeps the array.
- A hashed guarantor phone cannot be revealed. The prompt now says encrypt it, and store the last 4.
- Prompt 72's trusted tier needs Prompt 65 job history. trusted is not offered in Phase 8.
- Prompt 74 and Journey B asked the admin queue to show the Prompt 68 sandbox ask. That ask is sessionStorage. The admin test uses a seeded requests row until Prompt 64.
- Prompt 75 asked for Playwright. It is not installed, and new dependencies need a yes. The journeys stay. The runner waits.

## Decided

1. Prompt 68 runs now. Prompt 64 still waits until 75 passes.
2. NIN checks use IDAnchor (idanchor.com) behind a super-admin switch that defaults to off. Off means an admin confirms the number by hand. On does not auto-reject. BVN is not wired until IDAnchor's API docs show a BVN call. Do not use Appdome's product of the same name. The key, username, and base URL are server secrets. They are not written into this file.
3. Live face capture is required at onboarding and again before an inspection. The buyer sees the pre-visit face before paying the visit fee. face_check_mode is manual by default. Auto uses Amazon Rekognition Face Liveness and CompareFaces, not IDAnchor. A gallery upload does not count.
4. Guarantor, proof of address, and a work sample follow a presence-checks switch on each category and each service. A service setting wins. Defaults on: home visits, site measures, beauty-at-home, security, and tutors service home-lessons. Online lessons stay off. Super admin and operations can change the switch later. The server reads the saved catalog, not a browser-only draft.
