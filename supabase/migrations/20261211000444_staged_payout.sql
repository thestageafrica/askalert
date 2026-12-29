-- Staged payout: the buyer pays once, the vendor is paid in parts.
--   * Off by default. Switch: feature_switches.staged_payout, super admin only, audited.
--   * The plan is fixed on the vendor's quote or job price, so the vendor sees each part and its payout fee before the buyer accepts.
--   * The buyer confirms the plan before the invoice. The invoice carries it, and what was invoiced is what is paid out.
--   * Each part is a payout row of its own, so approval, method, fee, dispute pause and "paid once" work on it as they do today.
--   * Off means one payment and one payout for anything not yet invoiced. A booking already paid keeps its parts until they are done.
-- Down: supabase/rollbacks/20261211000444_staged_payout.down.sql

insert into public.feature_switches (key, enabled) values ('staged_payout', false) on conflict (key) do nothing;
insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  ('staged_min_booking', 5000000, 100000, 1000000000, 'staged', 'naira', 'Smallest price that can be paid out in parts'),
  ('staged_min_stage', 1000000, 10000, 100000000, 'staged', 'naira', 'Smallest part. A smaller one joins the next part'),
  ('staged_auto_release_days', 3, 1, 30, 'staged', 'days', 'Days for the buyer to answer when the vendor says a part is ready'),
  ('staged_after_done_days', 7, 1, 60, 'staged', 'days', 'Days after the job is done, for a last part that waits'),
  ('staged_buyer_release', 2, 1, 2, 'staged', 'choice', 'The buyer can agree that a part is ready'),
  ('staged_auto_release', 2, 1, 2, 'staged', 'choice', 'A ready part is agreed by itself when the buyer does not answer'),
  ('staged_staff_release', 2, 1, 2, 'staged', 'choice', 'Staff can make a part due early'),
  ('staged_refund_sent_parts', 1, 1, 2, 'staged', 'choice', 'A full refund also returns parts the vendor was already paid, to be recovered from the vendor')
on conflict (key) do nothing;

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(p_sig::regprocedure), chr(13), ''); i int := 1;
begin
  while i < array_length(p_pairs, 1) loop
    if position(p_pairs[i] in d) = 0 then raise exception 'patch_target_missing: % %', p_sig, i; end if;
    d := replace(d, p_pairs[i], p_pairs[i + 1]);
    i := i + 2;
  end loop;
  execute d;
end;
$$;

-- ---------------------------------------------------------------- plans and where they apply

-- stages: [{name, pct, trigger}] in order. Triggers: start (work starts), buyer_ok (the vendor says it is ready and the buyer
-- agrees, or does not answer), done (the job is done), after_done (some days later), staff (staff decide).
create function public.staged_plan_problem(p_stages jsonb) returns text
language plpgsql immutable set search_path = public as $$
declare s jsonb; v_sum integer := 0; v_n integer;
begin
  if jsonb_typeof(p_stages) is distinct from 'array' then return 'stages_invalid'; end if;
  v_n := jsonb_array_length(p_stages);
  if v_n not between 2 and 5 then return 'stages_count'; end if;
  for s in select value from jsonb_array_elements(p_stages) loop
    if char_length(btrim(coalesce(s->>'name', ''))) not between 2 and 40 then return 'stage_name'; end if;
    if coalesce(s->>'pct', '') !~ '^[0-9]{1,2}$' or (s->>'pct')::integer < 5 then return 'stage_percent'; end if;
    if coalesce(s->>'trigger', '') not in ('start', 'buyer_ok', 'done', 'after_done', 'staff') then return 'stage_trigger'; end if;
    v_sum := v_sum + (s->>'pct')::integer;
  end loop;
  if v_sum <> 100 then return 'percent_total'; end if;
  -- The last part waits for the finished job, so a vendor cannot be paid in full before it.
  if p_stages->(v_n - 1)->>'trigger' not in ('done', 'after_done') then return 'last_stage_trigger'; end if;
  return null;
end;
$$;

create table public.staged_payout_plans (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 60),
  stages jsonb not null check (public.staged_plan_problem(stages) is null),
  active boolean not null default true,
  is_default boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  check (active or not is_default)
);
create unique index staged_payout_plans_one_default on public.staged_payout_plans (is_default) where is_default;
create table public.staged_payout_categories (category_slug text primary key, added_by uuid, added_at timestamptz not null default now());
create table public.vendor_payout_plan_choice (
  vendor_profile_id uuid primary key references public.vendor_profiles(id) on delete cascade,
  plan_id uuid not null references public.staged_payout_plans(id) on delete cascade,
  chosen_at timestamptz not null default now()
);
alter table public.staged_payout_plans enable row level security;
alter table public.staged_payout_categories enable row level security;
alter table public.vendor_payout_plan_choice enable row level security;
revoke all on public.staged_payout_plans, public.staged_payout_categories, public.vendor_payout_plan_choice from anon, authenticated;
grant select on public.staged_payout_plans, public.staged_payout_categories, public.vendor_payout_plan_choice to authenticated;
create policy staged_plans_staff on public.staged_payout_plans for select to authenticated using (public.is_admin());
create policy staged_categories_staff on public.staged_payout_categories for select to authenticated using (public.is_admin());
create policy payout_plan_choice_read on public.vendor_payout_plan_choice for select to authenticated
  using (public.is_admin() or exists (select 1 from public.vendor_profiles vp where vp.id = vendor_profile_id and vp.user_id = auth.uid()));
create policy staged_plans_service on public.staged_payout_plans for all to service_role using (true) with check (true);
create policy staged_categories_service on public.staged_payout_categories for all to service_role using (true) with check (true);
create policy payout_plan_choice_service on public.vendor_payout_plan_choice for all to service_role using (true) with check (true);

