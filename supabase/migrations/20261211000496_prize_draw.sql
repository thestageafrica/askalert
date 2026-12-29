-- Prize Draw, part 4: the draw, the winner, giving the prize, and what everyone can check afterwards. Off.
-- Down: supabase/rollbacks/20261211000496_prize_draw.down.sql

alter table public.prize_winners add column mailed_at timestamptz, add column mail_tries integer not null default 0;

-- Where to send the prize. Asked only after a win, encrypted, and removed 30 days after the prize was given or lost.
create table public.prize_winner_details (
  winner_id  uuid primary key references public.prize_winners (id) on delete cascade,
  sealed     bytea not null,
  created_at timestamptz not null default timezone('utc', now())
);
-- Each step of giving the prize. For cash this is the record of the one payment, which is made by hand and never touches a wallet.
create table public.prize_fulfilments (
  id           bigint generated always as identity primary key,
  winner_id    uuid not null references public.prize_winners (id),
  step         text not null check (step in ('READY', 'OUT_FOR_DELIVERY', 'READY_FOR_PICKUP', 'HANDED_OVER', 'PAID', 'VOUCHER_SENT')),
  amount_minor bigint check (amount_minor > 0),
  payment_ref  text check (char_length(payment_ref) between 4 and 100),
  tax_note     text check (char_length(tax_note) <= 500),
  recorded_by  uuid not null,
  created_at   timestamptz not null default timezone('utc', now()),
  check ((step = 'PAID') = (amount_minor is not null and payment_ref is not null))
);
create unique index prize_fulfilments_paid_once on public.prize_fulfilments (winner_id) where step = 'PAID';
alter table public.prize_winner_details enable row level security;
alter table public.prize_fulfilments enable row level security;
revoke all on public.prize_winner_details, public.prize_fulfilments from public, anon, authenticated, service_role;
create policy prize_winner_details_nobody on public.prize_winner_details for all using (false);
create policy prize_fulfilments_service on public.prize_fulfilments for select to service_role using (true);
grant select on public.prize_fulfilments to service_role;

create function public.prize_mode(c public.prize_campaigns)
returns text language sql immutable set search_path = public as $$ select case c.eligible_mode when 'vendor' then 'vendor' else 'buyer' end; $$;

-- SHA-256 of the seed, the entries hash and the public number, written one after the other in small letters, read as one large number, then the remainder after dividing by the number of tickets.
create function public.prize_index(p_seed text, p_entries_hash text, p_value text, p_count integer)
returns integer language plpgsql immutable set search_path = public as $$
declare v_bytes bytea := decode(public.prize_sha(p_seed || p_entries_hash || coalesce(p_value, '')), 'hex'); v_rest bigint := 0;
begin
  for i in 0..31 loop v_rest := (v_rest * 256 + get_byte(v_bytes, i)) % p_count; end loop;
  return v_rest;
end;
$$;

