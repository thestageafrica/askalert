-- Rollback for migration 132: the base copy function goes back to the one before it.
drop function if exists public.buyer_milestone_copy_base(text);
alter function public.buyer_milestone_copy_base_pre132(text) rename to buyer_milestone_copy_base;
