-- Plug Track, part 10 (Prompt 163): what sends a friend to staff review, and a friend who joined as a vendor. A friend under review stops
-- counting towards new rewards and what already waits is paused; nothing that was given is taken back until staff say no.
-- No bank detail, address, card or identity value is copied or returned: they are compared here and only a reason word and a count are kept.
-- Down: supabase/rollbacks/20261211000490_plug_abuse_controls.down.sql

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  ('plug_burst_count', 5, 2, 100, 'plug', 'count', 'Friends of one person joining close together that go to review'),
  ('plug_burst_minutes', 60, 5, 1440, 'plug', 'minutes', 'Joining close together means within')
on conflict (key) do nothing;

create table public.plug_reviews (
  id          uuid primary key default gen_random_uuid(),
  referral_id uuid not null references public.plug_referrals (id) on delete cascade,
  reason_code text not null check (reason_code in ('same_bank_account', 'same_address', 'same_card', 'same_identity', 'ring', 'burst')),
  -- Counts only.
  evidence    jsonb not null default '{}',
  status      text not null default 'OPEN' check (status in ('OPEN', 'APPROVED', 'REJECTED')),
  note        text check (char_length(note) <= 300),
  decided_by  uuid,
  decided_at  timestamptz,
  created_at  timestamptz not null default timezone('utc', now()),
  -- A reason that staff looked at does not come back for the same friend.
  unique (referral_id, reason_code)
);
create index plug_reviews_open_idx on public.plug_reviews (created_at) where status = 'OPEN';

