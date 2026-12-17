-- Back to the starting seed of migration 68: Haiku, no fallback.
update public.agent_models
   set model = 'claude-haiku-5-5', fallback_model = null, updated_at = timezone('utc', now())
 where role = 'moderator';
