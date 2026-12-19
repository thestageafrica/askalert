-- Migration 120: buyer_get_autopilot_status writes through a function it calls, so it cannot be STABLE.
--
-- It calls buyer_estimate_autopilot_cost (made VOLATILE in 20260396000001), which calls
-- ensure_plan_assignment and ensure_credit_wallet, and those insert. PostgREST runs a STABLE
-- function in a read-only transaction, so the write failed with SQLSTATE 25006 and PostgREST
-- answered HTTP 405 on POST /rpc/buyer_get_autopilot_status. It only happened when the request
-- had no autopilot run yet, because that is the path that calls the estimate.
-- Down: supabase/rollbacks/20261211000120_autopilot_status_volatile.down.sql

alter function public.buyer_get_autopilot_status(uuid) volatile;
