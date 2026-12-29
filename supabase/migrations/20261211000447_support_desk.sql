-- Support: a proper desk behind the Help pages.
--   * For the person: unread marks, "waiting for you", the payment it is about, reopening for a few days, and a rating at the end.
--   * For staff: who has it, private notes, ready replies, target times and escalation, joining two messages, links to disputes and payments.
--   * Finance reads money messages only and can leave a note. Read-only staff read and change nothing.
--   * Staff details live in their own tables: a person can read their own support_tickets row, so nothing private goes there.
-- Down: supabase/rollbacks/20261211000447_support_desk.down.sql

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

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  ('support_first_reply_hours', 8, 1, 336, 'support', 'hours', 'Hours for the first staff reply on a support message'),
  ('support_next_reply_hours', 24, 1, 336, 'support', 'hours', 'Hours for each staff reply after the first'),
  ('support_escalate_hours', 24, 1, 720, 'support', 'hours', 'Hours past the target before a super admin is told'),
  ('support_reopen_days', 7, 1, 90, 'support', 'days', 'Days a person can open a finished support message again')
on conflict (key) do nothing;

alter table public.support_tickets drop constraint support_tickets_category_check;
alter table public.support_tickets add constraint support_tickets_category_check
  check (category in ('general', 'request', 'payment', 'vendor', 'account', 'booking', 'other'));

-- Any staff role, read-only included, could change a ticket straight in the table. Staff change it through admin_set_ticket_status.
drop policy if exists support_tickets_admin_update on public.support_tickets;
revoke update, delete on public.support_tickets from authenticated;

create table public.support_desk (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid unique references public.support_tickets (id) on delete cascade,
  claim_id uuid unique references public.claims (id) on delete cascade,
  assignee uuid references public.profiles (id) on delete set null,
  waiting_since timestamptz,
  first_reply_at timestamptz,
  late_at timestamptz,
  escalated_at timestamptz,
  finished_at timestamptz,
  buyer_read_at timestamptz,
  vendor_read_at timestamptz,
  payment_id uuid references public.payments (id) on delete set null,
  payout_id uuid references public.payouts (id) on delete set null,
  linked_claim_id uuid references public.claims (id) on delete set null,
  merged_into uuid references public.support_tickets (id) on delete set null,
  rating integer check (rating between 1 and 5),
  rating_note text check (char_length(rating_note) <= 300),
  rated_at timestamptz,
  check (num_nonnulls(ticket_id, claim_id) = 1)
);
create index support_desk_waiting_idx on public.support_desk (waiting_since) where waiting_since is not null;
create table public.support_notes (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid references public.support_tickets (id) on delete cascade,
  claim_id uuid references public.claims (id) on delete cascade,
  author uuid references public.profiles (id) on delete set null,
  body text not null check (char_length(btrim(body)) between 2 and 2000),
  created_at timestamptz not null default now(),
  check (num_nonnulls(ticket_id, claim_id) = 1)
);
create index support_notes_ticket_idx on public.support_notes (ticket_id, created_at);
create index support_notes_claim_idx on public.support_notes (claim_id, created_at);
create table public.support_ready_replies (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 2 and 60),
  body text not null check (char_length(btrim(body)) between 2 and 1000),
  active boolean not null default true,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
