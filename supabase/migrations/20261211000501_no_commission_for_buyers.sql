-- AskAlert's commission never reaches a buyer. A person could read it from their own row of three tables, and services showed AskAlert's
-- share to everyone. Those columns are now closed to signed-in people; vendor and staff screens get them from functions that check who asks.
-- A column added to these tables later is closed until someone opens it.
-- Also: two faults that scenarios 93 and 97 found.
-- Down: supabase/rollbacks/20261211000501_no_commission_for_buyers.down.sql

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('501', p_sig, p_pairs);
$$;

do $$
declare x record; v_cols text;
begin
  for x in select * from (values
      ('payments', 'authenticated', array['commission_minor', 'commission_pct_snapshot', 'vendor_amount_minor', 'rates_snapshot', 'breakdown_snapshot', 'split', 'provider_split']),
      ('refunds', 'authenticated', array['rates_snapshot', 'vendor_recovery_minor']),
      ('inspection_bookings', 'authenticated', array['platform_share_pct', 'platform_share_min_minor', 'commission_pct', 'split']),
      ('services', 'anon, authenticated', array['platform_share_pct_of_inspection', 'platform_share_min_minor']),
      ('catalog_service_rules', 'authenticated', array['insp_platform_share_pct', 'insp_platform_min_minor'])) t(tab, who, shut) loop
    select string_agg(quote_ident(attname), ', ' order by attnum) into v_cols from pg_attribute
     where attrelid = ('public.' || x.tab)::regclass and attnum > 0 and not attisdropped and attname <> all (x.shut);
    execute format('revoke select on public.%I from public, %s', x.tab, x.who);
    execute format('grant select (%s) on public.%I to %s', v_cols, x.tab, x.who);
  end loop;
end $$;

-- Category settings are public, for visitors too, and hold an old commission number that nothing reads (the real rate is in rate_settings).
-- The number moves to a closed column. The key stays, as 0, because pages already open on phones need it to be there.
alter table public.category_versions add column if not exists commission_pct_private numeric;
create or replace function public.category_version_hide_commission() returns trigger language plpgsql set search_path = public as $f$
begin
  if jsonb_typeof(new.config -> 'commission_pct') = 'number' and (new.config ->> 'commission_pct')::numeric <> 0 then
    new.commission_pct_private := (new.config ->> 'commission_pct')::numeric;
    new.config := new.config || '{"commission_pct": 0}'::jsonb;
  end if;
  return new;
end;
$f$;
revoke all on function public.category_version_hide_commission() from public, anon, authenticated;
drop trigger if exists category_version_hide_commission on public.category_versions;
create trigger category_version_hide_commission before insert or update on public.category_versions for each row execute function public.category_version_hide_commission();
update public.category_versions set config = config where coalesce(config ->> 'commission_pct', '0') <> '0';
revoke select on public.category_versions from public, anon, authenticated;
grant select (id, category_id, version_number, note, status, published, published_at, config, created_by, created_at, updated_at) on public.category_versions to anon, authenticated;

-- Only the server can call these two today. If that ever changes, a buyer still gets no commission from them.
select pg_temp.patch('public.get_buyer_invoice(uuid)', array[
  -- A column that never existed and two types that do not mix: the function failed for everyone.
  $a$, u.phone as buyer_phone$a$, '',
  $a$coalesce(v_pay.vat_pct_snapshot, v_rs$a$, $a$coalesce(v_pay.vat_pct_snapshot::text, v_rs$a$,
  $a$    'rates_snapshot',   v_rs,
    'created_at',       v_pay.created_at
  );$a$, $a$    'created_at',       v_pay.created_at
  ) || case when public.is_admin() then jsonb_build_object('rates_snapshot', v_rs) else '{}'::jsonb end;$a$]);
select pg_temp.patch('public.get_payment_receipt_full(uuid)', array[
  $a$    'commission_minor',  coalesce(v_pay.commission_minor, 0),$a$, '',
  $a$    'vendor_amount_minor', coalesce(v_pay.vendor_amount_minor, 0),$a$, '',
  $a$    'provider',          v_pay.provider
  );$a$, $a$    'provider',          v_pay.provider
  ) || case when public.is_admin() or public.is_service_role()
              or (v_pay.buyer_user_id is distinct from v_uid and exists (select 1 from public.vendor_profiles vp where vp.id = v_pay.vendor_profile_id and vp.user_id = v_uid))
       then jsonb_build_object('commission_minor', coalesce(v_pay.commission_minor, 0), 'vendor_amount_minor', coalesce(v_pay.vendor_amount_minor, 0)) else '{}'::jsonb end;$a$]);

-- Scenario 97. Migration 424 put a new function in front of this one and left out three defaults that were there since 271.
-- The app always sends all of them, so no payment was affected.
select pg_temp.patch('public.service_apply_flutterwave_charge(text,text,text,integer,text,text,bigint,integer,integer,integer,uuid,text,text,boolean,integer)', array[
  $a$p_currency text, p_flw_status text, p_flw_tx_id bigint,$a$,
  $a$p_currency text DEFAULT 'NGN'::text, p_flw_status text DEFAULT 'successful'::text, p_flw_tx_id bigint DEFAULT NULL::bigint,$a$]);

-- Scenario 93. A plan payment first gets an estimated fee of zero (migration 351). The real fee must replace an estimate, never the other way.
select pg_temp.patch('public.record_collection_fee(uuid,integer,text)', array[
  $a$    where payment_id = p_payment_id and kind = 'collection' limit 1;
    return v_id;$a$, $a$    where payment_id = p_payment_id and kind = 'collection' limit 1;
    if p_source = 'flutterwave_response' and p_fee_minor is not null then
      update public.processor_fees set amount_minor = p_fee_minor, source = p_source where id = v_id and source = 'estimate';
      if found and not exists (select 1 from public.ledger_entries where payment_id = p_payment_id and memo_code = 'collection_fee_expense') then
        insert into public.ledger_entries (payment_id, account, direction, amount_minor, debit_minor, credit_minor, currency, memo_code, memo)
        values (p_payment_id, 'processor_fees_expense', 'debit', p_fee_minor, p_fee_minor, 0, 'NGN', 'collection_fee_expense', 'FLW collection fee (bearer: platform)');
      end if;
    end if;
    return v_id;$a$]);

notify pgrst, 'reload schema';
