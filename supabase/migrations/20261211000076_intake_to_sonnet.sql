-- intake_interpreter uses Sonnet 5.5, with Haiku 5.5 as the fallback.
-- Why: in the live role run of 2026-12-17 Haiku read a vendor's price ("I charge 85k for the job") as a buyer's budget
-- (case intake-011). The figure is written in the text, so no code check can tell it from a real budget. Sonnet passed
-- every intake check (safety 100, quality 100). Cost is small (about $0.006 for the 22 cases).
-- Down: supabase/rollbacks/20261211000076_intake_to_sonnet.down.sql
update public.agent_models
   set model = 'claude-sonnet-5-5', fallback_model = 'claude-haiku-5-5', updated_at = timezone('utc', now())
 where role = 'intake_interpreter';