-- The next person in line: from the drawn ticket onwards, round to the start, passing over anyone who was already a winner here.
create function public.prize_winner_add(p_campaign uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare c public.prize_campaigns; d public.prize_draws; v_tickets integer[] := public.prize_tickets(p_campaign); v_user uuid; v_ticket integer; v_id uuid; v_now timestamptz := timezone('utc', now()); v_days integer := public.usage_setting('prize_claim_days', 7);
begin
  select * into c from public.prize_campaigns where id = p_campaign;
  select * into d from public.prize_draws where campaign_id = p_campaign;
  for i in 0..cardinality(v_tickets) - 1 loop
    v_ticket := v_tickets[(d.winning_index + i) % cardinality(v_tickets) + 1];
    select user_id into v_user from public.prize_entries where campaign_id = p_campaign and ticket_number = v_ticket;
    exit when not exists (select 1 from public.prize_winners where campaign_id = p_campaign and user_id = v_user);
    v_user := null;
  end loop;
  if v_user is null then
    perform public.ops_alert('prize_draw', 'nobody_left');
    return null;
  end if;
  insert into public.prize_winners (campaign_id, user_id, ticket_number, place, claim_by)
  select p_campaign, v_user, v_ticket, count(*) + 1, v_now + make_interval(days => v_days) from public.prize_winners where campaign_id = p_campaign returning id into v_id;
  perform public.prize_audit('prize_winner_named', p_campaign, jsonb_build_object('winner_id', v_id, 'ticket', v_ticket));
  perform public.plug_tell(v_user, public.prize_mode(c), 'Your ticket was drawn', 'Ticket ' || v_ticket || ' was drawn for "' || c.title || '". Confirm in the app by ' || to_char((v_now + make_interval(days => v_days)) at time zone 'Africa/Lagos', 'FMDD Mon YYYY')
    || '. After that it goes to the next ticket.', 'prize_winner:' || v_id::text);
  return v_id;
end;
$$;

create function public.prize_finish(p_draw uuid, p_value text)
returns void language plpgsql security definer set search_path = public as $$
declare d public.prize_draws; c public.prize_campaigns; v_seed text; v_tickets integer[]; v_index integer; v_now timestamptz := timezone('utc', now());
begin
  select * into d from public.prize_draws where id = p_draw for update;
  if d.id is null or d.status <> 'APPROVED' then raise exception 'already_drawn' using errcode = '22023'; end if;
  select * into c from public.prize_campaigns where id = d.campaign_id for update;
  if c.status <> 'CLOSED' then raise exception 'prize_locked' using errcode = '22023'; end if;
  select seed into v_seed from public.prize_seeds where campaign_id = c.id;
  v_tickets := public.prize_tickets(c.id);
  if public.prize_sha(v_seed) is distinct from c.seed_commitment or public.prize_sha(array_to_string(v_tickets, ',')) is distinct from c.entries_hash then
    raise exception 'prize_mismatch' using errcode = '22023';
  end if;
  if cardinality(v_tickets) > 0 then v_index := public.prize_index(v_seed, c.entries_hash, p_value, cardinality(v_tickets)); end if;
  update public.prize_draws set status = case when v_index is null then 'NO_ENTRIES' else 'DRAWN' end, run_at = v_now, entries_count = cardinality(v_tickets), entries_hash = c.entries_hash, seed_revealed = v_seed,
    drand_round = c.drand_round, drand_value = p_value, winning_index = v_index, winning_ticket = v_tickets[v_index + 1] where id = d.id;
  update public.prize_campaigns set status = 'DRAWN', updated_at = v_now where id = c.id;
  perform public.prize_audit('prize_drawn', c.id, jsonb_build_object('entries_count', cardinality(v_tickets), 'winning_ticket', v_tickets[v_index + 1], 'reduced', p_value is null and v_index is not null));
  if v_index is not null then perform public.prize_winner_add(c.id); end if;
end;
$$;

-- Two super admins: one asks, another says yes. Neither can see or choose anything that changes the result.
create function public.admin_prize_ask_draw(p_campaign uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  perform 1 from public.prize_campaigns where id = p_campaign and status = 'CLOSED' for update;
  if not found then raise exception 'prize_locked' using errcode = '22023'; end if;
  insert into public.prize_draws (campaign_id, run_by) values (p_campaign, auth.uid()) on conflict (campaign_id) do nothing returning id into v_id;
  if v_id is null then raise exception 'already_asked' using errcode = '22023'; end if;
  perform public.prize_audit('prize_draw_asked', p_campaign, jsonb_build_object('draw_id', v_id));
end;
$$;
create function public.admin_prize_confirm_draw(p_campaign uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d public.prize_draws;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  select * into d from public.prize_draws where campaign_id = p_campaign for update;
  if d.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if d.status <> 'ASKED' then raise exception 'already_drawn' using errcode = '22023'; end if;
  if d.run_by = auth.uid() then raise exception 'second_admin_required' using errcode = '42501'; end if;
  update public.prize_draws set status = 'APPROVED', second_approver = auth.uid(), approved_at = timezone('utc', now()) where id = d.id;
  perform public.prize_audit('prize_draw_approved', p_campaign, jsonb_build_object('draw_id', d.id, 'asked_by', d.run_by));
  if (select entries_count from public.prize_campaigns where id = p_campaign) = 0 then perform public.prize_finish(d.id, null); end if;
end;
$$;
-- When the public number cannot be had after an hour of tries. Written down, and shown to everyone as reduced.
create function public.admin_prize_draw_without(p_campaign uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare d public.prize_draws; v_reason text;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  v_reason := public.prize_reason(p_reason);
  select * into d from public.prize_draws where campaign_id = p_campaign for update;
  if d.id is null or d.status <> 'APPROVED' then raise exception 'already_drawn' using errcode = '22023'; end if;
  if d.tries < 3 or d.approved_at > timezone('utc', now()) - interval '1 hour' then raise exception 'too_early' using errcode = '22023'; end if;
  update public.prize_draws set reduced_by = auth.uid(), reduced_reason = v_reason where id = d.id;
  perform public.prize_audit('prize_draw_reduced', p_campaign, jsonb_build_object('draw_id', d.id, 'tries', d.tries, 'reason', v_reason));
  perform public.prize_finish(d.id, null);
end;
$$;

-- For the server job: draws whose public number is out by now, and winners to email.
create function public.service_prize_work()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.plug_service_only();
  if not public.feature_on('prize_draw_enabled') then return jsonb_build_object('draws', '[]'::jsonb, 'mails', '[]'::jsonb); end if;
  return jsonb_build_object(
    'draws', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'round', c.drand_round)) from public.prize_draws d join public.prize_campaigns c on c.id = d.campaign_id
      where d.status = 'APPROVED' and public.prize_round_at(timezone('utc', now()) - interval '10 seconds') > c.drand_round), '[]'::jsonb),
    -- A vendor's notice is emailed by the vendor mail queue already.
    'mails', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'email', u.email)) from public.prize_winners w join public.prize_campaigns c on c.id = w.campaign_id join auth.users u on u.id = w.user_id
      where w.status = 'NOTIFIED' and w.mailed_at is null and w.mail_tries < 5 and public.prize_mode(c) = 'buyer' and u.email is not null), '[]'::jsonb));