insert into public.staged_payout_plans (name, stages, is_default) values
  ('Start and finish', '[{"name":"When work starts","pct":40,"trigger":"start"},{"name":"When the job is done","pct":60,"trigger":"done"}]', true),
  ('Start, halfway and finish', '[{"name":"When work starts","pct":30,"trigger":"start"},{"name":"Halfway","pct":30,"trigger":"buyer_ok"},{"name":"When the job is done","pct":40,"trigger":"done"}]', false);

alter table public.quotes add column payout_plan jsonb;
alter table public.bookings add column payout_plan jsonb, add column payout_plan_confirmed text;
alter table public.payouts
  add column stage_no integer not null default 1 check (stage_no between 1 and 5),
  add column stage_count integer not null default 1 check (stage_count between 1 and 5),
  add column stage_name text, add column stage_pct integer, add column stage_trigger text, add column stage_ready_at timestamptz;
drop index public.payouts_payment_id_uidx;
create unique index payouts_payment_stage_uidx on public.payouts (payment_id, stage_no);
grant select (stage_no, stage_count, stage_name, stage_pct, stage_trigger, stage_ready_at) on public.payouts to authenticated;

-- What a vendor gets for a price: their share, then the parts with the payout fee on each. Small parts join the next one.
create function public.staged_parts(p_stages jsonb, p_vendor_minor integer) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_min integer := public.usage_setting('staged_min_stage', 1000000); v_fee jsonb := public.payout_fee_current_snapshot();
  s jsonb; v_out jsonb := '[]'; v_pct integer := 0; v_last jsonb;
begin
  for s in select value from jsonb_array_elements(p_stages) loop
    v_pct := v_pct + (s->>'pct')::integer;
    continue when (p_vendor_minor::bigint * v_pct / 100) < v_min or (public.payout_fee_for(v_fee, p_vendor_minor::bigint * v_pct / 100)->>'held')::boolean;
    v_out := v_out || jsonb_build_array(s || jsonb_build_object('pct', v_pct));
    v_pct := 0;
  end loop;
  if v_pct > 0 then
    -- The last part is too small: the one before it waits and joins it.
    v_last := v_out->-1;
    if v_last is null then return null; end if;
    v_out := (v_out - (-1)) || jsonb_build_array((p_stages->-1) || jsonb_build_object('pct', (v_last->>'pct')::integer + v_pct));
  end if;
  return case when jsonb_array_length(v_out) > 1 then v_out end;
end;
$$;
revoke all on function public.staged_parts(jsonb, integer) from public, anon, authenticated;

create function public.staged_vendor_share(p_price_minor integer, p_purpose text, p_booking_id uuid, p_full_price integer, p_credited integer) returns integer
language sql stable security definer set search_path = public as $$
  select (public.split_payment(p_price_minor, p_purpose, public.booking_split_settings(row_to_json(r)::jsonb, p_booking_id), p_credited, p_full_price)->>'vendor_amount_minor')::integer
    from public.get_active_rate_settings() r;
$$;
revoke all on function public.staged_vendor_share(integer, text, uuid, integer, integer) from public, anon, authenticated;

create function public.staged_plan_for(p_vendor uuid, p_category text, p_price_minor integer, p_vendor_minor integer) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pl public.staged_payout_plans; v_parts jsonb;
begin
  if not public.feature_on('staged_payout') or p_category is null or coalesce(p_price_minor, 0) < public.usage_setting('staged_min_booking', 5000000)
     or not exists (select 1 from public.staged_payout_categories c where c.category_slug = p_category) then
    return null;
  end if;
  select p.* into pl from public.staged_payout_plans p join public.vendor_payout_plan_choice c on c.plan_id = p.id
   where c.vendor_profile_id = p_vendor and p.active;
  if pl.id is null then select * into pl from public.staged_payout_plans where is_default and active; end if;
  if pl.id is null then return null; end if;
  v_parts := public.staged_parts(pl.stages, p_vendor_minor);
  return case when v_parts is not null then jsonb_build_object('plan_id', pl.id, 'name', pl.name, 'stages', v_parts) end;
end;
$$;
revoke all on function public.staged_plan_for(uuid, text, integer, integer) from public, anon, authenticated;

-- The plan goes on the quote when it is sent or its price changes.
create function public.quotes_payout_plan() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'inspection_offer' then
    new.payout_plan := null;
  elsif new.status in ('draft', 'sent', 'viewed', 'countered') and (tg_op = 'INSERT' or new.amount_minor is distinct from old.amount_minor or old.status = 'draft') then
    new.payout_plan := public.staged_plan_for(new.vendor_profile_id, (select r.category_slug from public.requests r where r.id = new.request_id), new.amount_minor,
      public.staged_vendor_share(new.amount_minor, 'service_payment', null, null, 0));
  end if;
  return new;
end;
$$;
revoke all on function public.quotes_payout_plan() from public, anon, authenticated;
create trigger quotes_payout_plan before insert or update of amount_minor, kind, status on public.quotes for each row execute function public.quotes_payout_plan();

create function public.booking_category(p_booking public.bookings) returns text
language sql stable security definer set search_path = public as $$
  select r.category_slug from public.missions m join public.requests r on r.id = m.request_id where m.id = p_booking.mission_id;
$$;
revoke all on function public.booking_category(public.bookings) from public, anon, authenticated;

-- A booking takes the plan of the quote that was accepted. After a visit the job price decides it again.
create function public.bookings_payout_plan() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_left integer; v_purpose text;
begin
  if tg_op = 'INSERT' then
    if new.payout_plan is null and new.quote_id is not null then
      select q.payout_plan into new.payout_plan from public.quotes q where q.id = new.quote_id;
    end if;
  elsif new.job_price_minor is distinct from old.job_price_minor and new.job_price_minor is not null then
    v_left := greatest(new.job_price_minor - coalesce(new.credited_fee_minor, 0), 0);
    v_purpose := case when coalesce(new.credited_fee_minor, 0) > 0 then 'inspection_balance' else 'service_payment' end;
    new.payout_plan := case when v_left > 0 then public.staged_plan_for(new.vendor_profile_id, public.booking_category(new), v_left,
      public.staged_vendor_share(v_left, v_purpose, new.id, case when v_purpose = 'inspection_balance' then new.job_price_minor end, 0)) end;
    new.payout_plan_confirmed := null;
  end if;
  return new;
