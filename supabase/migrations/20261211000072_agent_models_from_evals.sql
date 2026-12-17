-- Which model each role uses, chosen from the live eval of 2026-12-17 (EVAL_REPORT.md).
-- Leak checks passed 100 percent for both models in every role. Haiku is the cheaper model; Sonnet is used where the
-- eval showed the weaker Haiku result: vendor_liaison (Haiku quality 94.9 vs 98) and negotiator (Haiku had the one
-- acceptance-check failure and the more repeated over-length replies).
-- Each role's fallback is the other model. Haiku also passed every leak check in those roles, so it is a safe fallback.
-- Other roles (intake_interpreter, summariser, moderator, quote_parser) are not touched.
-- Prices are in agent_model_prices (migration 71).
-- Down: supabase/rollbacks/20261211000072_agent_models_from_evals.down.sql
update public.agent_models set model = 'claude-haiku-5-5',  fallback_model = 'claude-sonnet-5-5', updated_at = timezone('utc', now())
  where role in ('buyer_concierge', 'assist');
update public.agent_models set model = 'claude-sonnet-5-5', fallback_model = 'claude-haiku-5-5',  updated_at = timezone('utc', now())
  where role in ('vendor_liaison', 'negotiator');
