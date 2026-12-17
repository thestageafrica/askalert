-- Back to the starting seed of migration 68: Haiku for these roles, Sonnet as the fallback.
update public.agent_models set model = 'claude-haiku-5-5', fallback_model = 'claude-sonnet-5-5', updated_at = timezone('utc', now())
  where role in ('buyer_concierge', 'assist', 'vendor_liaison', 'negotiator');
