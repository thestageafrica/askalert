# Supply engine: audit before building (Prompt D, Part 0)

Written on 30 December 2026 at commit `62f0119`, before any supply change. Read from the code, the migrations up to 509 and a local
test database. Nothing was run against production, and no personal data was read or printed.

## 1. What exists, and what this work does with it

| Area | What it does today | Where | Used by |
| --- | --- | --- | --- |
| Unmet-demand log | Every matching run that finds fewer vendors than it needs adds a row: request, category, area, service, matched, required and a copy of the request. **One request can have many rows**, one per run. Closing a request as unmet adds another | `unmet_demand`, `request_log_unmet_demand`, `admin_close_request_unmet` | Reused. The board counts requests, not rows |
| Where it is shown | The figures feed the loop funnel report. There is no board by area or week | `admin_loop_funnel` | The board is new |
| Stuck-request watchdog | Runs from `process-jobs`. Requests in Matching, Outreach or Collecting past `lifecycle_sla_hours` (6) alert staff in the app and run the second round | `watchdog_run_detectors`, `watchdog_settings`, `watchdog_runs` | Reused as the trigger of manual match |
| No-reply escalation | After 6 hours with no reply a request becomes `NEEDS_ADMIN` | `request_run_timers`, every minute | Reused. These are also in the match queue |
| Staff actions on a request | Nudge, ask more or fewer vendors, add one vendor (approved and not blocked only), close as unmet. Each writes the request's history and the audit log | `admin_nudge_request_vendors`, `admin_resize_request_search`, `admin_add_request_vendor`, `request_admin_record` | Reused. "Add a vendor" only queues it; nothing is sent until the next round |
| Matching | Approved, right category, covers the area, not blocked by either side, not asked already, not declined another lead in 7 days. Least-busy first, up to the plan's number of vendors | `request_run_matching`, `vendor_covers_request_area`, `request_people_blocked`, `request_vendor_cap` | Reused unchanged |
| Lead delivery | One path: `vendor_leads` row, in-app notice, push from that notice, then WhatsApp if leads are live, the vendor linked a number, has not paused alerts, and has allowance. Each attempt is recorded | `request_deliver_match_lead`, `create_vendor_lead`, `lead_delivery_attempts` | Reused for manual match |
| Buyer's budget | A trigger on `vendor_leads` takes the budget out of every lead, both as fields and as figures in the text | `vendor_leads_strip_budget`, `vendor_safe_json`, `budget_figures` | Reused, and proved again by a scenario |
| Lead limits | 20 leads per vendor a day. WhatsApp alerts also use the plan allowance, then credit. The in-app lead is never charged when it arrives. With `lead_pricing` on, a vendor pays at the first quote | `leads_per_vendor_day`, `consume_entitlement('whatsapp_lead_alert')`, `my_lead_price` | Reused. A setting decides whether a manual match uses it |
| Quiet hours | Checked when a push or WhatsApp message is sent, 21:00 to 07:00 unless the person chose others. The in-app lead is there at once | `notification_person_quiet_hours`, `_shared/push-gate.ts` | Reused unchanged |
| Referral tracking | Plug: a friend's code, by link, typed or WhatsApp. One referrer per person, no self-referral, rewards in credit | `plug_referrals`, `plug_attach`, `docs/PLUG_AUDIT.md` | Not reused for recruiting. It is between members, its rewards are credit, and it is off |
| "Bring Your Plug" | A buyer invites a vendor they know from a request. It is the Plug link with the request's words around it. It keeps no record of the vendor | `apps/web/src/lib/plug` | Left alone |
| Bank check and payouts | A vendor's bank account is checked by name. A payout can need a second approver, by an amount setting | `vendor_bank_accounts`, `payouts_second_approval_guard`, `payout_approvals` | The bank check is reused for recruiters. A payout row must belong to a booking, so recruiter payouts need their own table with the same rules |
| Category readiness | Admin, Catalog health shows live categories under 15 approved vendors. The 15 is written in the function | `admin_catalog_health` | The number becomes a setting; both read it |
| Staff alerts | In the app for all staff. Email through one queue, today for the desk and Health | `notify_admins`, `desk_escalation_emails` | Reused |
| Approval of a vendor | Requirements, documents and the checklist must be complete; then the vendor is told | `admin_review_vendor`, `vendor_status_notify` | A trigger on the change to Approved starts the new steps |

## 2. What is missing

1. **Nothing re-matches waiting requests when a vendor is approved.** The approved vendor sees new requests only. The buyers who waited are not told. The only re-match today is the buyer's own "Ask more vendors" and the staff actions.
2. **The matcher does not look at the service, opening hours, blocked dates or paused services.** It matches on category and area. A vendor who fits oil changes gets a request for an engine rebuild if both are in one category. Staff could not see this. The match screen shows it; automatic matching is not changed here, because that would reduce matches for every request without you having decided it.
3. No list of people we are trying to recruit, no sources, no invite links, no first-touch record of how a vendor found us.
4. No recruitment tasks.
5. No record of why a vendor was left out of a request.
6. No way for a buyer to ask for a person's help on a request, and no queue for it.
7. No Google Places code or key of any kind.
8. No cash reward for recruiting.
9. **Staff have no push notifications.** The admin site cannot receive them. Push reaches a staff member only through the AskAlert app, signed in with the same account.

## 3. Choices made because the prompt leaves them open

1. **Contact details of a prospect live in their own table**, apart from the prospect. Only operations and super admin can read it. Reports, lists and finance never touch it.
2. **"Vendor nomination" is an invite link the vendor shares.** The vendor does not type a colleague's name or number, because that person has not agreed to us having it. The prospect exists from the moment the link is made and has no name until they sign up.
3. **First touch.** The first invite link opened on a device is the one that counts, for 60 days (a setting). A second link does not replace it.
4. **A recruitment task is one per category and area** while it is open, not one per request.
5. **Reserving a lead for a prospect** keeps only the request and the prospect. Nothing is shown or sent until that person's vendor account is approved.
