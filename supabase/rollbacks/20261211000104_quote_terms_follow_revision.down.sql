-- Rollback of 20261211000104_quote_terms_follow_revision. Stored terms stay as they are.
drop trigger if exists quotes_terms_follow_breakdown on public.quotes;
drop function if exists public.quotes_terms_follow_breakdown();