end;
$$;
create function public.service_prize_draw(p_draw uuid, p_round bigint, p_value text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.plug_service_only();
  if p_value is null or p_value !~ '^[0-9a-f]{64}$' or p_round is distinct from (select c.drand_round from public.prize_draws d join public.prize_campaigns c on c.id = d.campaign_id where d.id = p_draw) then
    raise exception 'wrong_round' using errcode = '22023';
  end if;
  perform public.prize_finish(p_draw, p_value);
end;
$$;
create function public.service_prize_missed(p_draw uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_tries integer;
begin
  perform public.plug_service_only();
  update public.prize_draws set tries = tries + 1 where id = p_draw and status = 'APPROVED' returning tries into v_tries;
  if v_tries = 3 then perform public.ops_alert('prize_draw', 'public_number_missing'); end if;
end;
$$;
create function public.service_prize_mailed(p_winner uuid, p_ok boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.plug_service_only();
  update public.prize_winners set mail_tries = mail_tries + 1, mailed_at = case when p_ok then timezone('utc', now()) end where id = p_winner and mailed_at is null;
end;
$$;

create function public.prize_pass_on(p_winner uuid, p_status text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare w public.prize_winners;
begin
  update public.prize_winners set status = p_status, ended_reason = p_reason where id = p_winner and status in ('NOTIFIED', 'VERIFIED') returning * into w;
  if w.id is null then raise exception 'prize_locked' using errcode = '22023'; end if;
  delete from public.prize_winner_details where winner_id = w.id;
  perform public.prize_audit('prize_forfeited', w.campaign_id, jsonb_build_object('winner_id', w.id, 'status', p_status, 'reason', p_reason));
  perform public.prize_winner_add(w.campaign_id);
end;
$$;
create function public.admin_prize_forfeit(p_winner uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  perform public.prize_pass_on(p_winner, 'FORFEITED', public.prize_reason(p_reason));
end;
$$;

create function public.my_prize_confirm(p_winner uuid, p_name_consent boolean, p_details jsonb)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare w public.prize_winners; v_type text; v jsonb; v_ok boolean;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  select * into w from public.prize_winners where id = p_winner and user_id = auth.uid() for update;
  if w.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if w.status <> 'NOTIFIED' or w.claim_by <= timezone('utc', now()) then raise exception 'prize_locked' using errcode = '22023'; end if;
  select prize_type into v_type from public.prize_campaigns where id = w.campaign_id;
  -- Only what this kind of prize needs is kept.
  v := case v_type
    when 'CASH' then jsonb_build_object('name', left(btrim(p_details ->> 'name'), 100), 'bank', left(btrim(p_details ->> 'bank'), 80), 'account', p_details ->> 'account')
    when 'PHYSICAL' then jsonb_build_object('name', left(btrim(p_details ->> 'name'), 100), 'phone', p_details ->> 'phone', 'way', p_details ->> 'way', 'address', left(btrim(coalesce(p_details ->> 'address', '')), 300))
    else jsonb_build_object('name', left(btrim(p_details ->> 'name'), 100)) end;
  v_ok := char_length(coalesce(v ->> 'name', '')) >= 3 and case v_type
    when 'CASH' then char_length(coalesce(v ->> 'bank', '')) >= 3 and coalesce(v ->> 'account', '') ~ '^[0-9]{10}$'
    when 'PHYSICAL' then coalesce(v ->> 'phone', '') ~ '^\+?[0-9]{10,15}$' and coalesce(v ->> 'way', '') in ('deliver', 'pickup') and (v ->> 'way' = 'pickup' or char_length(v ->> 'address') >= 10)
    else true end;
  if not v_ok then raise exception 'fields_invalid' using errcode = '22023'; end if;
  insert into public.prize_winner_details (winner_id, sealed) values (w.id, extensions.pgp_sym_encrypt(v::text, public.plug_hash('prize_details', w.id::text)));
  update public.prize_winners set status = 'VERIFIED', verified_at = timezone('utc', now()), name_consent = coalesce(p_name_consent, false) where id = w.id;
  perform public.prize_audit('prize_confirmed', w.campaign_id, jsonb_build_object('winner_id', w.id));
end;
$$;

-- Who gives which prize. An unknown winner has no kind: either team is then told that it does not exist.
create function public.prize_givers(p_type text)
returns text[] language sql immutable set search_path = public as $$
  select case when p_type is null then array['admin_super', 'admin_finance', 'admin_operations'] when p_type = 'CASH' then array['admin_super', 'admin_finance'] else array['admin_super', 'admin_operations'] end;
$$;

-- Opened with a reason, and written down. Cash is for finance; the rest is for operations.
create function public.admin_prize_details(p_winner uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_type text; v_campaign uuid; v_sealed bytea;
begin
  select c.prize_type, c.id into v_type, v_campaign from public.prize_winners w join public.prize_campaigns c on c.id = w.campaign_id where w.id = p_winner;
  if auth.uid() is null or not public.has_admin_role(public.prize_givers(v_type)) then raise exception 'permission_denied' using errcode = '42501'; end if;
  perform public.prize_reason(p_reason);
  select sealed into v_sealed from public.prize_winner_details where winner_id = p_winner;
  if v_sealed is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform public.prize_audit('prize_details_opened', v_campaign, jsonb_build_object('winner_id', p_winner, 'reason', btrim(p_reason)));
  return extensions.pgp_sym_decrypt(v_sealed, public.plug_hash('prize_details', p_winner::text))::jsonb;
end;
$$;

create function public.admin_prize_fulfil(p_winner uuid, p_step text, p_payment_ref text default null, p_tax_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare w public.prize_winners; c public.prize_campaigns; v_proof text; v_last boolean; v_now timestamptz := timezone('utc', now());
begin
  select * into w from public.prize_winners where id = p_winner for update;
  select * into c from public.prize_campaigns where id = w.campaign_id for update;
  if auth.uid() is null or not public.has_admin_role(public.prize_givers(c.prize_type)) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if w.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if w.status <> 'VERIFIED' then raise exception 'prize_locked' using errcode = '22023'; end if;
  if p_step is null or p_step not in ('READY', 'OUT_FOR_DELIVERY', 'READY_FOR_PICKUP', 'HANDED_OVER', 'PAID', 'VOUCHER_SENT')
     or c.prize_type = 'CASH' and p_step <> 'PAID' or c.prize_type = 'VOUCHER' and p_step <> 'VOUCHER_SENT' or c.prize_type = 'PHYSICAL' and p_step in ('PAID', 'VOUCHER_SENT') then
    raise exception 'step_invalid' using errcode = '22023';
  end if;
  v_last := p_step in ('HANDED_OVER', 'PAID', 'VOUCHER_SENT');
  if p_step = 'PAID' and char_length(btrim(coalesce(p_payment_ref, ''))) not between 4 and 100 then raise exception 'payment_ref_required' using errcode = '22023'; end if;
  if p_step = 'HANDED_OVER' then
    select storage_path into v_proof from public.club_images where owner_kind = 'prize_proof' and owner_id = w.id and removed_at is null and status = 'clean' order by created_at desc limit 1;
    if v_proof is null then raise exception 'proof_required' using errcode = '22023'; end if;
  end if;
  insert into public.prize_fulfilments (winner_id, step, amount_minor, payment_ref, tax_note, recorded_by)
  values (w.id, p_step, case when p_step = 'PAID' then c.prize_value_kobo end, case when p_step = 'PAID' then btrim(p_payment_ref) end, nullif(left(btrim(coalesce(p_tax_note, '')), 500), ''), auth.uid());
  perform public.prize_audit('prize_step', c.id, jsonb_build_object('winner_id', w.id, 'step', p_step, 'amount_minor', case when p_step = 'PAID' then c.prize_value_kobo end));
  if v_last then
    update public.prize_winners set status = 'FULFILLED', fulfilled_at = v_now, proof_path = v_proof where id = w.id;
    update public.prize_campaigns set status = 'FULFILLED', updated_at = v_now where id = c.id;
  end if;
  perform public.plug_tell(w.user_id, public.prize_mode(c), case p_step when 'READY' then 'Your prize is ready' when 'OUT_FOR_DELIVERY' then 'Your prize is on its way' when 'READY_FOR_PICKUP' then 'Your prize is ready for pickup in Lekki'
      when 'HANDED_OVER' then 'Your prize was handed over' when 'PAID' then 'Your prize was paid' else 'Your voucher was sent' end, 'Open the Prize Draw to see the details.', 'prize_step:' || w.id::text || ':' || p_step);
end;
$$;

-- Freezes, closes, passes on a prize nobody claimed, and removes details that are no longer needed.
create function public.prize_run()
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_now timestamptz := timezone('utc', now());
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  delete from public.prize_winner_details d using public.prize_winners w where w.id = d.winner_id and (w.fulfilled_at < v_now - interval '30 days' or not public.plug_person_active(w.user_id));
  if not public.feature_on('prize_draw_enabled') or not pg_try_advisory_xact_lock(hashtext('prize_run')) then return; end if;
  for v_id in select id from public.prize_campaigns where status = 'LIVE' loop
    begin
      perform public.prize_freeze(v_id);
      update public.prize_campaigns set status = 'CLOSED', updated_at = v_now where id = v_id and frozen_at is not null and ends_at <= v_now;
      if found then
        perform public.prize_audit('prize_campaign_closed', v_id, '{}'::jsonb);
        perform public.notify_admins('system', 'A Prize Draw is ready to run', 'Two super admins confirm it on the Prize Draw page.', 'prize', v_id::text, '/prize-draw/', 'prize_closed:' || v_id::text, 'all', null);
      end if;
    exception when others then
      perform public.ops_alert('prize_run', sqlstate);
    end;
  end loop;
  for v_id in select id from public.prize_winners where status = 'NOTIFIED' and claim_by <= v_now loop
    begin
      perform public.prize_pass_on(v_id, 'UNCLAIMED', 'not_confirmed_in_time');
    exception when others then
      perform public.ops_alert('prize_run', sqlstate);
    end;
  end loop;
end;
$$;
select cron.schedule('askalert-prize-draw', '*/5 * * * *', $job$select public.prize_run();$job$);

create function public.admin_prize_draws()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.plug_staff(true);
  return coalesce((select jsonb_agg(jsonb_build_object('campaign_id', d.campaign_id, 'status', d.status, 'mine', d.run_by = auth.uid(), 'asked_at', d.asked_at, 'approved_at', d.approved_at, 'run_at', d.run_at, 'tries', d.tries,
      'can_reduce', d.status = 'APPROVED' and d.tries >= 3 and d.approved_at <= timezone('utc', now()) - interval '1 hour', 'reduced', d.reduced_reason is not null, 'entries_count', d.entries_count, 'winning_ticket', d.winning_ticket,
      'winners', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'user_id', w.user_id, 'ticket', w.ticket_number, 'place', w.place, 'status', w.status, 'claim_by', w.claim_by, 'reason', w.ended_reason,
          'has_details', exists (select 1 from public.prize_winner_details x where x.winner_id = w.id), 'proof', (select i.status from public.club_images i where i.owner_kind = 'prize_proof' and i.owner_id = w.id and i.removed_at is null and i.status not in ('pending', 'rejected') order by i.created_at desc limit 1),
          'steps', coalesce((select jsonb_agg(jsonb_build_object('step', f.step, 'at', f.created_at, 'payment_ref', f.payment_ref, 'tax_note', f.tax_note) order by f.id) from public.prize_fulfilments f where f.winner_id = w.id), '[]'::jsonb)) order by w.place)
        from public.prize_winners w where w.campaign_id = d.campaign_id), '[]'::jsonb))) from public.prize_draws d), '[]'::jsonb);
end;
$$;

-- What the person sees on step 6. Null when there is nothing to show.
create function public.my_prize(p_mode text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); c public.prize_campaigns; w public.prize_winners; d public.prize_draws; v_tickets jsonb; v_free integer; v_mine integer; v_open boolean;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_mode is null or p_mode not in ('buyer', 'vendor') then raise exception 'mode_invalid' using errcode = '22023'; end if;
  if not public.feature_on('prize_draw_enabled') then return null; end if;
  -- The live one first, else the newest finished one this person had a ticket in.
  select * into c from public.prize_campaigns x where x.eligible_mode in (p_mode, 'both') and x.starts_at <= timezone('utc', now())
     and (x.status in ('LIVE', 'CLOSED') or x.status in ('DRAWN', 'FULFILLED') and exists (select 1 from public.prize_entries e where e.campaign_id = x.id and e.user_id = v_uid and e.status = 'ACTIVE'))
   order by exists (select 1 from public.prize_winners y where y.campaign_id = x.id and y.user_id = v_uid and y.status in ('NOTIFIED', 'VERIFIED')) desc, x.status in ('LIVE', 'CLOSED') desc, x.ends_at desc limit 1;
  if c.id is null then return null; end if;
  perform public.prize_refresh(v_uid, c.id);
  v_open := public.prize_open(c);
  select coalesce(jsonb_agg(jsonb_build_object('n', ticket_number, 'new', seen_at is null) order by ticket_number), '[]'::jsonb), count(*) into v_tickets, v_mine
    from public.prize_entries where campaign_id = c.id and user_id = v_uid and status = 'ACTIVE';
  update public.prize_entries set seen_at = timezone('utc', now()) where campaign_id = c.id and user_id = v_uid and status = 'ACTIVE' and seen_at is null;
  select count(*) into v_free from public.plug_referrals r where r.referrer_user_id = v_uid and r.status = 'CLEARED' and not r.review_flag and c.eligible_mode in (r.referrer_mode, 'both')
     and public.prize_job_ok(r, c.min_job_value_kobo) and not exists (select 1 from public.prize_entry_friends f where f.referral_id = r.id);
  select * into w from public.prize_winners where campaign_id = c.id and user_id = v_uid;
  select * into d from public.prize_draws where campaign_id = c.id;
  return jsonb_build_object('id', c.id, 'title', c.title, 'description', c.description, 'prize_type', c.prize_type, 'value_kobo', c.prize_value_kobo, 'closes_at', public.prize_closes_at(c), 'ends_at', c.ends_at, 'status', c.status, 'open', v_open,
    'image', (select jsonb_build_object('path', i.storage_path, 'alt', i.alt) from public.prize_picture(c.id) i where i.status = 'clean'),
    'terms_version', c.terms_version, 'agreed', exists (select 1 from public.prize_consents where campaign_id = c.id and user_id = v_uid), 'tickets', v_tickets, 'total', (select count(*) from public.prize_entries where campaign_id = c.id and status = 'ACTIVE'),
    'cap', c.max_entries_per_user, 'ready', v_open and v_mine < c.max_entries_per_user and v_free >= c.entries_per_referrals, 'more', case when v_open and v_mine < c.max_entries_per_user then greatest(c.entries_per_referrals - v_free, 0) end,
    'can_enter', public.prize_eligible(v_uid, c), 'free_entry', v_open and c.free_entry_enabled and v_mine < c.max_entries_per_user and not exists (select 1 from public.prize_entries where campaign_id = c.id and user_id = v_uid and source = 'FREE_ENTRY'),
    'winning_ticket', d.winning_ticket, 'winner', case when w.id is not null then jsonb_build_object('id', w.id, 'ticket', w.ticket_number, 'status', w.status, 'claim_by', w.claim_by,
      'step', (select f.step from public.prize_fulfilments f where f.winner_id = w.id order by f.id desc limit 1)) end);
end;
$$;

-- For everyone, signed in or not: the terms, and what is needed to work the result out again. No account, and a first name only if its owner agreed.
create function public.prize_public(p_campaign uuid default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when public.feature_on('prize_draw_enabled') then coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'prize_type', c.prize_type, 'value_kobo', c.prize_value_kobo, 'starts_at', c.starts_at, 'ends_at', c.ends_at, 'closes_at', public.prize_closes_at(c),
      'status', c.status, 'cancel_reason', c.cancel_reason, 'seed_commitment', c.seed_commitment, 'entries_count', c.entries_count, 'entries_hash', c.entries_hash, 'drand_round', c.drand_round,
      'terms_version', c.terms_version, 'terms', case when p_campaign is not null then c.terms_text end, 'terms_draft', not exists (select 1 from public.legal_signoffs where scope = 'prize_draw'),
      'tickets', case when p_campaign is not null and c.frozen_at is not null then to_jsonb(public.prize_tickets(c.id)) end,
      'draw', case when d.status in ('DRAWN', 'NO_ENTRIES') then jsonb_build_object('run_at', d.run_at, 'seed', d.seed_revealed, 'drand_value', d.drand_value, 'reduced', d.reduced_reason is not null, 'winning_index', d.winning_index, 'winning_ticket', d.winning_ticket) end,
      'winners', case when d.status = 'DRAWN' then (select jsonb_agg(jsonb_build_object('ticket', w.ticket_number, 'status', w.status,
          'name', case when w.name_consent and w.status in ('VERIFIED', 'FULFILLED') and public.plug_person_active(w.user_id) then (select nullif(left(split_part(btrim(coalesce(p.display_name, '')), ' ', 1), 30), '') from public.profiles p where p.id = w.user_id) end) order by w.place)
        from public.prize_winners w where w.campaign_id = c.id) end) order by c.ends_at desc)
    from public.prize_campaigns c left join public.prize_draws d on d.campaign_id = c.id
   where c.status <> 'DRAFT' and c.starts_at <= timezone('utc', now()) and (p_campaign is null or c.id = p_campaign)), '[]'::jsonb) else '[]'::jsonb end;
$$;

revoke all on function public.prize_mode(public.prize_campaigns), public.prize_givers(text), public.prize_index(text, text, text, integer), public.prize_winner_add(uuid), public.prize_finish(uuid, text), public.prize_pass_on(uuid, text, text), public.prize_run()
  from public, anon, authenticated, service_role;
do $$
declare f text;
begin
  foreach f in array array['admin_prize_ask_draw(uuid)', 'admin_prize_confirm_draw(uuid)', 'admin_prize_draw_without(uuid, text)', 'admin_prize_forfeit(uuid, text)', 'admin_prize_details(uuid, text)', 'admin_prize_fulfil(uuid, text, text, text)',
      'admin_prize_draws()', 'my_prize(text)', 'my_prize_confirm(uuid, boolean, jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['service_prize_work()', 'service_prize_draw(uuid, bigint, text)', 'service_prize_missed(uuid)', 'service_prize_mailed(uuid, boolean)', 'prize_run()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
-- The one function here that a visitor may call: results that nobody can check are worth nothing. It gives an empty list while the switch is off.
revoke all on function public.prize_public(uuid) from public;
grant execute on function public.prize_public(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
