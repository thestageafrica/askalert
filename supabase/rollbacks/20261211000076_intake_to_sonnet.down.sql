-- Back to the starting seed of migration 68: Haiku, with Sonnet as the fallback.
update public.agent_models
   set model = 'claude-haiku-5-5', fallback_model = 'claude-sonnet-5-5', updated_at = timezone('utc', now())
 where role = 'intake_interpreter';
