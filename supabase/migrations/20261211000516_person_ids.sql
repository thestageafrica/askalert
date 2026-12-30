-- One permanent ID for each person, AK-7H3-Q9M, the same in buyer and vendor mode, and one for each Ivy Club member, IVY-4K7Q2.
-- An ID is not a secret and not a login: no function may use it to let anybody in or to prove who they are.
-- Only the person and staff see it. The running number (BY-000001, migration 297) stays in the table as the old code, for the search.
-- Down: supabase/rollbacks/20261211000516_person_ids.down.sql

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('516', p_sig, p_pairs);
$$;

/** Every ID ever given. No link to the account on purpose: the row stays when the account goes, so an ID never comes back. */
create table public.person_codes (
  code text primary key check (code ~ '^(AK-[A-HJKMNP-Z2-9]{3}-[A-HJKMNP-Z2-9]{3}|IVY-[A-HJKMNP-Z2-9]{5})$'),
  kind text not null check (kind in ('user', 'club')),
  user_id uuid not null,
  created_at timestamptz not null default timezone('utc', now()),
  unique (kind, user_id)
);
alter table public.person_codes enable row level security;
create policy person_codes_service on public.person_codes for select to service_role using (true);
revoke all on public.person_codes from public, anon, authenticated;

create function public.person_codes_keep()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'person_code_is_permanent' using errcode = '42501';
end;
$$;
revoke all on function public.person_codes_keep() from public, anon, authenticated;
create trigger person_codes_keep before update or delete on public.person_codes for each row execute function public.person_codes_keep();

-- Random letters. 31 characters: no 0, O, 1, I or L. A byte of 248 or more is thrown away, so every character is as likely as the others.
create function public.person_code_letters(p_count integer)
returns text language plpgsql volatile set search_path = public, extensions as $$
declare v_all constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; v text := ''; v_byte integer;
begin
  while length(v) < p_count loop
    v_byte := get_byte(gen_random_bytes(1), 0);
    if v_byte < 248 then v := v || substr(v_all, v_byte % 31 + 1, 1); end if;
  end loop;
  return v;
end;
$$;
revoke all on function public.person_code_letters(integer) from public, anon, authenticated;

