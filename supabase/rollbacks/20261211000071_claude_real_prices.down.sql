-- Back to the placeholder prices of migration 68 (unconfirmed, deliberately high).
update public.agent_model_prices set input_usd_per_mtok = 5, output_usd_per_mtok = 25, cached_input_usd_per_mtok = 0.5, confirmed = false, updated_at = timezone('utc', now()) where model = 'claude-haiku-5-5';
update public.agent_model_prices set input_usd_per_mtok = 15, output_usd_per_mtok = 75, cached_input_usd_per_mtok = 1.5, confirmed = false, updated_at = timezone('utc', now()) where model = 'claude-sonnet-5-5';