end;
$$;
revoke all on function public.bookings_payout_plan() from public, anon, authenticated;
create trigger bookings_payout_plan before insert or update of job_price_minor on public.bookings for each row execute function public.bookings_payout_plan();

-- ---------------------------------------------------------------- the check before the invoice

create function public.payout_plan_key(p_plan jsonb) returns text language sql immutable set search_path = public as $$ select md5(p_plan::text) $$;
revoke all on function public.payout_plan_key(jsonb) from public, anon, authenticated;

-- What this buyer is about to pay, and how the vendor is paid. Reads only: nothing is accepted and no invoice is made.
create function public.buyer_payment_check(p_quote_id uuid default null, p_booking_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); q public.quotes; b public.bookings; v_price integer; v_purpose text; v_plan jsonb; v_quote jsonb;
  r public.rate_settings; v_split jsonb; v_total integer; v_snap jsonb;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_booking_id is not null then
    select * into b from public.bookings where id = p_booking_id and buyer_user_id = v_uid;
    if b.id is null then raise exception 'not_authorised' using errcode = '42501'; end if;
    v_purpose := case when b.current_stage = 'inspection_fee' then 'inspection_fee' when coalesce(b.credited_fee_minor, 0) > 0 then 'inspection_balance' else 'service_payment' end;
    v_quote := public.booking_payment_quote(b, v_purpose);
    if not coalesce((v_quote->>'ok')::boolean, false) then raise exception 'payment_not_allowed_now' using errcode = '22023'; end if;
    v_price := (v_quote->>'amount_minor')::integer;
    v_plan := case when v_purpose <> 'inspection_fee' then b.payout_plan end;
  else
    select x.* into q from public.quotes x join public.requests rq on rq.id = x.request_id where x.id = p_quote_id and rq.buyer_user_id = v_uid;
    if q.id is null then raise exception 'not_authorised' using errcode = '42501'; end if;
    v_price := q.amount_minor;
    v_purpose := case when q.kind = 'inspection_offer' then 'inspection_fee' else 'service_payment' end;
    v_plan := q.payout_plan;
  end if;
  if not public.feature_on('staged_payout') then v_plan := null; end if;
  select * into r from public.get_active_rate_settings();
  v_split := public.split_payment(v_price, v_purpose, public.booking_split_settings(row_to_json(r)::jsonb, b.id), 0, case when v_purpose = 'inspection_balance' then b.job_price_minor end);
  v_total := v_price + case when coalesce((v_split->>'vat_on_top')::boolean, false) then (v_split->>'vat_minor')::integer else 0 end;
  v_snap := public.processing_line(public.processing_snapshot_for(r, v_purpose), v_total, 'local');
  return jsonb_build_object('price_minor', v_price, 'vat_minor', v_total - v_price, 'processing_fee_minor', v_snap->'fee_minor', 'total_minor', v_snap->'total_minor',
    'plan', case when v_plan is not null then jsonb_build_object('key', public.payout_plan_key(v_plan), 'name', v_plan->'name', 'stages', v_plan->'stages',
      'answer_days', public.usage_setting('staged_auto_release_days', 3), 'after_days', public.usage_setting('staged_after_done_days', 7)) end);
end;
$$;
revoke all on function public.buyer_payment_check(uuid, uuid) from public, anon;
grant execute on function public.buyer_payment_check(uuid, uuid) to authenticated;