-- Reached only through the functions below, so there is one policy: the server.
do $$
declare t text;
begin
  foreach t in array array['support_desk', 'support_notes', 'support_ready_replies'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('create policy %I on public.%I to service_role using (true) with check (true)', t || '_service', t);
  end loop;
end $$;
insert into public.support_ready_replies (title, body) values
  ('Looking into it', 'Thanks for reaching out. We are looking into this now.'),
  ('Send photos', 'Please add photos or screenshots of the problem.'),
  ('Spoke to both sides', 'We have spoken to both sides and will update you shortly.'),
  ('Fixed', 'This is now fixed. Reply here if anything is still wrong.');

-- ---------------------------------------------------------------- the desk keeps itself in step

create function public.support_desk_open() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'support_tickets' then
    insert into public.support_desk (ticket_id, waiting_since, buyer_read_at, vendor_read_at) values (new.id, now(), now(), now());
  else
    insert into public.support_desk (claim_id, waiting_since, buyer_read_at, vendor_read_at)
    values (new.id, now(), case when new.opened_by_role = 'buyer' then now() end, case when new.opened_by_role = 'vendor' then now() end);
  end if;
  return null;
end;
$$;
revoke all on function public.support_desk_open() from public, anon, authenticated;
create trigger support_desk_open after insert on public.support_tickets for each row execute function public.support_desk_open();
create trigger support_desk_open after insert on public.claims for each row execute function public.support_desk_open();

create function public.support_desk_message() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.author_role = 'admin' then
    -- The first person to answer has it, unless someone was already given it.
    update public.support_desk set waiting_since = null, late_at = null, escalated_at = null,
           first_reply_at = coalesce(first_reply_at, now()), assignee = coalesce(assignee, new.author_user_id)
     where ticket_id = new.ticket_id or claim_id = new.claim_id;
  else
    update public.support_desk set waiting_since = coalesce(waiting_since, now()),
           buyer_read_at = case when new.author_role = 'buyer' then now() else buyer_read_at end,
           vendor_read_at = case when new.author_role = 'vendor' then now() else vendor_read_at end
     where ticket_id = new.ticket_id or claim_id = new.claim_id;
  end if;
  return null;
end;
$$;
revoke all on function public.support_desk_message() from public, anon, authenticated;
create trigger support_desk_message after insert on public.case_messages for each row execute function public.support_desk_message();

create function public.support_desk_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('resolved', 'closed') then
    update public.support_desk set waiting_since = null, late_at = null, escalated_at = null,
           finished_at = case when old.status in ('resolved', 'closed') then coalesce(finished_at, now()) else now() end
     where case when tg_table_name = 'support_tickets' then ticket_id else claim_id end = new.id;
  elsif old.status in ('resolved', 'closed') then
    if tg_table_name = 'support_tickets' and exists (select 1 from public.support_desk where ticket_id = new.id and merged_into is not null) then
      raise exception 'joined' using errcode = '22023';
    end if;
    -- A new round: the old rating was about an answer that did not last.
    update public.support_desk set waiting_since = coalesce(waiting_since, now()), finished_at = null, rating = null, rating_note = null, rated_at = null
     where case when tg_table_name = 'support_tickets' then ticket_id else claim_id end = new.id;
  end if;
  return null;
end;
$$;
revoke all on function public.support_desk_status() from public, anon, authenticated;
create trigger support_desk_status after update of status on public.support_tickets
  for each row when (old.status is distinct from new.status) execute function public.support_desk_status();
create trigger support_desk_status after update of status on public.claims
  for each row when (old.status is distinct from new.status) execute function public.support_desk_status();

-- What is already there counts as read. An open one waits from the last thing the person wrote.
insert into public.support_desk (ticket_id, claim_id, waiting_since, first_reply_at, finished_at, buyer_read_at, vendor_read_at)
select x.ticket_id, x.claim_id,
       case when x.open and coalesce(l.author_role, '') <> 'admin' then coalesce(l.created_at, x.created_at) end,
       (select min(m.created_at) from public.case_messages m where m.author_role = 'admin' and (m.ticket_id = x.ticket_id or m.claim_id = x.claim_id)),
       case when not x.open then x.updated_at end, now(), now()
  from (select t.id as ticket_id, null::uuid as claim_id, t.status in ('open', 'in_progress') as open, t.created_at, t.updated_at from public.support_tickets t
        union all select null, c.id, c.status in ('open', 'under_review'), c.created_at, c.updated_at from public.claims c) x
  left join lateral (select m.author_role, m.created_at from public.case_messages m
                      where m.ticket_id = x.ticket_id or m.claim_id = x.claim_id order by m.created_at desc, m.id desc limit 1) l on true;

-- ---------------------------------------------------------------- who may look

/* Finance: only support messages about money. The other staff roles: everything. */
create function public.support_staff_sees(p_kind text, p_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly'])
    or (public.has_admin_role(array['admin_finance']) and p_kind = 'ticket' and exists (
      select 1 from public.support_tickets t left join public.support_desk d on d.ticket_id = t.id
       where t.id = p_id and (t.category = 'payment' or d.payment_id is not null or d.payout_id is not null)));
$$;
revoke all on function public.support_staff_sees(text, uuid) from public, anon, authenticated;
grant execute on function public.support_staff_sees(text, uuid) to service_role;

create function public.support_staff_check(p_kind text, p_id uuid, p_roles text[]) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_admin_role(p_roles) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  -- One this role may not see looks the same as one that is not there.
  if not public.support_staff_sees(p_kind, p_id) or not exists (select 1 from public.support_desk d where case p_kind when 'ticket' then d.ticket_id when 'claim' then d.claim_id end = p_id) then
    raise exception 'case_not_found' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.support_staff_check(text, uuid, text[]) from public, anon, authenticated;
grant execute on function public.support_staff_check(text, uuid, text[]) to service_role;

create function public.support_due_at(p_desk public.support_desk) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case
    when p_desk.waiting_since is null then null
    when p_desk.claim_id is not null and p_desk.first_reply_at is null then coalesce(
      (select c.first_reply_by from public.claims c where c.id = p_desk.claim_id),
      p_desk.waiting_since + make_interval(hours => public.usage_setting('dispute_first_reply_hours', 24)))
    else p_desk.waiting_since + make_interval(hours => case when p_desk.first_reply_at is null then public.usage_setting('support_first_reply_hours', 8)
                                                            else public.usage_setting('support_next_reply_hours', 24) end)
  end;
$$;
revoke all on function public.support_due_at(public.support_desk) from public, anon, authenticated;
grant execute on function public.support_due_at(public.support_desk) to service_role;

create function public.support_reopen_until(p_desk public.support_desk) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case when p_desk.ticket_id is not null and p_desk.merged_into is null
    then p_desk.finished_at + make_interval(days => public.usage_setting('support_reopen_days', 7)) end;
$$;
revoke all on function public.support_reopen_until(public.support_desk) from public, anon, authenticated;
grant execute on function public.support_reopen_until(public.support_desk) to service_role;

create function public.support_ref(p_kind text, p_id uuid) returns text
language sql immutable set search_path = public as $$
  select case when p_id is not null then case p_kind when 'claim' then 'DS-' else 'SP-' end || upper(left(replace(p_id::text, '-', ''), 6)) end;
$$;
revoke all on function public.support_ref(text, uuid) from public, anon, authenticated;
grant execute on function public.support_ref(text, uuid) to service_role;

/* What the page adds to a case. Staff details only when staff are looking. */
create function public.support_case_extra(p_kind text, p_id uuid, p_viewer text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
      'money', (select jsonb_build_object('kind', 'payment', 'id', p.id, 'purpose', p.purpose, 'status', p.status, 'at', coalesce(p.paid_at, p.created_at),
                         'amount_minor', (public.payment_paid_figures(p.id)->>'total_minor')::integer) from public.payments p where p.id = d.payment_id
                union all
                select jsonb_build_object('kind', 'payout', 'id', o.id, 'purpose', 'payout', 'status', o.status, 'at', coalesce(o.paid_at, o.created_at),
                         'amount_minor', o.amount_minor) from public.payouts o where o.id = d.payout_id limit 1),
      'joined_ref', public.support_ref('ticket', d.merged_into),
      'rating', d.rating)
    || case when p_viewer = 'admin' then jsonb_build_object(
      'booking_id', coalesce(c.booking_id, (select b.id from public.bookings b join public.missions m on m.id = b.mission_id
                      where m.request_id = t.request_id and t.user_id in (b.buyer_user_id, b.vendor_user_id) order by b.created_at desc limit 1)),
      'assignee', (select jsonb_build_object('id', p.id, 'name', coalesce(nullif(btrim(p.display_name), ''), 'Staff')) from public.profiles p where p.id = d.assignee),
      'waiting_since', d.waiting_since, 'due_at', public.support_due_at(d), 'late', coalesce(public.support_due_at(d) < now(), false),
      'escalated', coalesce(d.escalated_at, c.escalated_at) is not null, 'finished_at', d.finished_at, 'rating_note', d.rating_note,
      'linked', case when d.linked_claim_id is not null then jsonb_build_object('id', d.linked_claim_id, 'ref', public.support_ref('claim', d.linked_claim_id)) end,
      'linked_from', coalesce((select jsonb_agg(jsonb_build_object('id', o.ticket_id, 'ref', public.support_ref('ticket', o.ticket_id)))
                                 from public.support_desk o where o.linked_claim_id = d.claim_id), '[]'::jsonb),
      'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'at', n.created_at,
                           'by', coalesce(nullif(btrim(p.display_name), ''), 'Staff')) order by n.created_at, n.id)
                           from public.support_notes n left join public.profiles p on p.id = n.author
                          where n.ticket_id = d.ticket_id or n.claim_id = d.claim_id), '[]'::jsonb))
    else jsonb_build_object(
      'unread', exists (select 1 from public.case_messages m
                         where (m.ticket_id = d.ticket_id or m.claim_id = d.claim_id) and m.author_role is distinct from p_viewer
                           and m.created_at > coalesce(case p_viewer when 'vendor' then d.vendor_read_at else d.buyer_read_at end, '-infinity'))
                or coalesce(d.finished_at > coalesce(case p_viewer when 'vendor' then d.vendor_read_at else d.buyer_read_at end, '-infinity'), false),
      'reopen_until', case when t.status in ('resolved', 'closed') then public.support_reopen_until(d) end,
      -- A dispute has two sides and one desk row, so only its opener rates it.
      'can_rate', d.finished_at is not null and d.merged_into is null and (t.id is not null or c.opened_by_role = p_viewer)) end
    from public.support_desk d
    left join public.support_tickets t on t.id = d.ticket_id
    left join public.claims c on c.id = d.claim_id
   where case p_kind when 'ticket' then d.ticket_id else d.claim_id end = p_id;