/** The person's ID of this kind. Made once; the same person always gets the same one back. Only triggers and this file call it: nobody may run it. */
create function public.give_person_code(p_kind text, p_user_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_code text; v_new text;
begin
  for i in 1..50 loop
    select code into v_code from public.person_codes where kind = p_kind and user_id = p_user_id;
    if found then return v_code; end if;
    v_new := case p_kind when 'club' then 'IVY-' || public.person_code_letters(5)
                         else 'AK-' || public.person_code_letters(3) || '-' || public.person_code_letters(3) end;
    -- Taken by somebody else: another try. Made for this person at the same moment: the next round finds it.
    insert into public.person_codes (code, kind, user_id) values (v_new, p_kind, p_user_id) on conflict do nothing;
  end loop;
  raise exception 'person_code_failed' using errcode = 'P0001';
end;
$$;
revoke all on function public.give_person_code(text, uuid) from public, anon, authenticated;

alter table public.profiles add column user_code text;

create function public.profile_user_code()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if new.user_code is distinct from old.user_code then raise exception 'person_code_is_permanent' using errcode = '42501'; end if;
  else
    new.user_code := public.give_person_code('user', new.id);
  end if;
  return new;
end;
$$;
revoke all on function public.profile_user_code() from public, anon, authenticated;

-- Everyone who is here already. Safe to run twice: a person who has one keeps it.
alter table public.profiles disable trigger user;
do $$
declare r record;
begin
  for r in select id from public.profiles where user_code is null loop
    update public.profiles set user_code = public.give_person_code('user', r.id) where id = r.id;
  end loop;
end $$;
alter table public.profiles enable trigger user;
create unique index profiles_user_code_uidx on public.profiles (user_code);
alter table public.profiles alter column user_code set not null;
create trigger zz_profile_user_code before insert or update on public.profiles for each row execute function public.profile_user_code();

-- Ivy Club: when somebody joins, on either side. Leaving and joining again gives the same ID back.
create function public.club_member_code()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.give_person_code('club', new.user_id);
  return null;
end;
$$;
revoke all on function public.club_member_code() from public, anon, authenticated;
do $$
declare r record;
begin
  for r in select distinct user_id from public.club_members loop perform public.give_person_code('club', r.user_id); end loop;
end $$;
create trigger zz_club_member_code after insert on public.club_members for each row execute function public.club_member_code();

/** Mine, and nobody else's. The club ID only while they are in the club. */
create function public.my_person_ids()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  return jsonb_build_object(
    'user', (select user_code from public.profiles where id = auth.uid() and deleted_at is null),
    'club', (select c.code from public.person_codes c where c.kind = 'club' and c.user_id = auth.uid() and exists (select 1 from public.club_members m where m.user_id = auth.uid())));
end;
$$;
revoke all on function public.my_person_ids() from public, anon;
grant execute on function public.my_person_ids() to authenticated;

/** What somebody typed or read out, made comparable: capitals, no dashes or spaces, and 0 with O, 1 with I and L. */
create function public.person_code_key(p_text text)
returns text language sql immutable set search_path = public as $$
  select translate(regexp_replace(upper(coalesce(p_text, '')), '[^A-Z0-9]', '', 'g'), '01L', 'OII');
$$;
revoke all on function public.person_code_key(text) from public, anon, authenticated;
create unique index person_codes_key_uidx on public.person_codes (public.person_code_key(code));

/** The person of a user ID or a club ID, with or without the letters in front. Null when there is none. For functions only. */
create function public.person_of_code(p_text text)
returns uuid language sql stable security definer set search_path = public as $$
  select c.user_id from (select public.person_code_key(p_text) as k) t
    join public.person_codes c on public.person_code_key(c.code) in (t.k, case when length(t.k) = 6 then 'AK' || t.k when length(t.k) = 5 then 'IVY' || t.k end)
   order by c.kind desc limit 1;
$$;
revoke all on function public.person_of_code(text) from public, anon, authenticated;

/** Whose record is it? The IDs of the people behind any record a staff screen shows (a booking, a payment, a photo, a chat, a case ...), and of an account itself.
    One answer for every screen, so no list had to change. IDs only: no name, phone or email. */
create function public.admin_record_people(p_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_ids uuid[] := p_ids[1:300];
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_finance', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((
    with chats as (  -- things inside a chat
      select x.id, x.conversation_id as chat from public.moderation_reviews x where x.id = any(v_ids)
      union all select x.id, x.conversation_id from public.chat_attachments x where x.id = any(v_ids)
      union all select x.id, x.conversation_id from public.chat_payment_flags x where x.id = any(v_ids)
      union all select x.id, x.conversation_id from public.chat_mistake_reports x where x.id = any(v_ids)
      union all select x.id, x.conversation_id from public.conversation_abuse_reports x where x.id = any(v_ids)
      union all select x.id, x.id from public.conversations x where x.id = any(v_ids)
    ), money as (  -- things about a payment
      select x.id, x.id as payment from public.payments x where x.id = any(v_ids)
      union all select x.id, x.payment_id from public.refunds x where x.id = any(v_ids)
      union all select x.id, x.payment_id from public.refund_requests x where x.id = any(v_ids)
    ), jobs as (  -- things about a booking
      select x.id, x.id as booking from public.bookings x where x.id = any(v_ids)
      union all select x.id, x.booking_id from public.booking_appeals x where x.id = any(v_ids)
      union all select x.id, x.booking_id from public.job_price_cases x where x.id = any(v_ids)
      union all select x.id, x.booking_id from public.visit_cases x where x.id = any(v_ids)
      union all select x.id, x.booking_id from public.visit_safety_checks x where x.id = any(v_ids)
    ), vendors as (  -- things of a vendor
      select x.id, x.vendor_profile_id as vendor from public.payouts x where x.id = any(v_ids)
      union all select x.id, x.vendor_profile_id from public.vendor_portfolio x where x.id = any(v_ids)
      union all select x.id, x.vendor_profile_id from public.vendor_bank_checks x where x.id = any(v_ids)
      union all select x.id, x.vendor_profile_id from public.inspection_bookings x where x.id = any(v_ids)
      union all select x.id, x.vendor_profile_id from public.claims x where x.id = any(v_ids)
      union all select x.id, x.vendor_profile_id from public.reviews x where x.id = any(v_ids)
      union all select m.id, p.vendor_profile_id from money m join public.payments p on p.id = m.payment
      union all select j.id, b.vendor_profile_id from jobs j join public.bookings b on b.id = j.booking
      union all select c.id, t.vendor_profile_id from chats c join public.conversation_participants t on t.conversation_id = c.chat and t.role = 'vendor'
    ), people as (
      select v.id, 'vendor' as side, p.user_id from vendors v join public.vendor_profiles p on p.id = v.vendor
      union all select j.id, 'buyer', b.buyer_user_id from jobs j join public.bookings b on b.id = j.booking
      union all select m.id, 'buyer', p.buyer_user_id from money m join public.payments p on p.id = m.payment
      union all select c.id, 'buyer', coalesce(t.user_id, w.user_id) from chats c join public.conversation_participants t on t.conversation_id = c.chat and t.role = 'buyer'
                       left join public.whatsapp_identities w on w.id = t.whatsapp_identity_id
      union all select x.id, 'buyer', x.buyer_user_id from public.inspection_bookings x where x.id = any(v_ids)
      union all select x.id, 'buyer', x.buyer_user_id from public.claims x where x.id = any(v_ids)
      union all select x.id, 'buyer', x.buyer_user_id from public.reviews x where x.id = any(v_ids)
      union all select x.id, 'buyer', coalesce(x.buyer_user_id, w.user_id) from public.requests x left join public.whatsapp_identities w on w.id = x.whatsapp_identity_id where x.id = any(v_ids)
      union all select x.id, 'buyer', coalesce(x.uploaded_by, w.user_id) from public.message_media x left join public.threads t on t.id = x.thread_id left join public.whatsapp_identities w on w.id = t.whatsapp_identity_id where x.id = any(v_ids)
      union all select x.id, 'person', x.id from public.profiles x where x.id = any(v_ids)
      union all select x.id, 'person', x.user_id from public.vendor_profiles x where x.id = any(v_ids)
      union all select x.id, 'person', x.user_id from public.whatsapp_identities x where x.id = any(v_ids)
      union all select x.id, 'person', w.user_id from public.threads x join public.whatsapp_identities w on w.id = x.whatsapp_identity_id where x.id = any(v_ids)
      union all select x.id, 'person', p.user_id from public.threads x join public.vendor_whatsapp_links l on l.identity_id = x.whatsapp_identity_id join public.vendor_profiles p on p.id = l.vendor_profile_id where x.id = any(v_ids)
      union all select x.id, 'person', x.user_id from public.support_tickets x where x.id = any(v_ids)
      union all select x.id, 'person', x.user_id from public.profile_avatars x where x.id = any(v_ids)
      union all select x.id, 'person', x.user_id from public.club_orders x where x.id = any(v_ids)
      union all select x.id, 'person', x.user_id from public.club_product_requests x where x.id = any(v_ids)
      union all select x.id, 'person', x.user_id from public.club_reviews x where x.id = any(v_ids)
      union all select x.id, 'person', o.user_id from public.club_claims x join public.club_orders o on o.id = x.order_id where x.id = any(v_ids)
      union all select x.id, 'person', x.user_id from public.prize_entries x where x.id = any(v_ids)
      union all select x.id, 'person', x.user_id from public.prize_winners x where x.id = any(v_ids)
    )
    select jsonb_object_agg(g.id, g.found) from (
      select p.id, jsonb_object_agg(p.side, c.code) as found from people p join public.person_codes c on c.kind = 'user' and c.user_id = p.user_id group by p.id) g), '{}'::jsonb);
