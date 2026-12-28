drop function if exists public.admin_wallet_mismatches();
drop function if exists public.get_usage_summary(text, text, timestamptz, timestamptz);
drop function if exists public.get_usage_history(text, text, timestamptz, timestamptz, text, text, timestamptz, text, integer);
drop function if exists public.usage_caller(text);
drop function if exists public.usage_rows(uuid, text);
drop function if exists public.usage_range(text, timestamptz, timestamptz, timestamptz);
drop index if exists public.usage_events_user_mode_at_idx;
drop index if exists public.credit_ledger_user_mode_at_idx;
notify pgrst, 'reload schema';