$$;
revoke all on function public.support_case_extra(text, uuid, text) from public, anon, authenticated;
grant execute on function public.support_case_extra(text, uuid, text) to service_role;
select pg_temp.patch('public.case_json(text,uuid,text)', array[
  $a$select v || public.dispute_case_extra(p_kind, p_id, p_viewer)$a$,
  $a$select v || public.dispute_case_extra(p_kind, p_id, p_viewer) || coalesce(public.support_case_extra(p_kind, p_id, p_viewer), '{}'::jsonb)$a$]);

-- ---------------------------------------------------------------- the person

/* The payments and payouts a person can say their message is about. */
create function public.support_money_options(p_mode text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_mode is null or p_mode not in ('buyer', 'vendor') then raise exception 'invalid_mode' using errcode = '22023'; end if;
  return coalesce((select jsonb_agg(to_jsonb(q) order by q.at desc) from (
    select 'payment' as kind, p.id, p.purpose, p.status, (public.payment_paid_figures(p.id)->>'total_minor')::integer as amount_minor, coalesce(p.paid_at, p.created_at) as at
      from public.payments p where p.buyer_user_id = v_uid and p.status <> 'draft' and p.purpose <> 'fee_topup' and public.payment_side(p.id) = p_mode
    union all
    select 'payout', o.id, 'payout', o.status, o.amount_minor, coalesce(o.paid_at, o.created_at)
      from public.payouts o join public.vendor_profiles vp on vp.id = o.vendor_profile_id where p_mode = 'vendor' and vp.user_id = v_uid
    order by 6 desc limit 50) q), '[]'::jsonb);
end;
$$;
revoke all on function public.support_money_options(text) from public, anon;
grant execute on function public.support_money_options(text) to authenticated;

select pg_temp.patch('public.submit_support_case(text,text,uuid,text,text,text)', array[
  $a$'vendor', 'account') then$a$, $a$'vendor', 'account', 'booking', 'other') then$a$]);