create function public.buyer_confirm_payout_plan(p_booking_id uuid, p_plan_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.bookings;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if b.id is null or b.buyer_user_id is distinct from auth.uid() then raise exception 'not_authorised' using errcode = '42501'; end if;
  if b.payout_plan is null or not public.feature_on('staged_payout') then return jsonb_build_object('ok', true, 'plan', false); end if;
  if public.payout_plan_key(b.payout_plan) is distinct from p_plan_key then raise exception 'plan_changed' using errcode = '22023'; end if;
  update public.bookings set payout_plan_confirmed = p_plan_key where id = b.id;
  perform public.booking_write_event(b.id, 'payout_plan_confirmed', 'buyer', null, jsonb_build_object('stages', jsonb_array_length(b.payout_plan->'stages')), 'plan_ok:' || p_plan_key);
  return jsonb_build_object('ok', true, 'plan', true);
end;
$$;
revoke all on function public.buyer_confirm_payout_plan(uuid, text) from public, anon;
grant execute on function public.buyer_confirm_payout_plan(uuid, text) to authenticated;

drop function public.buyer_checkout_quote(uuid, text);
create function public.buyer_checkout_quote(p_quote_id uuid, p_idempotency_key text default null, p_plan_key text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_accept jsonb;
  v_booking_id uuid;
  v_inspection_id uuid;
  v_pay jsonb;
begin
  v_accept := public.buyer_accept_quote(p_quote_id);
  v_booking_id := (v_accept->>'booking_id')::uuid;
  v_inspection_id := (v_accept->>'inspection_booking_id')::uuid;

  if v_inspection_id is not null then
    v_pay := public.buyer_initiate_inspection_payment(v_inspection_id, p_idempotency_key);
    return v_accept || jsonb_build_object('payment', v_pay);
  end if;

  if v_booking_id is not null then
    if p_plan_key is not null then perform public.buyer_confirm_payout_plan(v_booking_id, p_plan_key); end if;
    v_pay := public.buyer_initiate_booking_payment(v_booking_id, p_idempotency_key);
    return v_accept || jsonb_build_object('payment', v_pay);
  end if;

  return v_accept || jsonb_build_object('payment', null);
end;
$$;
revoke all on function public.buyer_checkout_quote(uuid, text, text) from public, anon;
grant execute on function public.buyer_checkout_quote(uuid, text, text) to authenticated;

-- The invoice carries the confirmed plan. While the switch is on, a changed plan closes the unpaid invoice and makes a new one.
select pg_temp.patch('public.create_booking_payment(uuid,text,text)', array[
  $a$  v_on_top   boolean := false;
begin$a$, $a$  v_on_top   boolean := false;
  v_plan     jsonb;
begin$a$,
  $a$  if v_quote ? 'change_id' then$a$, $a$  if p_purpose in ('service_payment', 'inspection_balance') and public.feature_on('staged_payout') then
    v_plan := v_b.payout_plan;
  end if;
  if v_quote ? 'change_id' then$a$,
  $a$    if coalesce(v_existing.base_minor, v_existing.amount_minor) = v_amount then$a$,
  $a$    if coalesce(v_existing.base_minor, v_existing.amount_minor) = v_amount
       and (v_plan is null or v_plan = nullif(v_existing.breakdown_snapshot->'payout_plan', 'null'::jsonb)) then$a$,
  $a$  -- The invoice the buyer sees: same shape as a plan invoice.$a$, $a$  if v_plan is not null and v_b.payout_plan_confirmed is distinct from public.payout_plan_key(v_plan) then
    raise exception 'plan_not_confirmed' using errcode = '22023';
  end if;

  -- The invoice the buyer sees: same shape as a plan invoice.$a$,
  $a$  v_tx_ref := 'aa_bk_'$a$, $a$  if v_plan is not null then
    v_snapshot := v_snapshot || jsonb_build_object('payout_plan', v_plan);
  end if;

  v_tx_ref := 'aa_bk_'$a$]);

-- Paying from WhatsApp: when a plan has to be read first, the reply is the link into the app, and nothing changes.
select pg_temp.patch('public.booking_wa_apply_pre45(uuid,uuid,text,integer,text,jsonb)', array[
  $a$  exception when others then$a$, $a$  exception when others then
    if sqlerrm like '%plan_not_confirmed%' then return jsonb_build_object('status', 'app_only'); end if;$a$]);

-- ---------------------------------------------------------------- the parts

-- The payout made when the money arrives is cut into the parts on the invoice. The kobo left over go to the last part.
create function public.payouts_cut_into_parts() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_stages jsonb; s jsonb; v_n integer; i integer := 0; v_amount integer; v_used integer := 0;
begin
  if new.stage_no <> 1 or new.stage_count <> 1 or new.payment_id is null or new.status <> 'pending' then return null; end if;
  select p.breakdown_snapshot->'payout_plan'->'stages' into v_stages from public.payments p where p.id = new.payment_id and not coalesce(p.provider_split, false);
  if jsonb_typeof(v_stages) is distinct from 'array' then return null; end if;
  v_n := jsonb_array_length(v_stages);
  if v_n < 2 then return null; end if;
  for s in select value from jsonb_array_elements(v_stages) loop
    i := i + 1;
    v_amount := case when i = v_n then new.amount_minor - v_used else (new.amount_minor::bigint * (s->>'pct')::integer / 100)::integer end;
    v_used := v_used + v_amount;
    if i = 1 then
      update public.payouts set amount_minor = v_amount, stage_count = v_n, stage_name = s->>'name', stage_pct = (s->>'pct')::integer, stage_trigger = s->>'trigger' where id = new.id;
    else
      insert into public.payouts (vendor_profile_id, payment_id, booking_id, amount_minor, currency, status, method, stage, reference,
        stage_no, stage_count, stage_name, stage_pct, stage_trigger)
      values (new.vendor_profile_id, new.payment_id, new.booking_id, v_amount, new.currency, 'pending', new.method, new.stage, new.reference || '-' || i,
        i, v_n, s->>'name', (s->>'pct')::integer, s->>'trigger');
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function public.payouts_cut_into_parts() from public, anon, authenticated;
create trigger payouts_cut_into_parts after insert on public.payouts for each row execute function public.payouts_cut_into_parts();

-- Work starts: the first part falls due.
create function public.bookings_start_part() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.payouts set eligible_at = timezone('utc', now()) where booking_id = new.id and stage_trigger = 'start' and status = 'pending' and eligible_at is null;
  return null;
end;
$$;
revoke all on function public.bookings_start_part() from public, anon, authenticated;
create trigger bookings_start_part after update of started_at on public.bookings
  for each row when (old.started_at is null and new.started_at is not null) execute function public.bookings_start_part();

-- Job done: everything falls due except a part that waits some days, or for staff.
select pg_temp.patch('public.bookings_payout_gates()', array[
  $a$       set eligible_at = timezone('utc', now())
     where booking_id = new.id and status = 'pending'
       and (eligible_at is null or eligible_at > timezone('utc', now()));$a$,
  $a$       set eligible_at = timezone('utc', now()) + case when stage_trigger = 'after_done' then make_interval(days => public.usage_setting('staged_after_done_days', 7)) else interval '0' end
     where booking_id = new.id and status = 'pending' and stage_trigger is distinct from 'staff'
       and (eligible_at is null or eligible_at > timezone('utc', now()));$a$,
  $a$from public.payouts where booking_id = new.id and status = 'pending';$a$,
  $a$from public.payouts where booking_id = new.id and status = 'pending' and eligible_at <= timezone('utc', now());$a$]);

-- A part of a vendor who is suspended does not go out. Staff see why; the automatic run skips it (AA002).
create function public.payouts_part_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'processing' and old.status = 'pending' and new.stage_count > 1
     and exists (select 1 from public.vendor_profiles vp where vp.id = new.vendor_profile_id and vp.status = 'suspended') then
    raise exception 'vendor_suspended' using errcode = 'AA002';
  end if;
  return new;
end;
$$;
revoke all on function public.payouts_part_guard() from public, anon, authenticated;
create trigger payouts_part_guard before update of status on public.payouts for each row execute function public.payouts_part_guard();

insert into public.notification_templates (event_key, mode, title_tmpl, body_tmpl, deep_link, channels)
select x.k, x.m, x.t, x.b, x.l, '["in_app","push"]'::jsonb from (values
  ('payout.part_ready', 'buyer', 'Is this part done?', 'The vendor says "{{part}}" is ready. Check it and answer within {{days}} days, or it counts as agreed.', '/app/requests/'),
  ('payout.part_agreed', 'vendor', 'The buyer agreed', 'The buyer agreed that "{{part}}" is ready. Your payment for it is being prepared.', '/vendor/earnings/')) x(k, m, t, b, l)
on conflict do nothing;
insert into public.push_event_allowlist (event_type, mode, key, throttle_minutes) values
  ('payout.part_ready', 'buyer', 'buyer_part_ready', 0), ('payout.part_agreed', 'vendor', 'vendor_part_agreed', 0);

create function public.vendor_part_ready(p_payout_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.payouts; b public.bookings; v_days integer := public.usage_setting('staged_auto_release_days', 3);
begin
  select * into o from public.payouts where id = p_payout_id for update;
  if auth.uid() is null or o.id is null or not exists (select 1 from public.vendor_profiles vp where vp.id = o.vendor_profile_id and vp.user_id = auth.uid()) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into b from public.bookings where id = o.booking_id;
  if o.stage_ready_at is not null or o.eligible_at is not null then return jsonb_build_object('ok', true, 'already', true); end if;
  if o.stage_trigger is distinct from 'buyer_ok' or o.status <> 'pending' then raise exception 'part_not_open' using errcode = '22023'; end if;
  if o.frozen or b.current_stage is distinct from 'service' or b.started_at is null then raise exception 'job_not_running' using errcode = '22023'; end if;
  if exists (select 1 from public.payouts x where x.payment_id = o.payment_id and x.stage_no < o.stage_no and x.eligible_at is null and x.status = 'pending') then
    raise exception 'earlier_part_first' using errcode = '22023';
  end if;
  update public.payouts set stage_ready_at = timezone('utc', now()),
    eligible_at = case when public.usage_setting('staged_auto_release', 2) = 2 then timezone('utc', now()) + make_interval(days => v_days) end where id = o.id;
  perform public.booking_write_event(b.id, 'payout_part_ready', 'vendor', null, jsonb_build_object('part', o.stage_name), 'part_ready:' || o.id::text);
  perform public.notify(b.buyer_user_id::text, 'buyer', 'payout.part_ready', jsonb_build_object('part', o.stage_name, 'days', v_days), null, 'part_ready:' || o.id::text, b.id::text, null);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.vendor_part_ready(uuid) from public, anon;
grant execute on function public.vendor_part_ready(uuid) to authenticated;

create function public.buyer_part_ok(p_payout_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.payouts; b public.bookings; v_user uuid;
begin
  select * into o from public.payouts where id = p_payout_id for update;
  select * into b from public.bookings where id = o.booking_id;
  if auth.uid() is null or b.id is null or b.buyer_user_id is distinct from auth.uid() then raise exception 'not_authorised' using errcode = '42501'; end if;
  -- A late answer, or a second press, changes nothing.
  if o.status <> 'pending' or (o.eligible_at is not null and o.eligible_at <= timezone('utc', now())) then return jsonb_build_object('ok', true, 'already', true); end if;
  if public.usage_setting('staged_buyer_release', 2) <> 2 or o.stage_trigger is distinct from 'buyer_ok' or o.stage_ready_at is null then raise exception 'part_not_open' using errcode = '22023'; end if;
  if o.frozen then raise exception 'payout_frozen' using errcode = '22023'; end if;
  update public.payouts set eligible_at = timezone('utc', now()) where id = o.id;
  perform public.booking_write_event(b.id, 'payout_part_agreed', 'buyer', null, jsonb_build_object('part', o.stage_name), 'part_ok:' || o.id::text);
  select vp.user_id into v_user from public.vendor_profiles vp where vp.id = o.vendor_profile_id;
  perform public.notify(v_user::text, 'vendor', 'payout.part_agreed', jsonb_build_object('part', o.stage_name), null, 'part_ok:' || o.id::text, b.id::text, null);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.buyer_part_ok(uuid) from public, anon;
grant execute on function public.buyer_part_ok(uuid) to authenticated;

create function public.payout_part_state(o public.payouts) returns text
language sql stable set search_path = public as $$
  select case when o.status in ('paid', 'cancelled', 'failed', 'processing') then o.status
              when o.frozen then 'paused'
              when o.eligible_at <= timezone('utc', now()) then 'due'
              when o.stage_ready_at is not null then 'waiting_answer'
              else 'waiting' end;
$$;
revoke all on function public.payout_part_state(public.payouts) from public, anon, authenticated;

-- The parts of one booking, for the two sides. The buyer never sees the vendor's amounts, because they would show the commission.
create function public.booking_payout_parts(p_booking_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare b public.bookings; v_role text;
begin
  select * into b from public.bookings where id = p_booking_id;
  v_role := case when auth.uid() is null or b.id is null then null when b.buyer_user_id = auth.uid() then 'buyer'
    when exists (select 1 from public.vendor_profiles vp where vp.id = b.vendor_profile_id and vp.user_id = auth.uid()) then 'vendor' end;
  if v_role is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  return jsonb_build_object('role', v_role, 'answer_days', public.usage_setting('staged_auto_release_days', 3), 'after_days', public.usage_setting('staged_after_done_days', 7),
    'parts', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'no', o.stage_no, 'of', o.stage_count, 'name', o.stage_name, 'pct', o.stage_pct, 'trigger', o.stage_trigger,
          'state', public.payout_part_state(o), 'due_at', o.eligible_at,
          'can_agree', v_role = 'buyer' and public.payout_part_state(o) = 'waiting_answer' and public.usage_setting('staged_buyer_release', 2) = 2,
          'can_mark_ready', v_role = 'vendor' and o.stage_trigger = 'buyer_ok' and public.payout_part_state(o) = 'waiting' and b.current_stage = 'service' and b.started_at is not null)
        || case when v_role = 'vendor' then public.payout_figures(o.id) else '{}'::jsonb end order by o.stage_no)
      from public.payouts o where o.booking_id = b.id and o.stage_count > 1), '[]'::jsonb));
end;
$$;
revoke all on function public.booking_payout_parts(uuid) from public, anon;
grant execute on function public.booking_payout_parts(uuid) to authenticated;

-- Before a vendor sends a price: what each part would be, less the payout fee, beside one payment at the end.
create function public.vendor_payout_plan_preview(p_category text, p_price_minor integer, p_booking_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare vp public.vendor_profiles; b public.bookings; v_cat text := p_category; v_price integer := p_price_minor; v_share integer; v_plan jsonb; v_fee jsonb := public.payout_fee_current_snapshot(); v_parts jsonb;
begin
  select * into vp from public.vendor_profiles where user_id = auth.uid() limit 1;
  if vp.id is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  if not public.feature_on('staged_payout') or coalesce(p_price_minor, 0) <= 0 then return jsonb_build_object('plan', null); end if;
  if p_booking_id is not null then
    select * into b from public.bookings where id = p_booking_id and vendor_profile_id = vp.id;
    if b.id is null then raise exception 'not_authorised' using errcode = '42501'; end if;
    v_cat := public.booking_category(b);
    v_price := greatest(p_price_minor - coalesce(b.credited_fee_minor, 0), 0);
  end if;
  if v_price = 0 then return jsonb_build_object('plan', null); end if;
  v_share := public.staged_vendor_share(v_price, case when v_price < p_price_minor then 'inspection_balance' else 'service_payment' end, b.id, case when v_price < p_price_minor then p_price_minor end, 0);
  v_plan := public.staged_plan_for(vp.id, v_cat, v_price, v_share);
  if v_plan is null then return jsonb_build_object('plan', null); end if;
  select jsonb_agg(jsonb_build_object('name', q.s->>'name', 'pct', (q.s->>'pct')::integer, 'trigger', q.s->>'trigger', 'gross_minor', q.amount, 'fee_minor', q.fee, 'net_minor', q.amount - q.fee) order by q.n)
    into v_parts from (
      select x.s, x.n, x.amount, (f->>'deducted_fee_minor')::integer + (f->>'deducted_stamp_minor')::integer as fee from (
        select s, n, case when n = jsonb_array_length(v_plan->'stages')
                          then v_share - (select coalesce(sum((v_share::bigint * (e.v->>'pct')::integer / 100)::integer), 0)::integer from jsonb_array_elements(v_plan->'stages') with ordinality e(v, m) where e.m < n)
                          else (v_share::bigint * (s->>'pct')::integer / 100)::integer end as amount
          from jsonb_array_elements(v_plan->'stages') with ordinality z(s, n)) x
      cross join lateral public.payout_fee_for(v_fee, x.amount::bigint) f) q;
  return jsonb_build_object('plan', jsonb_build_object('id', v_plan->'plan_id', 'name', v_plan->'name', 'parts', v_parts),
    'one_payment_fee_minor', (public.payout_fee_for(v_fee, v_share::bigint)->>'deducted_fee_minor')::integer + (public.payout_fee_for(v_fee, v_share::bigint)->>'deducted_stamp_minor')::integer,
    'choices', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.is_default desc, p.name) from public.staged_payout_plans p where p.active));