-- A one-way mark of the card behind a payment. The card's digits never reach the database.
create table public.plug_card_marks (
  payment_id uuid primary key references public.payments (id) on delete cascade,
  user_id    uuid not null,
  mark       text not null check (mark ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default timezone('utc', now())
);
create index plug_card_marks_user_idx on public.plug_card_marks (user_id);

alter table public.plug_reviews enable row level security;
alter table public.plug_card_marks enable row level security;
revoke all on public.plug_reviews, public.plug_card_marks from public, anon, authenticated, service_role;
create policy plug_reviews_none on public.plug_reviews using (false) with check (false);
create policy plug_card_marks_none on public.plug_card_marks using (false) with check (false);

-- Called after a payment is confirmed. Keeps nothing while Plug is off.
create function public.plug_note_card(p_tx_ref text, p_mark text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.plug_service_only();
  if not public.feature_on('plug_enabled') or p_mark is null or p_mark !~ '^[0-9a-f]{64}$' then return; end if;
  insert into public.plug_card_marks (payment_id, user_id, mark)
  select p.id, p.buyer_user_id, public.plug_hash('card', p_mark) from public.payments p
   where p.paid_at is not null and (p.tx_ref = p_tx_ref or exists (select 1 from public.payment_attempts a where a.payment_id = p.id and a.tx_ref = p_tx_ref)) limit 1
  on conflict (payment_id) do nothing;
end;
$$;

-- What two accounts can have in common. Only ever compared, never returned to anyone.
create function public.plug_marks(p_user uuid)
returns table (reason text, mark text) language sql stable security definer set search_path = public as $$
  with v as (select * from public.vendor_profiles where user_id = p_user), a as (
    select regexp_replace(lower(x.t), '[^a-z0-9]', '', 'g') as t from (
      select unnest(array[home_address, business_address]) as t from v
      union all select r.need_payload #>> '{structured,venueText}' from public.requests r where r.buyer_user_id = p_user) x)
  select 'same_bank_account', b.bank_code || '|' || b.account_last4 || '|' || regexp_replace(lower(b.account_name), '[^a-z]', '', 'g')
    from public.vendor_bank_accounts b join v on v.id = b.vendor_profile_id
  union
  select 'same_identity', x.m from v, lateral (values
      (v.date_of_birth || '|' || 'nin' || v.nin_last4), (v.date_of_birth || '|' || 'bvn' || v.bvn_last4),
      (v.date_of_birth || '|' || nullif(regexp_replace(lower(v.legal_name), '[^a-z]', '', 'g'), ''))) x(m)
   where v.identity_check_status in ('matched', 'manual') and x.m is not null
  -- A full address only: "Lekki" alone would match everybody.
  union select 'same_address', a.t from a where length(a.t) >= 12 and a.t ~ '[0-9]' and a.t ~ '[a-z]'
  union select 'same_card', c.mark from public.plug_card_marks c where c.user_id = p_user;
$$;

-- Looks at one friend and opens a review entry for each new reason. True when a new one was opened.
create function public.plug_watch(p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  r public.plug_referrals; v_new integer; v_first text;
  v_most integer := public.usage_setting('plug_burst_count', 5); v_minutes integer := public.usage_setting('plug_burst_minutes', 60);
  v_window interval := make_interval(mins => v_minutes);
begin
  select * into r from public.plug_referrals where id = p_id;
  if r.id is null or r.status in ('INVITED', 'REVERSED', 'REJECTED') then return false; end if;
  with recursive up (user_id, n) as (
    select r.referrer_user_id, 1
    union all
    select p.referrer_user_id, up.n + 1 from up join public.plug_referrals p on p.invitee_user_id = up.user_id
     where up.n < 50 and up.user_id <> r.invitee_user_id and p.status not in ('INVITED', 'REVERSED', 'REJECTED')
  ), found (reason, evidence) as (
    select f.reason, jsonb_build_object('shared', count(*)) from public.plug_marks(r.invitee_user_id) f
      join public.plug_marks(r.referrer_user_id) g using (reason, mark) group by f.reason
    union all
    select 'ring', jsonb_build_object('people', min(up.n)) from up where up.user_id = r.invitee_user_id having count(*) > 0
    union all
    -- This friend is part of a group of that size that joined within the window.
    select 'burst', jsonb_build_object('friends', max(k.n), 'minutes', v_minutes) from (
      select (select count(*) from public.plug_referrals o where o.referrer_user_id = r.referrer_user_id and o.status <> 'INVITED'
                 and o.joined_at > q.joined_at - v_window and o.joined_at <= q.joined_at) as n
        from public.plug_referrals q where q.referrer_user_id = r.referrer_user_id and q.status <> 'INVITED' and q.joined_at >= r.joined_at and q.joined_at < r.joined_at + v_window) k
     having max(k.n) >= v_most
  ), made as (
    insert into public.plug_reviews (referral_id, reason_code, evidence) select r.id, found.reason, found.evidence from found
    on conflict (referral_id, reason_code) do nothing returning reason_code
  )
  select count(*), min(reason_code) into v_new, v_first from made;
  if v_new = 0 then return false; end if;
  update public.plug_referrals set review_flag = true, review_reason_code = coalesce(review_reason_code, v_first) where id = r.id;
  return true;
end;
$$;

-- Staff decide. No on one reason ends the friend; the friend goes on when every reason was answered with yes.
create function public.admin_plug_review(p_review uuid, p_approve boolean, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare w public.plug_reviews; r public.plug_referrals; v_note text := btrim(coalesce(p_note, '')); v_next text; v_now timestamptz := timezone('utc', now());
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'decision_required' using errcode = '22023'; end if;
  if char_length(v_note) < 5 or char_length(v_note) > 300 then raise exception 'reason_required' using errcode = '22023'; end if;
  select * into r from public.plug_referrals where id = (select referral_id from public.plug_reviews where id = p_review) for update;
  select * into w from public.plug_reviews where id = p_review for update;
  if w.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if w.status <> 'OPEN' then raise exception 'already_decided' using errcode = '22023'; end if;
  update public.plug_reviews set status = case when p_approve then 'APPROVED' else 'REJECTED' end, note = v_note, decided_by = auth.uid(), decided_at = v_now
   where id = w.id or not p_approve and referral_id = r.id and status = 'OPEN';
  if not p_approve then
    perform public.plug_reverse(r.id, case when r.status = 'CLEARED' then 'REVERSED' else 'REJECTED' end, 'review_rejected');
    perform public.plug_refresh(r.referrer_user_id, r.referrer_mode);
  else
    select reason_code into v_next from public.plug_reviews where referral_id = r.id and status = 'OPEN' order by created_at, reason_code limit 1;
    update public.plug_referrals set review_flag = v_next is not null, review_reason_code = v_next where id = r.id;
    perform public.plug_check(r.id);
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'plug_review_decided', 'plug_reviews', w.id, jsonb_build_object('referral_id', r.id, 'reason_code', w.reason_code, 'approved', p_approve));
  return jsonb_build_object('ok', true, 'open', v_next is not null);
end;
$$;

revoke all on function public.plug_note_card(text, text) from public, anon, authenticated;
grant execute on function public.plug_note_card(text, text) to service_role;
revoke all on function public.plug_marks(uuid), public.plug_watch(uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_plug_review(uuid, boolean, text) from public, anon, service_role;
grant execute on function public.admin_plug_review(uuid, boolean, text) to authenticated;

-- Two people cannot be each other's friend. A longer ring goes to review.
select public.migration_patch('490', 'public.plug_attach(uuid, public.plug_codes, text, text, uuid)', array[
  $a$  perform pg_advisory_xact_lock(hashtext('plug_attach:' || p_user::text));
$a$,
  $a$  if exists (select 1 from public.plug_referrals where invitee_user_id = p_code.user_id and referrer_user_id = p_user and status not in ('INVITED', 'REJECTED')) then return 'invalid'; end if;
  perform pg_advisory_xact_lock(hashtext('plug_attach:' || p_user::text));
$a$]);

select public.migration_patch('490', 'public.plug_check(uuid)', array[
  $a$  if r.status = 'JOINED' and v_on and not r.review_flag then
$a$,
  $a$  if v_on and public.plug_watch(r.id) then r.review_flag := true; end if;

  if r.status = 'JOINED' and v_on and not r.review_flag then
$a$]);

-- A friend who joined as a vendor counts once approved, and their first job is one they did, not one they bought.
select public.migration_patch('490', 'public.plug_has_activity(uuid)', array[
  $a$  select exists (select 1 from public.bookings where p_user in (buyer_user_id, vendor_user_id) and current_stage not in ('cancelled', 'expired'))
$a$,
  $a$  select (not exists (select 1 from public.plug_referrals where invitee_user_id = p_user and mode_of_signup = 'vendor')
          or exists (select 1 from public.vendor_profiles where user_id = p_user and status = 'approved'))
     and (exists (select 1 from public.bookings where p_user in (buyer_user_id, vendor_user_id) and current_stage not in ('cancelled', 'expired'))
$a$,
  $a$status::text not in ('draft', 'needs_clarification', 'waiting_for_account'));$a$,
  $a$status::text not in ('draft', 'needs_clarification', 'waiting_for_account')));$a$]);
select public.migration_patch('490', 'public.plug_job(uuid, uuid)', array[
  $a$     where p_user in (k.buyer_user_id, k.vendor_user_id) and (p_booking is null$a$,
  $a$     where p_user in (k.buyer_user_id, k.vendor_user_id)
       and (k.vendor_user_id = p_user or not exists (select 1 from public.plug_referrals g where g.invitee_user_id = p_user and g.mode_of_signup = 'vendor'))
       and (p_booking is null$a$]);

-- The count for new rewards leaves out friends under review; the count that keeps an old reward does not.
select public.migration_patch('490', 'public.plug_refresh(uuid, text)', array[
  $a$v_first boolean; v_step integer;$a$, $a$v_first boolean; v_step integer; v_all_active integer; v_all_cleared integer;$a$,
  $a$count(*) filter (where status in ('ACTIVE', 'FIRST_JOB_PAID', 'CLEARED')), count(*) filter (where status = 'CLEARED')
    into t.joined_count, t.active_count, t.cleared_count
$a$,
  $a$count(*) filter (where status in ('ACTIVE', 'FIRST_JOB_PAID', 'CLEARED') and not review_flag), count(*) filter (where status = 'CLEARED' and not review_flag),
         count(*) filter (where status in ('ACTIVE', 'FIRST_JOB_PAID', 'CLEARED')), count(*) filter (where status = 'CLEARED')
    into t.joined_count, t.active_count, t.cleared_count, v_all_active, v_all_cleared
$a$,
  $a$where s.needs <> 'self' and r.referrer_user_id = p_user and r.referrer_mode = p_mode
$a$,
  $a$where s.needs <> 'self' and not r.review_flag and r.referrer_user_id = p_user and r.referrer_mode = p_mode
$a$,
  $a$           and (s.needs = 'active' and r.status = 'VERIFIED' and public.plug_has_activity(r.invitee_user_id) or s.needs = 'cleared' and r.status = 'FIRST_JOB_PAID')) x
$a$,
  $a$           and (s.needs = 'active' and r.status = 'VERIFIED' and public.plug_has_activity(r.invitee_user_id) or s.needs = 'cleared' and r.status = 'FIRST_JOB_PAID'
             or r.review_flag and (r.status = 'CLEARED' or s.needs = 'active' and r.status in ('ACTIVE', 'FIRST_JOB_PAID')))) x
$a$,
  $a$w.status in ('VESTED', 'USED') and s.needs <> 'self') then
$a$,
  $a$w.status in ('VESTED', 'USED') and s.needs <> 'self' and case s.needs when 'active' then v_all_active else v_all_cleared end < s.friends) then
$a$]);
select public.migration_patch('490', 'public.plug_steps(uuid, text)', array[
  $a$where referrer_user_id = p_user and referrer_mode = p_mode)$a$, $a$where referrer_user_id = p_user and referrer_mode = p_mode and not review_flag)$a$]);

notify pgrst, 'reload schema';
