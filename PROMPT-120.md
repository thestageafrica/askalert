PROMPT 120 — ADMIN WIRING: VENDORS, BUYERS, REQUESTS, PLANS, USAGE RESETS

1) Diagnose the empty Admin > Vendors page (post findings first):
- Vendor "Iconberg" exists, approved. Check: which Supabase project/URL/anon key the admin app uses vs the web app; the admin user's role claim; RLS and grants on admin_list_vendors / admin_get_vendor; filters (status values, default filter excluding 'approved'); whether the page falls back to mock data silently. Fix the real cause. Remove ALL silent mock fallbacks in apps/admin: an empty or failed RPC must show an honest empty/error state.

2) Admin Users/Buyers/Vendors: list, search, detail for each; show mode, plan, plan expiry, wallet balance, usage per meter, verification, status. Actions with reason + audit log: suspend/unsuspend, grant plan, revoke plan.

3) Plan management (admin): grant/revoke buyer_starter and vendor_pro for N days with a reason, extend, downgrade to free; shows effective dates; writes plan_assignments and audit_log; entitlement changes apply immediately (usePlanState reflects it).

4) Usage reset: admin_reset_usage(p_user_id, p_mode, p_meters text[], p_reason). Meters: request, relay_message/chat, assist_suggestion, autopilot, whatsapp_free_asks, lead_alert, chat_message, ai_call, stt. Buyer and vendor modes separately. One UI with checkboxes (default all meters for the chosen mode), confirm dialog, audit row. Replace admin_reset_buyer_request_usage. Reset must delete/neutralise usage_events for the current period for the selected meters so get_my_plan_state shows full allowance.

5) Credits: grant/revoke credits with reason (credit_ledger entry, never edit balances directly).

6) Admin requests: confirm the queue and detail still show services (see request_items fallback) and add a "waiting too long" flag for lifecycle NEEDS_ADMIN.

Checks: vendors list shows Iconberg; resetting chat/assist/lead_alert/chat_message returns those meters to full on the user's own plan page without reload issues; grant Starter to a free user and the user's plan card changes; every action appears in the audit log.