end;
$$;
revoke all on function public.vendor_payout_plan_preview(text, integer, uuid) from public, anon;
grant execute on function public.vendor_payout_plan_preview(text, integer, uuid) to authenticated;

create function public.vendor_choose_payout_plan(p_plan_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_vendor uuid;
begin
  select id into v_vendor from public.vendor_profiles where user_id = auth.uid() limit 1;
  if v_vendor is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  if not exists (select 1 from public.staged_payout_plans where id = p_plan_id and active) then raise exception 'plan_not_found' using errcode = '22023'; end if;
  insert into public.vendor_payout_plan_choice (vendor_profile_id, plan_id) values (v_vendor, p_plan_id)
    on conflict (vendor_profile_id) do update set plan_id = excluded.plan_id, chosen_at = now();
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.vendor_choose_payout_plan(uuid) from public, anon;
grant execute on function public.vendor_choose_payout_plan(uuid) to authenticated;

-- ---------------------------------------------------------------- refunds and disputes

-- The most a full refund returns by itself: the price of the parts not yet sent. Chosen to the kobo, so those parts end at zero.
create function public.staged_refund_cap(p_payment_id uuid) returns integer
language plpgsql stable security definer set search_path = public as $$
declare v_wait bigint; v_sent bigint; v_vendor bigint; v_vat bigint; v_comm bigint; v_base bigint; x bigint;
begin
  select coalesce(sum(amount_minor) filter (where status = 'pending'), 0), coalesce(sum(amount_minor) filter (where status in ('processing', 'paid')), 0)
    into v_wait, v_sent from public.payouts where payment_id = p_payment_id and stage_count > 1;
  if v_sent = 0 or public.usage_setting('staged_refund_sent_parts', 1) = 2 then return null; end if;
  if v_wait = 0 then return 0; end if;
  select coalesce(sum(credit_minor) filter (where account = 'vendor_payable'), 0), coalesce(sum(credit_minor) filter (where account = 'vat_payable'), 0),
         coalesce(sum(credit_minor) filter (where account = 'platform_commission'), 0)
    into v_vendor, v_vat, v_comm from public.ledger_entries where payment_id = p_payment_id and refund_id is null and entry_group_id is not null;
  v_base := v_vendor + v_vat + v_comm;
  x := v_base * v_wait / greatest(v_vendor, 1);
  -- The same rounding as the refund ledger; the answer is within a kobo or two.
  while x > 0 and x - floor(v_vat::numeric * x / v_base + 0.5) - floor(v_comm::numeric * x / v_base + 0.5) > v_wait loop x := x - 1; end loop;
  while x < v_base and x - floor(v_vat::numeric * x / v_base + 0.5) - floor(v_comm::numeric * x / v_base + 0.5) < v_wait loop x := x + 1; end loop;
  return x::integer;
end;
$$;
revoke all on function public.staged_refund_cap(uuid) from public, anon, authenticated;

select pg_temp.patch('public.booking_refund_amount(payments,text,integer)', array[
  $a$  v_amt := case p_reason_code$a$, $a$  -- Parts already sent to the vendor are not part of an automatic full refund. Staff can still choose an amount.
  if p_requested is null then
    v_left := least(v_left, coalesce(public.staged_refund_cap(p_pay.id), v_left));
    if v_left <= 0 then raise exception 'parts_already_paid' using errcode = '22023'; end if;
  end if;

  v_amt := case p_reason_code$a$]);
select pg_temp.patch('public.dispute_apply(uuid,text,integer,timestamptz,text,uuid)', array[
  $a$      continue when v_left <= 0;$a$, $a$      if p_outcome = 'refund_full' then v_left := least(v_left, coalesce(public.staged_refund_cap(p.id), v_left)); end if;
      continue when v_left <= 0;$a$]);
select pg_temp.patch('public.dispute_money(uuid)', array[
  $a$    'payout_waiting_minor',$a$, $a$    'full_refund_minor', (select coalesce(sum(least(pay.amount_minor - coalesce((select sum(r.amount_minor) from public.refunds r
        where r.payment_id = pay.id and r.covers = 'price' and r.status in ('pending', 'processing', 'succeeded')), 0), coalesce(public.staged_refund_cap(pay.id), pay.amount_minor))), 0)::integer from pay),
    'payout_waiting_minor',$a$]);
select pg_temp.patch('public.dispute_moved_minor(uuid,text,integer)', array[$a$(m->>'left_minor')::integer$a$, $a$(m->>'full_refund_minor')::integer$a$]);

-- A refund comes out of the parts that have not gone out, the last one first. Only what is left over has to be recovered.
select pg_temp.patch('public.service_complete_refund_pre272(uuid,text)', array[
  $a$  select * into v_payout from public.payouts where payment_id = v_pay.id limit 1 for update;
  if found and v_vendor_r > 0 then
    if v_payout.status = 'pending' then
      if v_payout.amount_minor - v_vendor_r <= 0 then
        update public.payouts set status = 'cancelled', release_note = 'refunded' where id = v_payout.id;
      else
        update public.payouts set amount_minor = amount_minor - v_vendor_r where id = v_payout.id;
      end if;
    elsif v_payout.status in ('processing', 'paid') then
      update public.refunds set vendor_recovery_minor = v_vendor_r where id = p_refund_id;$a$,
  $a$  if v_vendor_r > 0 then
    v_left := v_vendor_r;
    for v_payout in select * from public.payouts where payment_id = v_pay.id and status = 'pending' order by stage_no desc for update loop
      exit when v_left <= 0;
      if v_payout.amount_minor <= v_left then
        update public.payouts set status = 'cancelled', release_note = 'refunded' where id = v_payout.id;
        v_left := v_left - v_payout.amount_minor;
      else
        update public.payouts set amount_minor = amount_minor - v_left where id = v_payout.id;
        v_left := 0;
      end if;
    end loop;
    if v_left > 0 and exists (select 1 from public.payouts where payment_id = v_pay.id and status in ('processing', 'paid')) then
      update public.refunds set vendor_recovery_minor = v_left where id = p_refund_id;$a$,
  $a$  v_vendor_r integer;$a$, $a$  v_vendor_r integer;
  v_left     integer;$a$]);
select pg_temp.patch('public.service_confirm_payment_verified(uuid,text,text,text)', array[
  $a$where payment_id = p_payment_id limit 1)$a$, $a$where payment_id = p_payment_id order by stage_no limit 1)$a$,
  $a$where payment_id = p_payment_id limit 1;$a$, $a$where payment_id = p_payment_id order by stage_no limit 1;$a$]);
