-- =============================================================================
-- Short, permanent IDs a person can read out: BY- buyers, VN- vendors, BK- bookings, VS- visits.
-- They are labels only. Never a secret, never part of a permission check.
-- Down: supabase/rollbacks/20261211000297_readable_record_ids.down.sql
-- =============================================================================

create sequence if not exists public.buyer_code_seq;
create sequence if not exists public.vendor_code_seq;
create sequence if not exists public.booking_code_seq;
create sequence if not exists public.visit_code_seq;

alter table public.profiles add column if not exists public_code text;
alter table public.vendor_profiles add column if not exists public_code text;
alter table public.bookings add column if not exists public_code text;
alter table public.inspection_bookings add column if not exists public_code text;

-- BY-000123. Past a million the number simply gets longer.
create or replace function public.format_record_code(p_prefix text, p_number bigint)
returns text
language sql immutable set search_path = public
as $$ select p_prefix || '-' || lpad(p_number::text, greatest(6, length(p_number::text)), '0'); $$;
revoke all on function public.format_record_code(text, bigint) from public, anon, authenticated;

-- The database gives the code on insert and keeps it afterwards, whatever the caller sends.
create or replace function public.set_record_code()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and old.public_code is not null then
    new.public_code := old.public_code;
  else
    new.public_code := public.format_record_code(tg_argv[0], nextval(tg_argv[1]::regclass));
  end if;
  return new;
end;
$$;
revoke all on function public.set_record_code() from public, anon, authenticated;

-- Fill existing rows oldest first, without waking the tables' other triggers.
do $$
declare
  t record;
begin
  for t in select * from (values ('profiles', 'BY', 'buyer_code_seq'), ('vendor_profiles', 'VN', 'vendor_code_seq'),
                                 ('bookings', 'BK', 'booking_code_seq'), ('inspection_bookings', 'VS', 'visit_code_seq')) v(tbl, prefix, seq)
  loop
    execute format('alter table public.%I disable trigger user', t.tbl);
    execute format(
      'with n as (select id, nextval(%L) as n from (select id from public.%I where public_code is null order by created_at, id) o)
       update public.%I x set public_code = public.format_record_code(%L, n.n) from n where x.id = n.id',
      'public.' || t.seq, t.tbl, t.tbl, t.prefix);
    execute format('alter table public.%I enable trigger user', t.tbl);
    execute format('create unique index if not exists %I on public.%I (public_code)', t.tbl || '_public_code_uidx', t.tbl);
    execute format('drop trigger if exists zz_set_record_code on public.%I', t.tbl);
    execute format('create trigger zz_set_record_code before insert or update on public.%I for each row execute function public.set_record_code(%L, %L)',
      t.tbl, t.prefix, 'public.' || t.seq);
    execute format('alter table public.%I alter column public_code set not null', t.tbl);
  end loop;
end $$;

create or replace function public.record_code(p_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select public_code from public.vendor_profiles where id = p_id),
    (select public_code from public.bookings where id = p_id),
    (select public_code from public.inspection_bookings where id = p_id),
    (select public_code from public.profiles where id = p_id));
$$;
revoke all on function public.record_code(uuid) from public, anon, authenticated;

-- The codes for the records a staff screen names: {id: code}.
create or replace function public.admin_record_codes(p_ids uuid[])
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_object_agg(i.id, c.code)
      from unnest(p_ids[1:500]) as i(id)
      cross join lateral (select public.record_code(i.id) as code) c
     where c.code is not null), '{}'::jsonb);
end;
$$;
revoke all on function public.admin_record_codes(uuid[]) from public, anon;
grant execute on function public.admin_record_codes(uuid[]) to authenticated, service_role;

-- The payment page's people now carry these codes. A record without one keeps the short form.
create or replace function public.admin_short_code(p_id uuid)
returns text
language sql stable security definer set search_path = public
as $$ select coalesce(public.record_code(p_id), upper(left(replace(p_id::text, '-', ''), 8))); $$;
revoke all on function public.admin_short_code(uuid) from public, anon, authenticated;

create or replace function public.admin_payment_has_code(p_payment_id uuid, p_like text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.payments p
      left join public.payments parent on parent.id = p.parent_payment_id
     where p.id = p_payment_id and (
       exists (select 1 from public.profiles x where x.id = p.buyer_user_id and x.public_code ilike p_like)
       or exists (select 1 from public.vendor_profiles x where x.id = p.vendor_profile_id and x.public_code ilike p_like)
       or exists (select 1 from public.bookings x where x.id = coalesce(p.booking_id, parent.booking_id) and x.public_code ilike p_like)
       or exists (select 1 from public.inspection_bookings x
                   where x.id = coalesce(p.inspection_booking_id, parent.inspection_booking_id) and x.public_code ilike p_like)));
$$;
revoke all on function public.admin_payment_has_code(uuid, text) from public, anon, authenticated;

-- Both searches also match the codes.
do $$
declare
  f record;
  v_sql text;
begin
  for f in select * from (values
    ('public.admin_search_payments(text, text, integer)', 'or p.id::text ilike v_like', 'or p.id::text ilike v_like or public.admin_payment_has_code(p.id, v_like)'),
    ('public.admin_list_bookings(text, text, date, date, integer, integer)', 'b.id::text like lower(v_q) || ''%''',
     'b.id::text like lower(v_q) || ''%'' or b.public_code ilike v_q || ''%''')) v(fn, was, becomes)
  loop
    v_sql := pg_get_functiondef(f.fn::regprocedure);
    continue when position(f.becomes in v_sql) > 0;
    if position(f.was in v_sql) = 0 then
      raise exception 'search_patch_failed: %', f.fn;
    end if;
    execute replace(v_sql, f.was, f.becomes);
  end loop;
end $$;

-- Payments can also be found from a refund or a refund send, for audit rows.
do $$
declare
  v_sql text := pg_get_functiondef('public.admin_payment_links(text, uuid[])'::regprocedure);
begin
  if position('''refund_attempt''' in v_sql) > 0 then
    return;
  end if;
  if position('''vendor'', ''payout''' in v_sql) = 0 or position('when ''payout'' then' in v_sql) = 0 then
    raise exception 'links_patch_failed';
  end if;
  v_sql := replace(v_sql, '''vendor'', ''payout''', '''vendor'', ''payout'', ''refund'', ''refund_attempt''');
  v_sql := replace(v_sql, 'when ''payout'' then',
    'when ''refund'' then q.id = (select f.payment_id from public.refunds f where f.id = i.key)
                               when ''refund_attempt'' then q.id = (select a.payment_id from public.refund_attempts a where a.id = i.key)
                               when ''payout'' then');
  execute v_sql;
end $$;
