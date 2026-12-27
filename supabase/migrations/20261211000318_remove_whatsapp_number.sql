-- A person can take their WhatsApp number off their account. The WhatsApp side is retired under a made-up
-- number, so the real one is new again, while requests and history stay with the account.

-- Guessing limits for anything that checks a password or a code. Keys are hashes, never the value.
create table if not exists public.auth_throttle (
  key_hash text primary key,
  failures integer not null default 0,
  locked_until timestamptz,
  last_failure_at timestamptz not null default timezone('utc', now())
);
create table if not exists public.account_email_codes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0,
  sent_at timestamptz not null default timezone('utc', now())
);
alter table public.auth_throttle enable row level security;
alter table public.account_email_codes enable row level security;
revoke all on table public.auth_throttle, public.account_email_codes from anon, authenticated;
grant select, insert, update, delete on table public.auth_throttle, public.account_email_codes to service_role;
drop policy if exists auth_throttle_service on public.auth_throttle;
create policy auth_throttle_service on public.auth_throttle for all to service_role using (true) with check (true);
drop policy if exists account_email_codes_service on public.account_email_codes;
create policy account_email_codes_service on public.account_email_codes for all to service_role using (true) with check (true);

-- One attempt is counted before the password is checked, so parallel guesses cannot slip past.
-- Eight failures lock every key named for 15 minutes; after three a CAPTCHA is needed.
create or replace function public.auth_throttle_begin(p_keys text[], p_captcha_ok boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_worst integer;
  v_locked timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.auth_throttle (key_hash) select distinct k from unnest(p_keys) k order by 1 on conflict (key_hash) do nothing;
  perform 1 from public.auth_throttle t where t.key_hash = any (p_keys) order by t.key_hash for update;
  -- Old failures are forgotten once a quiet quarter hour has passed and no lock is running.
  update public.auth_throttle set failures = 0, locked_until = null
   where key_hash = any (p_keys) and last_failure_at < v_now - interval '15 minutes'
     and coalesce(locked_until, '-infinity') < v_now;
  select max(failures), max(locked_until) into v_worst, v_locked from public.auth_throttle where key_hash = any (p_keys);
  if v_locked > v_now then
    return jsonb_build_object('status', 'locked');
  end if;
  if v_worst >= 3 and not coalesce(p_captcha_ok, false) then
    return jsonb_build_object('status', 'captcha');
  end if;
  update public.auth_throttle
     set failures = failures + 1, last_failure_at = v_now,
         locked_until = case when failures + 1 >= 8 then v_now + interval '15 minutes' end
   where key_hash = any (p_keys);
  return jsonb_build_object('status', 'ok', 'delay_ms', least(v_worst * 500, 4000));
end;
$$;

-- A correct password clears the person's own counters; a shared address only gets its own attempt back.
create or replace function public.auth_throttle_success(p_clear text[], p_refund text[] default '{}')
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  delete from public.auth_throttle where key_hash = any (p_clear);
  update public.auth_throttle set failures = greatest(failures - 1, 0),
         locked_until = case when failures - 1 >= 8 then locked_until end
   where key_hash = any (p_refund);
end;
$$;

create or replace function public.account_has_password(p_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return exists (select 1 from auth.users u where u.id = p_user_id and coalesce(u.encrypted_password, '') <> '');
end;
$$;

-- False when a code went out under a minute ago.
create or replace function public.account_code_issue(p_user_id uuid, p_code_hash text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.account_email_codes as c (user_id, code_hash, expires_at)
  values (p_user_id, p_code_hash, timezone('utc', now()) + interval '10 minutes')
  on conflict (user_id) do update
    set code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_at = timezone('utc', now())
    where c.sent_at < timezone('utc', now()) - interval '60 seconds';
  return found;
end;
$$;

create or replace function public.account_code_consume(p_user_id uuid, p_code_hash text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.account_email_codes;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  update public.account_email_codes set attempts = attempts + 1 where user_id = p_user_id returning * into v_row;
  if v_row.user_id is null or v_row.expires_at < timezone('utc', now()) or v_row.attempts > 5 or v_row.code_hash <> p_code_hash then
    return false;
  end if;
  delete from public.account_email_codes where user_id = p_user_id;
  return true;
end;
$$;

-- The reverse of link_whatsapp_identity_to_user. Only the two functions below call it.
create or replace function public.unlink_whatsapp_number(p_user_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_i public.whatsapp_identities;
  v_identities integer := 0;
  v_phones integer := 0;
begin
  for v_i in
    select * from public.whatsapp_identities i
     where i.user_id = p_user_id
        or i.phone_e164 in (select p.phone_e164 from public.verified_phones p where p.user_id = p_user_id and p.released_at is null)
     for update
  loop
    -- A STOP outlives the removal.
    if v_i.opted_out_at is not null then
      insert into public.whatsapp_optouts (phone_hash, opted_out_at) values (v_i.phone_hash, v_i.opted_out_at)
      on conflict (phone_hash) do nothing;
    end if;
    update public.whatsapp_outbox set status = 'skipped', error_code = 'number_removed', updated_at = timezone('utc', now())
     where identity_id = v_i.id and status = 'queued';
    update public.whatsapp_claim_tokens set used_at = timezone('utc', now()) where whatsapp_identity_id = v_i.id and used_at is null;
    delete from public.channel_bindings
     where channel = 'whatsapp' and thread_id in (select t.id from public.threads t where t.whatsapp_identity_id = v_i.id);
    delete from public.conversation_participants where whatsapp_identity_id = v_i.id and user_id is distinct from p_user_id;
    -- The account keeps its own place in its conversations, in the app.
    update public.conversation_participants set whatsapp_identity_id = null, channel_preference = 'in_app'
     where whatsapp_identity_id = v_i.id;
    update public.threads set status = 'closed', human_controlled = false, needs_reply = false
     where whatsapp_identity_id = v_i.id;
    delete from public.vendor_whatsapp_links where identity_id = v_i.id;
    update public.whatsapp_buyers set claimed_user_id = null, claimed_at = null, updated_at = timezone('utc', now())
     where whatsapp_identity_id = v_i.id;
    update public.whatsapp_identities
       set phone_e164 = '+999' || lpad(floor(random() * 1e12)::bigint::text, 12, '0'), phone_hash = 'removed:' || id::text,
           user_id = null, opted_in_at = null, wa_profile_name = null, identity_state = 'prospect',
           updated_at = timezone('utc', now())
     where id = v_i.id;
    v_identities := v_identities + 1;
  end loop;

  update public.verified_phones set released_at = timezone('utc', now()), release_reason = p_reason
   where user_id = p_user_id and released_at is null;
  get diagnostics v_phones = row_count;
  if v_identities = 0 and v_phones = 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_number');
  end if;
  update public.profiles set phone_e164 = null, phone_verified_at = null where id = p_user_id;
  update public.phone_verification_codes set status = 'cancelled' where user_id = p_user_id and status = 'pending';
  update public.consents set granted = false where user_id = p_user_id and type = 'whatsapp_optin' and granted;
  update public.whatsapp_marketing_consents
     set opted_in = false, opted_out_at = timezone('utc', now()), phone_e164 = null, updated_at = timezone('utc', now())
   where user_id = p_user_id;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (coalesce(auth.uid()::text, 'system'), 'whatsapp_number_removed', 'profiles', p_user_id,
          jsonb_build_object('reason', p_reason, 'identities', v_identities));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.service_remove_whatsapp_number(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  -- Paid and not finished: the vendor may still need to reach this person.
  if exists (select 1 from public.inspection_bookings b where b.buyer_user_id = p_user_id
              and b.state in ('FEE_PAID', 'ARRIVED', 'QUOTE_SUBMITTED', 'QUOTE_APPROVED', 'JOB_PAID', 'IN_PROGRESS'))
     or exists (select 1 from public.bookings b where p_user_id in (b.buyer_user_id, b.vendor_user_id) and b.status = 'paid')
     or exists (select 1 from public.inspection_bookings b join public.vendor_profiles v on v.id = b.vendor_profile_id
                 where v.user_id = p_user_id
                   and b.state in ('FEE_PAID', 'ARRIVED', 'QUOTE_SUBMITTED', 'QUOTE_APPROVED', 'JOB_PAID', 'IN_PROGRESS')) then
    return jsonb_build_object('ok', false, 'reason', 'active_booking');
  end if;
  return public.unlink_whatsapp_number(p_user_id, 'removed_by_user');
end;
$$;

create or replace function public.admin_unlink_test_number(p_account_id uuid, p_last4 text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.has_admin_role(array['admin_super']) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then
    return jsonb_build_object('ok', false, 'reason', 'reason_needed');
  end if;
  if not exists (select 1 from public.verified_phones p where p.user_id = p_account_id and p.released_at is null
                  and right(p.phone_e164, 4) = btrim(coalesce(p_last4, ''))) then
    return jsonb_build_object('ok', false, 'reason', 'no_match');
  end if;
  if exists (select 1 from public.payments where buyer_user_id = p_account_id)
     or exists (select 1 from public.bookings b where p_account_id in (b.buyer_user_id, b.vendor_user_id))
     or exists (select 1 from public.inspection_bookings b where b.buyer_user_id = p_account_id
                 or b.vendor_profile_id in (select v.id from public.vendor_profiles v where v.user_id = p_account_id)) then
    return jsonb_build_object('ok', false, 'reason', 'has_money_or_bookings');
  end if;
  return public.unlink_whatsapp_number(p_account_id, left('test_number: ' || btrim(p_reason), 200));
end;
$$;

-- Nothing is ever sent to a retired number.
create or replace function public.whatsapp_outbox_retired_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.whatsapp_identities i where i.id = new.identity_id and i.phone_hash like 'removed:%') then
    new.status := 'skipped';
    new.error_code := 'number_removed';
  end if;
  return new;
end;
$$;
drop trigger if exists whatsapp_outbox_retired_number on public.whatsapp_outbox;
create trigger whatsapp_outbox_retired_number before insert on public.whatsapp_outbox
for each row execute function public.whatsapp_outbox_retired_number();

revoke all on function public.auth_throttle_begin(text[], boolean), public.auth_throttle_success(text[], text[]),
  public.account_has_password(uuid), public.account_code_issue(uuid, text), public.account_code_consume(uuid, text),
  public.service_remove_whatsapp_number(uuid), public.unlink_whatsapp_number(uuid, text),
  public.admin_unlink_test_number(uuid, text, text), public.whatsapp_outbox_retired_number() from public, anon, authenticated;
revoke all on function public.unlink_whatsapp_number(uuid, text) from service_role;
grant execute on function public.auth_throttle_begin(text[], boolean), public.auth_throttle_success(text[], text[]),
  public.account_has_password(uuid), public.account_code_issue(uuid, text), public.account_code_consume(uuid, text),
  public.service_remove_whatsapp_number(uuid) to service_role;
grant execute on function public.admin_unlink_test_number(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