-- One line for each payment on the statement: paid only when every part is.
select pg_temp.patch('public.get_vendor_earnings_statement(uuid,timestamptz,timestamptz)', array[
  $a$      left join public.payouts po
        on po.payment_id = py.id and po.vendor_profile_id = p_vendor_profile_id$a$,
  $a$      left join lateral (select o.status, o.paid_at, o.reference from public.payouts o
                          where o.payment_id = py.id and o.vendor_profile_id = p_vendor_profile_id
                          order by (o.status in ('paid', 'cancelled')), o.stage_no desc limit 1) po on true$a$]);

-- ---------------------------------------------------------------- what the vendor and staff read

select pg_temp.patch('public.vendor_list_earnings()', array[
  $a$'fee_message', p.fee_vendor_message) end order by$a$, $a$'fee_message', p.fee_vendor_message) end
             || case when p.stage_count = 1 then '{}'::jsonb else jsonb_build_object('part_no', p.stage_no, 'part_count', p.stage_count, 'part_name', p.stage_name) end order by$a$]);
select pg_temp.patch('public.admin_list_release_queue(text)', array[
  $a$'transfer_unconfirmed', public.payout_transfer_maybe_sent(p))$a$, $a$'transfer_unconfirmed', public.payout_transfer_maybe_sent(p),
               'part_no', p.stage_no, 'part_count', p.stage_count, 'part_name', p.stage_name)$a$]);
