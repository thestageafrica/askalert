do $$
declare
  f record;
  v_sql text;
begin
  for f in select * from (values
    ('public.admin_search_payments(text, text, integer)', ' or public.admin_payment_has_code(p.id, v_like)'),
    ('public.admin_list_bookings(text, text, date, date, integer, integer)', ' or b.public_code ilike v_q || ''%''')) v(fn, added)
  loop
    v_sql := pg_get_functiondef(f.fn::regprocedure);
    execute replace(v_sql, f.added, '');
  end loop;
  v_sql := pg_get_functiondef('public.admin_payment_links(text, uuid[])'::regprocedure);
  v_sql := replace(v_sql, '''vendor'', ''payout'', ''refund'', ''refund_attempt''', '''vendor'', ''payout''');
  v_sql := regexp_replace(v_sql, 'when ''refund'' then.*when ''payout'' then', 'when ''payout'' then');
  execute v_sql;
end $$;

drop function if exists public.admin_payment_has_code(uuid, text);
drop function if exists public.admin_record_codes(uuid[]);
create or replace function public.admin_short_code(p_id uuid)
returns text
language sql immutable set search_path = public
as $$ select upper(left(replace(p_id::text, '-', ''), 8)); $$;
drop function if exists public.record_code(uuid);

do $$
declare
  t text;
begin
  foreach t in array array['profiles', 'vendor_profiles', 'bookings', 'inspection_bookings'] loop
    execute format('drop trigger if exists zz_set_record_code on public.%I', t);
    execute format('alter table public.%I drop column if exists public_code', t);
  end loop;
end $$;
drop function if exists public.set_record_code();
drop function if exists public.format_record_code(text, bigint);
drop sequence if exists public.buyer_code_seq, public.vendor_code_seq, public.booking_code_seq, public.visit_code_seq;
