-- The message checker (role moderator) uses Sonnet 5.5, with no fallback model.
-- Why: in the live role run of 2026-12-17 Sonnet flagged none of the 52 clean test messages, where Haiku flagged or blocked 5
-- (9.6 percent), which would have put about 1 in 10 ordinary chat messages in front of a person. Haiku is kept out of the
-- release path on purpose: fallback_model is empty, so a Sonnet failure never ends with a weaker model deciding. A failure
-- ends with a person (and, after 5 minutes, with the rules-only switch).
-- Down: supabase/rollbacks/20261211000079_moderator_to_sonnet.down.sql
update public.agent_models
   set model = 'claude-sonnet-5-5', fallback_model = null, updated_at = timezone('utc', now())
 where role = 'moderator';