select pg_temp.patch('public.payment_page_payouts(uuid)', array[
  $a$'paid_at', o.paid_at, 'released_at', o.released_at) order by o.created_at)$a$,
  $a$'paid_at', o.paid_at, 'released_at', o.released_at, 'part_no', o.stage_no, 'part_count', o.stage_count, 'part_name', o.stage_name, 'part_pct', o.stage_pct,
                  'part_trigger', o.stage_trigger, 'part_state', public.payout_part_state(o), 'due_at', o.eligible_at, 'figures', public.payout_figures(o.id),
                  'waiting_second_person', exists (select 1 from public.payout_approvals a where a.payout_id = o.id and a.status = 'waiting')) order by o.stage_no, o.created_at)$a$]);

create function public.admin_make_part_due(p_payout_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.payouts; v_reason text := btrim(coalesce(p_reason, ''));
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_finance']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'reason_required' using errcode = '22023'; end if;
  if public.usage_setting('staged_staff_release', 2) <> 2 then raise exception 'staff_release_off' using errcode = '22023'; end if;
  select * into o from public.payouts where id = p_payout_id for update;
  if o.id is null or o.stage_count = 1 or o.status <> 'pending' then raise exception 'part_not_open' using errcode = '22023'; end if;
  if o.frozen then raise exception 'payout_frozen' using errcode = '22023'; end if;
  if o.eligible_at is not null and o.eligible_at <= timezone('utc', now()) then return jsonb_build_object('ok', true, 'already', true); end if;
  update public.payouts set eligible_at = timezone('utc', now()) where id = o.id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'payout_part_made_due', 'payouts', o.id, jsonb_build_object('part', o.stage_no, 'of', o.stage_count, 'reason', v_reason));
  perform public.booking_write_event(o.booking_id, 'payout_part_due', 'admin', null, jsonb_build_object('part', o.stage_name), 'part_due:' || o.id::text);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_make_part_due(uuid, text) from public, anon;
