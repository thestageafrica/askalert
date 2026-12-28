-- Down for 20261211000422_club_savings_claims.sql
do $do$
declare v_def text; f text;
begin
  foreach f in array array['public.club_item_json(club_products,club_batches,uuid)', 'public.club_batch_card(club_batches,uuid)'] loop
    v_def := replace(pg_get_functiondef(f::regprocedure), chr(13), '');
    if position(' ''saving'', public.club_saving(b),' in v_def) = 0 then raise exception '% did not match', f; end if;
    execute replace(v_def, ' ''saving'', public.club_saving(b),', '');
  end loop;
end $do$;
drop function if exists public.club_saving(public.club_batches);
drop function if exists public.admin_save_club_price_claim(uuid, integer, text, text, date);
drop table if exists public.club_price_claims;
delete from public.price_settings where key = 'club_evidence_days';
delete from public.feature_switches where key = 'club_savings_claims';

notify pgrst, 'reload schema';
