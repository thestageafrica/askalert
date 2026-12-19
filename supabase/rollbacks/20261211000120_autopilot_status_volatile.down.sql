-- Rollback for migration 120. This puts back the STABLE marker that made the call answer 405.
alter function public.buyer_get_autopilot_status(uuid) stable;