grant execute on function public.admin_make_part_due(uuid, text) to authenticated;

create function public.admin_get_staged_payout() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance', 'admin_readonly']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  return jsonb_build_object('on', public.feature_on('staged_payout'), 'wording_on', coalesce(public.public_staged_wording_enabled(), false),
    'plans', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'stages', p.stages, 'active', p.active, 'is_default', p.is_default) order by p.is_default desc, p.name), '[]') from public.staged_payout_plans p),
    'categories', (select coalesce(jsonb_agg(c.category_slug order by c.category_slug), '[]') from public.staged_payout_categories c),
    'running', (select count(distinct o.payment_id) from public.payouts o where o.stage_count > 1 and o.status in ('pending', 'processing')),
    'history', (select coalesce(jsonb_agg(h.v order by h.at desc), '[]') from (select a.created_at as at, jsonb_build_object('at', a.created_at, 'action', a.action, 'by', public.admin_person_name(case when a.actor ~ '^[0-9a-f-]{36}$' then a.actor::uuid end), 'reason', a.payload->>'reason') as v
        from public.audit_log a where a.action in ('staged_plan_saved', 'staged_categories_saved') or (a.action = 'feature_switch_changed' and a.payload->>'key' = 'staged_payout') order by a.created_at desc limit 20) h));
end;
$$;
revoke all on function public.admin_get_staged_payout() from public, anon;
grant execute on function public.admin_get_staged_payout() to authenticated;

create function public.admin_save_staged_plan(p_id uuid, p_name text, p_stages jsonb, p_active boolean, p_default boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_id; v_reason text := btrim(coalesce(p_reason, '')); v_bad text; v_stages jsonb;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'reason_required' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 60 then raise exception 'plan_name' using errcode = '22023'; end if;
  v_bad := public.staged_plan_problem(p_stages);
  if v_bad is not null then raise exception '%', v_bad using errcode = '22023'; end if;
  if coalesce(p_default, false) and not coalesce(p_active, true) then raise exception 'default_must_be_active' using errcode = '22023'; end if;
  select jsonb_agg(jsonb_build_object('name', btrim(x.s->>'name'), 'pct', (x.s->>'pct')::integer, 'trigger', x.s->>'trigger') order by x.n) into v_stages from jsonb_array_elements(p_stages) with ordinality x(s, n);
  if coalesce(p_default, false) then update public.staged_payout_plans set is_default = false where is_default and id is distinct from p_id; end if;
  if p_id is null then
    insert into public.staged_payout_plans (name, stages, active, is_default, updated_by) values (btrim(p_name), v_stages, coalesce(p_active, true), coalesce(p_default, false), auth.uid()) returning id into v_id;
  else
    update public.staged_payout_plans set name = btrim(p_name), stages = v_stages, active = coalesce(p_active, true), is_default = coalesce(p_default, false), updated_by = auth.uid(), updated_at = now() where id = p_id;
    if not found then raise exception 'plan_not_found' using errcode = '22023'; end if;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'staged_plan_saved', 'staged_payout_plans', v_id, jsonb_build_object('stages', v_stages, 'active', p_active, 'default', p_default, 'reason', v_reason));
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;
revoke all on function public.admin_save_staged_plan(uuid, text, jsonb, boolean, boolean, text) from public, anon;
grant execute on function public.admin_save_staged_plan(uuid, text, jsonb, boolean, boolean, text) to authenticated;

create function public.admin_set_staged_categories(p_slugs text[], p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_reason text := btrim(coalesce(p_reason, '')); v_slugs text[] := coalesce(p_slugs, '{}');
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'reason_required' using errcode = '22023'; end if;
  if exists (select 1 from unnest(v_slugs) s where not exists (select 1 from public.categories c where c.slug = s)) then raise exception 'category_invalid' using errcode = '22023'; end if;
  delete from public.staged_payout_categories where category_slug <> all (v_slugs);
  insert into public.staged_payout_categories (category_slug, added_by) select distinct s, auth.uid() from unnest(v_slugs) s on conflict do nothing;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'staged_categories_saved', 'staged_payout_categories', null, jsonb_build_object('categories', to_jsonb(v_slugs), 'reason', v_reason));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_set_staged_categories(text[], text) from public, anon;
grant execute on function public.admin_set_staged_categories(text[], text) to authenticated;
