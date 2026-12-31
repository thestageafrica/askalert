-- PREFLIGHT for the pending migration 536. READ-ONLY: one SELECT, it changes nothing.
-- Paste all of it in the Supabase SQL editor of the production project and run it BEFORE the push. Set the row limit to "No limit".
-- The result holds function names and yes or no. No function text and no personal data.
--
--   matches   yes  the migration will do what it did in the test database
--             no   'part'  the text to change is not there: the push would stop at that migration
--                  'whole' the function differs from the test copy and the migration would replace it: a hand edit would be lost
--                  'new'   a function of this name already exists: the migration would fail to create it, or would replace it
--   same_as_test_copy  no, with matches yes: something else in the function differs, but not the part that changes. Good to know.
--
-- The editor may warn about words such as update or delete: they are in the quoted search text, which is only compared.
-- Made from the migrations by comparing a test database at 535 with one at 536. Valid only while production is at migration 535 (docs/DEPLOY_MANIFEST.md, "ROUND 6").
with expected (kind, first_migration, fn, src_md5, needles) as (values
  ('part', '536', 'public.buyer_choose_split(uuid,integer)', '24d8571bbff8ddfa55274c3631ad7073', array[$q$  update public.bookings set payout_plan = v_plan,$q$]),
  ('part', '536', 'public.get_payment_invoice(uuid)', '59876553966b42f05cee176a2deea7d5', array[$q$ || public.club_dollar_note(p.id);$q$]),
  ('part', '536', 'public.payout_fee_apply(uuid)', 'ad01dd9c7bd04325e05ec8dca31403b6', array[$q$       and not public.payout_awaits_settlement(q.payment_id) and not public.payout_refund_open(q.payment_id)$q$]),
  ('part', '536', 'public.service_apply_flutterwave_charge_pre271(text,text,text,integer,text,text,bigint,integer,integer,integer,uuid)', '8456378a6733a942f798240ac3e1c552', array[$q$     where id = v_pay.id and status not in ('paid');$q$]),
  ('part', '536', 'public.service_apply_flutterwave_charge_pre424(text,text,text,integer,text,text,bigint,integer,integer,integer,uuid,text,text,boolean,integer)', '4beef305a37502454533bc2b0b43d9f5', array[$q$  v_expected := coalesce(a.charge_minor, p.amount_minor + p.processing_fee_minor);$q$, $q$    update public.payment_attempts set status = 'completed', flw_tx_id = coalesce(p_flw_tx_id, flw_tx_id) where id = a.id;
    begin$q$]),
  ('part', '536', 'public.service_payout_transfer_claim(integer,integer)', '03ef4097d7c98a261a93488e3f00ca5e', array[$q$       and not public.vendor_bank_payouts_paused(p.vendor_profile_id)$q$]),
  ('part', '536', 'public.service_record_payment_mismatch(text,text)', 'ef32867474aaacdeb109b8ba944503e6', array[$q$  select coalesce((select p.id from public.payments p where p.tx_ref = p_tx_ref limit 1),$q$]),
  ('new', '536', 'public.admin_clear_paid_twice(uuid,text)', null, null),
  ('new', '536', 'public.admin_late_payments()', null, null),
  ('new', '536', 'public.admin_record_late_return(uuid,text,text)', null, null),
  ('new', '536', 'public.late_charge_check(payments,uuid,boolean,text,text,text,text,bigint,integer,text,integer)', null, null),
  ('new', '536', 'public.late_payment_alert(payments,integer)', null, null),
  ('new', '536', 'public.late_payment_note(uuid)', null, null),
  ('new', '536', 'public.late_payment_store(uuid,text,text,bigint,text,integer,text,integer)', null, null),
  ('new', '536', 'public.payment_booking_id(payments)', null, null),
  ('new', '536', 'public.payment_link_refuse(uuid)', null, null),
  ('new', '536', 'public.payment_link_unchecked(uuid)', null, null),
  ('new', '536', 'public.payment_siblings(payments)', null, null),
  ('new', '536', 'public.payment_stage(payments)', null, null),
  ('new', '536', 'public.payments_check_old_link()', null, null),
  ('new', '536', 'public.payments_paid_twice()', null, null),
  ('new', '536', 'public.payout_paid_twice(uuid,uuid)', null, null),
  ('new', '536', 'public.payouts_wait_for_paid_twice()', null, null),
  ('new', '536', 'public.service_payment_link_closed(uuid)', null, null),
  ('new', '536', 'public.service_payment_link_opened(uuid,text,timestamp with time zone)', null, null),
  ('new', '536', 'public.service_payment_link_start(uuid)', null, null)
), live as (
  select e.*, p.oid, replace(p.prosrc, chr(13), '') as src,
         case when p.oid is not null and e.kind = 'part' then pg_get_functiondef(p.oid) end as def
    from expected e left join pg_proc p on p.oid = to_regprocedure(e.fn)
), checked as (
  select kind, first_migration, fn,
         case kind
           when 'new' then oid is null
           when 'whole' then oid is not null and md5(regexp_replace(src, '\s+', '', 'g')) = src_md5
           else oid is not null and not exists (
             select 1 from unnest(needles) n
              where def !~ regexp_replace(regexp_replace(btrim(n, E' \t\r\n'), '([^\w\s])', '\\\1', 'g'), '\s+', '\\s+', 'g'))
         end as ok,
         case when kind <> 'new' then coalesce(md5(regexp_replace(src, '\s+', '', 'g')) = src_md5, false) end as same
    from live
)
select function_name, matches, same_as_test_copy, kind, first_migration from (
  select 0 as o, 'TOTAL: ' || count(*) filter (where ok) || ' yes, ' || count(*) filter (where not ok) || ' no' as function_name,
         case when bool_and(ok) then 'yes' else 'no' end as matches, count(*) filter (where not same) || ' differ' as same_as_test_copy, null as kind, null as first_migration
    from checked
  union all
  select case when not ok then 1 when not same then 2 else 3 end, fn, case when ok then 'yes' else 'no' end,
         case same when true then 'yes' when false then 'no' end, kind, first_migration
    from checked
) r order by o, first_migration, function_name;
