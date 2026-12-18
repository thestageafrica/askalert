-- A revised quote replaces its terms.
--
-- The terms a vendor types (what is included, when they can start, any conditions) travel in quotes.breakdown and are
-- copied into columns the buyer's card reads. The copy only filled a column that was empty, so a revision with new terms
-- kept the old text. Now, whenever a quote's breakdown changes, the four columns are set again from the new breakdown:
-- new terms replace the old ones, and a revision that carries none clears them.
-- Rollback: supabase/rollbacks/20261211000104_quote_terms_follow_revision.down.sql

create or replace function public.quotes_terms_follow_breakdown()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.breakdown is distinct from old.breakdown then
    new.includes_materials := case when jsonb_typeof(new.breakdown->'includesMaterials') = 'boolean'
                                   then (new.breakdown->>'includesMaterials')::boolean end;
    new.includes_transport := case when jsonb_typeof(new.breakdown->'includesTransport') = 'boolean'
                                   then (new.breakdown->>'includesTransport')::boolean end;
    new.earliest_availability := case when jsonb_typeof(new.breakdown->'earliestAvailability') = 'string'
                                      then nullif(left(new.breakdown->>'earliestAvailability', 200), '') end;
    new.conditions := case when jsonb_typeof(new.breakdown->'conditions') = 'string'
                           then nullif(left(new.breakdown->>'conditions', 1000), '') end;
  end if;
  return new;
end;
$$;

revoke all on function public.quotes_terms_follow_breakdown() from public, anon, authenticated;

drop trigger if exists quotes_terms_follow_breakdown on public.quotes;
create trigger quotes_terms_follow_breakdown
  before update of breakdown on public.quotes
  for each row execute function public.quotes_terms_follow_breakdown();