end;
$$;
revoke all on function public.admin_record_people(uuid[]) from public, anon;
grant execute on function public.admin_record_people(uuid[]) to authenticated;

/** "Find by ID" in the admin header: what the ID is and which record to open. It returns no name and no other detail. */
create function public.admin_find_by_id(p_text text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_text text := upper(btrim(coalesce(p_text, ''))); v_id uuid; v_desk boolean := public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
begin
  if not (v_desk or public.has_admin_role(array['admin_finance'])) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if length(v_text) not between 4 and 60 then return null; end if;

  v_id := public.person_of_code(v_text);
  if v_id is null then select id into v_id from public.profiles where public_code = v_text; end if;
  if v_id is not null then return jsonb_build_object('kind', 'user', 'id', v_id); end if;
  select id into v_id from public.vendor_profiles where public_code = v_text;
  if v_id is not null then return jsonb_build_object('kind', 'vendor', 'id', v_id); end if;
  select id into v_id from public.bookings where public_code = v_text;
  if v_id is not null then return jsonb_build_object('kind', 'booking', 'id', v_id); end if;
  -- A visit has no page of its own: it is on its request.
  select request_id into v_id from public.inspection_bookings where public_code = v_text;
  if v_id is not null then return jsonb_build_object('kind', 'request', 'id', v_id); end if;
  select id into v_id from public.requests r where upper(r.request_ref) = v_text or upper(public.request_reference(r.id, r.request_ref)) = v_text order by r.created_at desc limit 1;
  if v_id is not null then return jsonb_build_object('kind', 'request', 'id', v_id); end if;
  select p.id into v_id from public.payments p
   where v_text in (upper(p.pay_number), upper(p.tx_ref), upper(p.invoice_number), upper(p.receipt_number))
      or exists (select 1 from public.invoices i where i.payment_id = p.id and upper(i.invoice_number) = v_text)
   order by p.created_at desc limit 1;
  if v_id is not null then return jsonb_build_object('kind', 'payment', 'id', v_id); end if;
  return null;
end;
$$;
revoke all on function public.admin_find_by_id(text) from public, anon;
grant execute on function public.admin_find_by_id(text) to authenticated;

-- Staff screens that showed BY-000001 show the ID.
select pg_temp.patch('public.record_code(uuid)', array[
  $a$(select public_code from public.profiles where id = p_id)$a$, $b$(select user_code from public.profiles where id = p_id)$b$]);
select pg_temp.patch('public.admin_club_groups(text)', array[$a$'code', p.public_code, 'left_at'$a$, $b$'code', p.user_code, 'left_at'$b$]);
select pg_temp.patch('public.admin_recruiter_rewards(text)', array[$a$'recruiter', p.public_code,$a$, $b$'recruiter', p.user_code,$b$]);

-- The searches find the ID, and still the old code.
select pg_temp.patch('public.admin_list_users_unrecorded(text)', array[
  $a$      or p.display_name ilike '%' || p_query || '%'
$a$, $b$      or p.id = public.person_of_code(p_query)
      or p.display_name ilike '%' || p_query || '%'
$b$]);
select pg_temp.patch('public.admin_payment_has_code(uuid, text)', array[
  $a$       exists (select 1 from public.profiles x where x.id = p.buyer_user_id and x.public_code ilike p_like)$a$,
  $b$       exists (select 1 from public.profiles x where x.id = p.buyer_user_id and x.public_code ilike p_like)
       or public.person_of_code(p_like) in (p.buyer_user_id, (select v.user_id from public.vendor_profiles v where v.id = p.vendor_profile_id))$b$]);

notify pgrst, 'reload schema';
