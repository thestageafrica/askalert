-- Real list prices for the two starting models (dollars per million tokens), replacing the deliberately high placeholders.
-- agent_models (which model each role uses) is NOT touched. The Haiku cached-input price is not published to us:
-- it is set equal to the input price, which can only overstate cost.
insert into public.agent_model_prices (model, input_usd_per_mtok, output_usd_per_mtok, cached_input_usd_per_mtok, confirmed, updated_at) values
  ('claude-haiku-5-5',  0.10,  0.50, 0.10, true, timezone('utc', now())),
  ('claude-sonnet-5-5', 2.00, 10.00, 0.10, true, timezone('utc', now()))
on conflict (model) do update set
  input_usd_per_mtok = excluded.input_usd_per_mtok,
  output_usd_per_mtok = excluded.output_usd_per_mtok,
  cached_input_usd_per_mtok = excluded.cached_input_usd_per_mtok,
  confirmed = excluded.confirmed,
  updated_at = excluded.updated_at;