create function public.submit_support_ticket(p_mode text, p_category text, p_request_id uuid, p_money_kind text, p_money_id uuid, p_subject text, p_message text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if p_money_id is not null and not exists (
    select 1 from jsonb_array_elements(public.support_money_options(p_mode)) o where o->>'id' = p_money_id::text and o->>'kind' = p_money_kind) then
    raise exception 'payment_not_yours' using errcode = '42501';
  end if;
  v := public.submit_support_case(p_mode, 'support', p_request_id, p_category, p_subject, p_message);
  update public.support_desk set payment_id = case when p_money_kind = 'payment' then p_money_id end, payout_id = case when p_money_kind = 'payout' then p_money_id end
   where ticket_id = (v->>'id')::uuid;
  return v;
end;
$$;
revoke all on function public.submit_support_ticket(text, text, uuid, text, uuid, text, text) from public, anon;
grant execute on function public.submit_support_ticket(text, text, uuid, text, uuid, text, text) to authenticated;

create function public.support_case_read(p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_side text := public.case_party(p_kind, p_id);
begin
  if v_side is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  update public.support_desk set buyer_read_at = case when v_side = 'buyer' then now() else buyer_read_at end,
         vendor_read_at = case when v_side = 'vendor' then now() else vendor_read_at end
   where case p_kind when 'ticket' then ticket_id else claim_id end = p_id;
end;
$$;
revoke all on function public.support_case_read(text, uuid) from public, anon;
grant execute on function public.support_case_read(text, uuid) to authenticated;

create function public.support_reopen(p_ticket_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_until timestamptz;
begin
  if public.case_party('ticket', p_ticket_id) is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  perform 1 from public.support_tickets where id = p_ticket_id for update;
  if exists (select 1 from public.support_tickets where id = p_ticket_id and status in ('open', 'in_progress')) then return; end if;
  select public.support_reopen_until(d) into v_until from public.support_desk d where d.ticket_id = p_ticket_id;
  if v_until is null or v_until <= now() then raise exception 'reopen_ended' using errcode = '22023'; end if;
  update public.support_tickets set status = 'open' where id = p_ticket_id;
  perform public.case_notify_staff(p_ticket_id, 'A support message was opened again', 'reopened:' || p_ticket_id::text || ':' || extract(epoch from now())::bigint);
end;
$$;
revoke all on function public.support_reopen(uuid) from public, anon;
grant execute on function public.support_reopen(uuid) to authenticated;

-- A reply on an answered message opens it again, for the same number of days and no longer.
select pg_temp.patch('public.support_case_reply(text,uuid,text)', array[
  $a$    if not v_admin and t.status = 'closed' then
      raise exception 'case_closed' using errcode = '22023';
    end if;$a$,
  $a$    if not v_admin and t.status = 'closed' then
      raise exception 'case_closed' using errcode = '22023';
    end if;
    if not v_admin and t.status = 'resolved' and exists (select 1 from public.support_desk d where d.ticket_id = t.id and public.support_reopen_until(d) <= now()) then
      raise exception 'reopen_ended' using errcode = '22023';
    end if;$a$]);

create function public.support_rate(p_kind text, p_id uuid, p_score integer, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_side text := public.case_party(p_kind, p_id); v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_side is null then raise exception 'not_authorised' using errcode = '42501'; end if;
  if p_score is null or p_score not between 1 and 5 then raise exception 'score_range' using errcode = '22023'; end if;
  if char_length(v_note) > 300 then raise exception 'note_length' using errcode = '22023'; end if;
  update public.support_desk set rating = p_score, rating_note = v_note, rated_at = now()
   where case p_kind when 'ticket' then ticket_id else claim_id end = p_id
     and (public.support_case_extra(p_kind, p_id, v_side)->>'can_rate')::boolean;
  if not found then raise exception 'not_finished' using errcode = '22023'; end if;
end;
$$;
revoke all on function public.support_rate(text, uuid, integer, text) from public, anon;
grant execute on function public.support_rate(text, uuid, integer, text) to authenticated;

-- ---------------------------------------------------------------- staff

create function public.support_audit(p_action text, p_kind text, p_id uuid, p_payload jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, p_action, case p_kind when 'claim' then 'claims' else 'support_tickets' end, p_id, p_payload);
$$;
revoke all on function public.support_audit(text, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.support_audit(text, text, uuid, jsonb) to service_role;

/* The queue: the longest waiting first. The search words come in the request body, never in an address, and are not stored. */
create function public.admin_support_queue(p_status text default 'open', p_kind text default null, p_category text default null,
  p_assignee text default null, p_side text default null, p_older_hours integer default null, p_search text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_q text := lower(btrim(coalesce(p_search, '')));
  v_out jsonb;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly', 'admin_finance']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if char_length(v_q) > 100 then raise exception 'search_length' using errcode = '22023'; end if;
  with every as (
    select 'ticket'::text as kind, t.id, t.category, t.mode as side, t.status in ('open', 'in_progress') as open, t.created_at, t.updated_at,
           d.waiting_since, d.assignee, public.support_due_at(d) as due, d.escalated_at, t.subject, t.message, r.request_ref
      from public.support_tickets t join public.support_desk d on d.ticket_id = t.id left join public.requests r on r.id = t.request_id
     where public.support_staff_sees('ticket', t.id)
    union all
    select 'claim', c.id, 'dispute', coalesce(c.opened_by_role, 'buyer'), c.status in ('open', 'under_review'), c.created_at, c.updated_at,
           d.waiting_since, d.assignee, public.support_due_at(d), c.escalated_at, c.subject, c.summary, r.request_ref
      from public.claims c join public.support_desk d on d.claim_id = c.id left join public.requests r on r.id = c.request_id
     where public.support_staff_sees('claim', c.id)
  ), shown as (
    select e.* from every e
     where case coalesce(p_status, 'open') when 'waiting' then e.open and e.waiting_since is not null when 'open' then e.open when 'done' then not e.open else true end
       and (p_kind is null or e.kind = p_kind) and (p_category is null or e.category = p_category) and (p_side is null or e.side = p_side)
       and (p_assignee is null or (p_assignee = 'none' and e.assignee is null) or (p_assignee = 'me' and e.assignee = auth.uid()) or e.assignee::text = p_assignee)
       and (p_older_hours is null or e.created_at <= now() - make_interval(hours => p_older_hours))
       and (v_q = '' or position(v_q in lower(concat_ws(' ', e.subject, e.message, e.request_ref, public.support_ref(e.kind, e.id)))) > 0
            or exists (select 1 from public.case_messages m where (m.ticket_id = e.id or m.claim_id = e.id) and position(v_q in lower(m.body)) > 0))
     order by e.open desc, e.waiting_since is null, e.due nulls last, e.updated_at desc limit 100
  )
  select jsonb_build_object(
    'cases', coalesce((select jsonb_agg(public.case_json(s.kind, s.id, 'admin') order by s.open desc, s.waiting_since is null, s.due nulls last, s.updated_at desc) from shown s), '[]'::jsonb),
    'counts', (select jsonb_build_object('waiting', count(*) filter (where open and waiting_since is not null), 'late', count(*) filter (where open and due < now()),
        'escalated', count(*) filter (where open and escalated_at is not null), 'mine', count(*) filter (where open and assignee = auth.uid()),
        'unassigned', count(*) filter (where open and assignee is null), 'open_tickets', count(*) filter (where open and kind = 'ticket'),
        'open_disputes', count(*) filter (where open and kind = 'claim')) from every),
    'rating', (select jsonb_build_object('count', count(*), 'average', round(avg(d.rating), 1)) from public.support_desk d
                where d.rated_at > now() - interval '30 days' and public.support_staff_sees(case when d.ticket_id is null then 'claim' else 'ticket' end, coalesce(d.ticket_id, d.claim_id))),
    'staff', coalesce((select jsonb_agg(distinct jsonb_build_object('id', p.id, 'name', coalesce(nullif(btrim(p.display_name), ''), 'Staff')))
                         from public.user_roles ur join public.profiles p on p.id = ur.user_id
                        where ur.status = 'active' and ur.role in ('admin_super', 'admin_operations', 'admin_support')), '[]'::jsonb),
    'replies', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'body', x.body) order by x.title) from public.support_ready_replies x where x.active), '[]'::jsonb))
    into v_out;
  perform public.staff_read_record('support_cases', null);
  return v_out;
end;
$$;
revoke all on function public.admin_support_queue(text, text, text, text, text, integer, text) from public, anon;
grant execute on function public.admin_support_queue(text, text, text, text, text, integer, text) to authenticated;

create function public.admin_support_assign(p_kind text, p_id uuid, p_assignee uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_old uuid;
begin
  perform public.support_staff_check(p_kind, p_id, array['admin_super', 'admin_operations', 'admin_support']);
  if p_assignee is not null and not exists (select 1 from public.user_roles ur
       where ur.user_id = p_assignee and ur.status = 'active' and ur.role in ('admin_super', 'admin_operations', 'admin_support')) then
    raise exception 'assignee_role' using errcode = '22023';
  end if;
  select d.assignee into v_old from public.support_desk d where case p_kind when 'ticket' then d.ticket_id else d.claim_id end = p_id for update;
  if v_old is not distinct from p_assignee then return; end if;
  update public.support_desk set assignee = p_assignee where case p_kind when 'ticket' then ticket_id else claim_id end = p_id;
  perform public.support_audit('support_assigned', p_kind, p_id, jsonb_build_object('from', v_old, 'to', p_assignee));
  if p_assignee is not null and p_assignee <> auth.uid() then
    begin
      perform public.notify_admins('assigned_to_you', 'A case was given to you', 'Open Dispute/Support to read it.', 'claim', p_id::text,
        '/admin/disputes/?case=' || p_id::text, 'case_assigned:' || p_id::text || ':' || p_assignee::text || ':' || extract(epoch from now())::bigint, 'admin', 'info', null, p_assignee);
    exception when others then perform public.ops_alert('admin_support_assign', sqlstate);
    end;
  end if;
end;
$$;
revoke all on function public.admin_support_assign(text, uuid, uuid) from public, anon;
grant execute on function public.admin_support_assign(text, uuid, uuid) to authenticated;

create function public.admin_support_note(p_kind text, p_id uuid, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.support_staff_check(p_kind, p_id, array['admin_super', 'admin_operations', 'admin_support', 'admin_finance']);
  if char_length(btrim(coalesce(p_body, ''))) not between 2 and 2000 then raise exception 'message_length' using errcode = '22023'; end if;
  insert into public.support_notes (ticket_id, claim_id, author, body)
  values (case when p_kind = 'ticket' then p_id end, case when p_kind = 'claim' then p_id end, auth.uid(), btrim(p_body)) returning id into v_id;
  -- The words stay out of the audit list.
  perform public.support_audit('support_note_added', p_kind, p_id, jsonb_build_object('note_id', v_id));
end;
$$;
revoke all on function public.admin_support_note(text, uuid, text) from public, anon;
grant execute on function public.admin_support_note(text, uuid, text) to authenticated;

create function public.admin_save_ready_reply(p_id uuid, p_title text, p_body text, p_active boolean default true) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 2 and 60 or char_length(btrim(coalesce(p_body, ''))) not between 2 and 1000 then
    raise exception 'message_length' using errcode = '22023';
  end if;
  if p_title || ' ' || p_body ~* '\m(escrow|paystack|safekeeping|held|on hold|protected funds|release funds|staged payouts?|in stages)\M' then
    raise exception 'wording_not_allowed' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.support_ready_replies (title, body, active, updated_by) values (btrim(p_title), btrim(p_body), coalesce(p_active, true), auth.uid()) returning id into v_id;
  else
    update public.support_ready_replies set title = btrim(p_title), body = btrim(p_body), active = coalesce(p_active, true), updated_by = auth.uid(), updated_at = now()
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'support_ready_reply_saved', 'support_ready_replies', v_id, jsonb_build_object('active', coalesce(p_active, true)));
  return v_id;
end;
$$;
revoke all on function public.admin_save_ready_reply(uuid, text, text, boolean) from public, anon;
grant execute on function public.admin_save_ready_reply(uuid, text, text, boolean) to authenticated;

/* The same person's other open messages, disputes and payments: what this message can be joined or linked to. */
create function public.admin_support_related(p_ticket_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t public.support_tickets; v_vendor uuid[];
begin
  perform public.support_staff_check('ticket', p_ticket_id, array['admin_super', 'admin_operations', 'admin_support']);
  select * into t from public.support_tickets where id = p_ticket_id;
  select array_agg(vp.id) into v_vendor from public.vendor_profiles vp where vp.user_id = t.user_id;
  return jsonb_build_object(
    'tickets', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'ref', public.support_ref('ticket', o.id), 'subject', o.subject) order by o.created_at desc)
        from public.support_tickets o where o.user_id = t.user_id and o.mode = t.mode and o.id <> t.id and o.status in ('open', 'in_progress')), '[]'::jsonb),
    'claims', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'ref', public.support_ref('claim', c.id), 'subject', coalesce(c.subject, 'Dispute')) order by c.created_at desc)
        from public.claims c where case when t.mode = 'buyer' then c.buyer_user_id = t.user_id and (c.booking_id is not null or c.opened_by_role is distinct from 'vendor')
                                        else c.vendor_profile_id = any (v_vendor) and (c.booking_id is not null or c.opened_by_role = 'vendor') end), '[]'::jsonb),
    'money', coalesce((select jsonb_agg(to_jsonb(q) order by q.at desc) from (
        select 'payment' as kind, p.id, p.purpose, p.status, (public.payment_paid_figures(p.id)->>'total_minor')::integer as amount_minor, coalesce(p.paid_at, p.created_at) as at
          from public.payments p where p.buyer_user_id = t.user_id and p.status <> 'draft' and p.purpose <> 'fee_topup' and public.payment_side(p.id) = t.mode
        union all
        select 'payout', o.id, 'payout', o.status, o.amount_minor, coalesce(o.paid_at, o.created_at) from public.payouts o where t.mode = 'vendor' and o.vendor_profile_id = any (v_vendor)
        order by 6 desc limit 50) q), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_support_related(uuid) from public, anon;
grant execute on function public.admin_support_related(uuid) to authenticated;

/* Links a message to the same person's dispute, payment or payout. A null id takes the link off. */
create function public.admin_support_link(p_ticket_id uuid, p_kind text, p_id uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  perform public.support_staff_check('ticket', p_ticket_id, array['admin_super', 'admin_operations', 'admin_support']);
  if p_kind is null or p_kind not in ('claim', 'payment', 'payout') then raise exception 'invalid_kind' using errcode = '22023'; end if;
  v := public.admin_support_related(p_ticket_id);
  if p_id is not null and not exists (select 1 from jsonb_array_elements(case when p_kind = 'claim' then v->'claims' else v->'money' end) o
       where o->>'id' = p_id::text and (p_kind = 'claim' or o->>'kind' = p_kind)) then
    raise exception 'not_same_person' using errcode = '22023';
  end if;
  update public.support_desk set
         linked_claim_id = case when p_kind = 'claim' then p_id else linked_claim_id end,
         payment_id = case p_kind when 'payment' then p_id when 'payout' then null else payment_id end,
         payout_id = case p_kind when 'payout' then p_id when 'payment' then null else payout_id end
   where ticket_id = p_ticket_id;
  perform public.support_audit('support_linked', 'ticket', p_ticket_id, jsonb_build_object('kind', p_kind, 'to', p_id));
end;
$$;
revoke all on function public.admin_support_link(uuid, text, uuid) from public, anon;
grant execute on function public.admin_support_link(uuid, text, uuid) to authenticated;

/* Joins one message into another from the same person. Its words, replies, photos and notes move over in their real order. */
create function public.admin_support_join(p_ticket_id uuid, p_into uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t public.support_tickets; o public.support_tickets;
begin
  perform public.support_staff_check('ticket', p_ticket_id, array['admin_super', 'admin_operations', 'admin_support']);
  perform 1 from public.support_tickets where id in (p_ticket_id, p_into) order by id for update;
  select * into t from public.support_tickets where id = p_ticket_id;
  select * into o from public.support_tickets where id = p_into;
  if o.id is null or o.id = t.id or o.user_id <> t.user_id or o.mode <> t.mode then raise exception 'not_same_person' using errcode = '22023'; end if;
  if o.status not in ('open', 'in_progress') or exists (select 1 from public.support_desk where ticket_id = t.id and merged_into is not null) then
    raise exception 'case_closed' using errcode = '22023';
  end if;
  insert into public.case_messages (ticket_id, author_user_id, author_role, body, created_at)
  values (o.id, t.user_id, t.mode, left(t.subject || E'\n' || t.message, 2000), t.created_at);
  update public.case_messages set ticket_id = o.id where ticket_id = t.id;
  update public.case_attachments set ticket_id = o.id where ticket_id = t.id;
  update public.support_notes set ticket_id = o.id where ticket_id = t.id;
  update public.support_desk d set payment_id = case when num_nonnulls(d.payment_id, d.payout_id) = 0 then s.payment_id else d.payment_id end,
         payout_id = case when num_nonnulls(d.payment_id, d.payout_id) = 0 then s.payout_id else d.payout_id end,
         linked_claim_id = coalesce(d.linked_claim_id, s.linked_claim_id),
         waiting_since = least(d.waiting_since, s.waiting_since), late_at = null
    from public.support_desk s where d.ticket_id = o.id and s.ticket_id = t.id;
  update public.support_tickets set status = 'closed' where id = t.id;
  update public.support_desk set merged_into = o.id, waiting_since = null, buyer_read_at = now(), vendor_read_at = now() where ticket_id = t.id;
  perform public.support_audit('support_joined', 'ticket', t.id, jsonb_build_object('into', o.id));
end;
$$;
revoke all on function public.admin_support_join(uuid, uuid) from public, anon;
grant execute on function public.admin_support_join(uuid, uuid) to authenticated;

/* Late and escalated support messages. A dispute has its own clocks (dispute_run_timers). */
create function public.support_run_timers(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare r record; v_n integer := 0; v_key text;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'permission_denied' using errcode = '42501'; end if;
  for r in
    select d.id, d.ticket_id, d.assignee, d.waiting_since, d.late_at,
           public.support_due_at(d) + make_interval(hours => public.usage_setting('support_escalate_hours', 24)) <= p_now as escalate
      from public.support_desk d
     where d.ticket_id is not null and d.waiting_since is not null and d.escalated_at is null and public.support_due_at(d) <= p_now
     order by d.waiting_since limit 200 for update of d skip locked
  loop
    v_key := r.ticket_id::text || ':' || extract(epoch from r.waiting_since)::bigint;
    if r.late_at is null then
      v_n := v_n + 1;
      update public.support_desk set late_at = p_now where id = r.id;
      begin
        perform public.notify_admins('sla_breach', 'A support message is past its reply time', 'Open Dispute/Support to answer it.', 'claim', r.ticket_id::text,
          '/admin/disputes/?case=' || r.ticket_id::text, 'support_late:' || v_key, case when r.assignee is null then 'role' else 'admin' end, 'warn',
          case when r.assignee is null then 'admin_support' end, r.assignee);
      exception when others then perform public.ops_alert('support_run_timers', sqlstate);
      end;
    end if;
    if r.escalate then
      v_n := v_n + 1;
      update public.support_desk set escalated_at = p_now where id = r.id;
      begin
        perform public.notify_admins('sla_breach', 'A support message has waited too long', 'Nobody has answered it. Please step in.', 'claim', r.ticket_id::text,
          '/admin/disputes/?case=' || r.ticket_id::text, 'support_escalated:' || v_key, 'role', 'critical', 'admin_super');
      exception when others then perform public.ops_alert('support_run_timers', sqlstate);
      end;
    end if;
  end loop;
  return v_n;
end;
$$;
revoke all on function public.support_run_timers(timestamptz) from public, anon, authenticated;
grant execute on function public.support_run_timers(timestamptz) to service_role;
select pg_temp.patch('public.process_booking_timers()', array[
  $a$  perform public.dispute_run_timers();$a$, $a$  perform public.dispute_run_timers();
  perform public.support_run_timers();$a$]);

-- A vendor's phone was never told about a support reply; a buyer's was.
insert into public.push_event_allowlist (event_type, mode, key, throttle_minutes) values ('support_case_reply', 'vendor', 'vendor_support_reply', 5);
