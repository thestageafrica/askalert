-- WhatsApp accounts that do not share a number: a person with a username reaches us with a business-scoped user ID instead.
--   * whatsapp_identities keeps a hash of the number and a hash of the user ID side by side; at least one is there. The ID itself is
--     never stored in the clear: bsuid_sealed holds it encrypted with a key only the Edge function has, for replies.
--   * An account with no known number has a key where the number stands: +999 (not a country code) and 12 digits made from the hash.
--     Everything keyed by number (one identity per account, codes, sign-in, limits, the 90-day deletion) works on that key unchanged.
--     The key never reaches a profile, and screens say "username account".
--   * Both on one message: the two are the same person and are joined, but never when each belongs to a different account.
--   * whatsapp_bsuid_send is OFF until Meta's send field is confirmed: a message to a username account is then not sent.
-- Down: supabase/rollbacks/20261211000445_whatsapp_user_ids.down.sql

create or replace function pg_temp.patch(p_sig text, variadic p_pairs text[])
returns void language plpgsql as $fn$
declare v_def text := pg_get_functiondef(p_sig::regprocedure); v_i integer;
begin
  for v_i in 1 .. array_length(p_pairs, 1) / 2 loop
    if position(p_pairs[v_i * 2 - 1] in v_def) = 0 then raise exception 'patch target % not found in %', v_i, p_sig; end if;
    v_def := replace(v_def, p_pairs[v_i * 2 - 1], p_pairs[v_i * 2]);
  end loop;
  execute v_def;
end;
$fn$;

insert into public.feature_switches (key, enabled, reason) values ('whatsapp_bsuid_send', false, 'Needs Meta''s send field confirmed')
on conflict (key) do nothing;

alter table public.whatsapp_identities
  alter column phone_hash drop not null,
  add column bsuid_hash text,
  add column bsuid_sealed text,
  add constraint whatsapp_identities_known_by check (phone_hash is not null or bsuid_hash is not null);
create unique index whatsapp_identities_bsuid_hash_uidx on public.whatsapp_identities (bsuid_hash) where bsuid_hash is not null;
comment on column public.whatsapp_optouts.phone_hash is 'Hash of the number or of the WhatsApp user ID that sent STOP';

create or replace function public.wa_is_username(p_phone text)
returns boolean language sql immutable set search_path = public
as $$ select coalesce(p_phone, '') like '+999%' $$;

/* What staff see: four digits, or the word user for an account with no known number. */
create or replace function public.wa_last4(p_phone text)
returns text language sql immutable set search_path = public
as $$ select case when public.wa_is_username(p_phone) then 'user' else right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 4) end $$;
revoke all on function public.wa_is_username(text), public.wa_last4(text) from public, anon, authenticated;
grant execute on function public.wa_is_username(text), public.wa_last4(text) to service_role;

/* The key is not a phone number, so it never sits on a profile where someone could be shown it. */
create or replace function public.profile_no_username_key()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.phone_e164 like '+999%' then new.phone_e164 := null; end if;
  return new;
end;
$$;
revoke all on function public.profile_no_username_key() from public, anon, authenticated;
create trigger profiles_no_username_key before insert or update of phone_e164 on public.profiles
  for each row execute function public.profile_no_username_key();

/* The key an ID is already known by, for a sender who is not on the pilot list and so gets no row. */
create or replace function public.whatsapp_sender_key(p_bsuid_hash text)
returns text language plpgsql stable security definer set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return (select i.phone_e164 from public.whatsapp_identities i where i.bsuid_hash = p_bsuid_hash);
end;
$$;
revoke all on function public.whatsapp_sender_key(text) from public, anon, authenticated;
grant execute on function public.whatsapp_sender_key(text) to service_role;

/*
 * A number has turned up for an account known only by its user ID. The number replaces the key.
 * False, and nothing changes, when the number is verified on a different account.
 */
create or replace function public.wa_identity_take_number(p_from text, p_to text)
returns boolean language plpgsql security definer set search_path = public
as $$
declare
  v_from uuid := (select user_id from public.verified_phones where phone_e164 = p_from and released_at is null);
  v_to uuid := (select user_id from public.verified_phones where phone_e164 = p_to and released_at is null);
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if v_from is null then return true; end if;
  if v_to is not null and v_to <> v_from then return false; end if;
  if v_to is null then
    update public.verified_phones set phone_e164 = p_to where phone_e164 = p_from and released_at is null;
  else
    update public.verified_phones set released_at = timezone('utc', now()), release_reason = 'joined_number' where phone_e164 = p_from and released_at is null;
  end if;
  return true;
end;
$$;
revoke all on function public.wa_identity_take_number(text, text) from public, anon, authenticated;
grant execute on function public.wa_identity_take_number(text, text) to service_role;

/* Two rows turn out to be one person: everything of p_gone moves to p_keep, and p_gone is retired. False when they are two accounts. */
create or replace function public.wa_identity_join(p_keep uuid, p_gone uuid)
returns boolean language plpgsql security definer set search_path = public
as $$
declare
  k public.whatsapp_identities;
  g public.whatsapp_identities;
  v_keep_buyer uuid;
  v_gone_buyer uuid;
  t text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  select * into k from public.whatsapp_identities where id = p_keep for update;
  select * into g from public.whatsapp_identities where id = p_gone for update;
  if k.id is null or g.id is null or not public.wa_is_username(g.phone_e164) or (k.user_id is not null and g.user_id is not null and k.user_id <> g.user_id)
     or not public.wa_identity_take_number(g.phone_e164, k.phone_e164) then
    return false;
  end if;

  select id into v_keep_buyer from public.whatsapp_buyers where whatsapp_identity_id = p_keep;
  select id into v_gone_buyer from public.whatsapp_buyers where whatsapp_identity_id = p_gone;
  if v_keep_buyer is null then
    update public.whatsapp_buyers set whatsapp_identity_id = p_keep where id = v_gone_buyer;
  else
    update public.requests set whatsapp_buyer_id = v_keep_buyer where whatsapp_buyer_id = v_gone_buyer;
  end if;
  if exists (select 1 from public.threads where whatsapp_identity_id = p_keep and channel = 'whatsapp' and status = 'open') then
    update public.threads set status = 'closed', human_controlled = false, needs_reply = false where whatsapp_identity_id = p_gone and status = 'open';
  end if;
  update public.threads set whatsapp_identity_id = p_keep where whatsapp_identity_id = p_gone;
  update public.requests set whatsapp_identity_id = p_keep where whatsapp_identity_id = p_gone;
  update public.vendor_leads set identity_id = p_keep where identity_id = p_gone;
  update public.chat_attachments set identity_id = p_keep where identity_id = p_gone;
  update public.whatsapp_outbox set identity_id = p_keep where identity_id = p_gone;
  update public.whatsapp_claim_tokens set whatsapp_identity_id = p_keep, phone_e164 = k.phone_e164 where whatsapp_identity_id = p_gone;
  update public.vendor_intake_drafts set whatsapp_identity_id = p_keep, phone_e164 = k.phone_e164 where whatsapp_identity_id = p_gone;
  update public.conversation_participants set whatsapp_identity_id = p_keep where whatsapp_identity_id = p_gone;
  if exists (select 1 from public.vendor_whatsapp_links where identity_id = p_keep) then
    delete from public.vendor_whatsapp_links where identity_id = p_gone;
  else
    update public.vendor_whatsapp_links set identity_id = p_keep where identity_id = p_gone;
  end if;

  update public.whatsapp_identities
     set phone_e164 = '+999' || lpad(floor(random() * 1e12)::bigint::text, 12, '0'), phone_hash = 'removed:' || id::text,
         bsuid_hash = null, bsuid_sealed = null, user_id = null, opted_in_at = null, wa_profile_name = null, identity_state = 'prospect'
   where id = p_gone;
  -- A STOP or a block on either side stands.
  update public.whatsapp_identities
     set bsuid_hash = g.bsuid_hash, bsuid_sealed = g.bsuid_sealed, opted_out_at = coalesce(opted_out_at, g.opted_out_at),
         blocked = blocked or g.blocked, opted_in_at = coalesce(opted_in_at, g.opted_in_at)
   where id = p_keep;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values ('system', 'whatsapp_ids_joined', 'whatsapp_identities', p_keep, jsonb_build_object('joined', p_gone));
  return true;
end;
$$;
revoke all on function public.wa_identity_join(uuid, uuid) from public, anon, authenticated;
grant execute on function public.wa_identity_join(uuid, uuid) to service_role;

/* p_phone_e164 is the number with its hash, or, when Meta sent none, the key made from the user ID with no hash. */
drop function public.whatsapp_identity_ensure(text, text, text, timestamptz, text);
create function public.whatsapp_identity_ensure(p_phone_e164 text, p_phone_hash text, p_profile_name text, p_inbound_at timestamptz,
  p_consent_version text, p_bsuid_hash text default null, p_bsuid_sealed text default null)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_row public.whatsapp_identities;
  v_by_id public.whatsapp_identities;
  v_created boolean := false;
  v_bsuid text := p_bsuid_hash;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if public.wa_is_username(p_phone_e164) <> (p_phone_hash is null) or (p_phone_hash is null and p_bsuid_hash is null) then
    raise exception 'invalid_sender' using errcode = '22023';
  end if;
  if p_bsuid_hash is not null then perform pg_advisory_xact_lock(hashtext('wa:' || p_bsuid_hash)); end if;
  perform pg_advisory_xact_lock(hashtext('wa:' || p_phone_e164));

  select * into v_row from public.whatsapp_identities where phone_e164 = p_phone_e164;
  if p_bsuid_hash is not null then
    select * into v_by_id from public.whatsapp_identities where bsuid_hash = p_bsuid_hash;
    if v_by_id.id is null then
      -- Two IDs cannot share a key; if they ever did, they are still two people.
      if v_row.id is not null and p_phone_hash is null and v_row.bsuid_hash is distinct from p_bsuid_hash then
        raise exception 'sender_key_taken' using errcode = '23505';
      end if;
    elsif p_phone_hash is null or v_by_id.id = v_row.id then
      v_row := v_by_id;
    elsif v_row.id is null then
      if public.wa_is_username(v_by_id.phone_e164) then
        -- When the number is another account's, the person stays the one their ID says.
        v_row := v_by_id;
        if public.wa_identity_take_number(v_by_id.phone_e164, p_phone_e164) then
          update public.whatsapp_identities set phone_e164 = p_phone_e164, phone_hash = p_phone_hash where id = v_by_id.id returning * into v_row;
        end if;
      else
        -- The ID is already tied to another number: this number stands alone.
        v_bsuid := null;
      end if;
    elsif public.wa_identity_join(v_row.id, v_by_id.id) then
      select * into v_row from public.whatsapp_identities where id = v_row.id;
    else
      -- Two accounts: never joined. The number decides, as it always has.
      v_bsuid := null;
    end if;
  end if;

  if v_row.id is null then
    v_created := true;
    -- A number or ID that opted out and was later deleted is still opted out.
    insert into public.whatsapp_identities (phone_e164, phone_hash, bsuid_hash, bsuid_sealed, wa_profile_name, last_inbound_at, opted_in_at, consent_version, opted_out_at)
    values (p_phone_e164, p_phone_hash, v_bsuid, case when v_bsuid is not null then p_bsuid_sealed end, p_profile_name, p_inbound_at, p_inbound_at, p_consent_version,
            (select min(o.opted_out_at) from public.whatsapp_optouts o where o.phone_hash in (p_phone_hash, p_bsuid_hash)))
    returning * into v_row;
  else
    update public.whatsapp_identities
       set wa_profile_name = coalesce(p_profile_name, wa_profile_name), last_inbound_at = p_inbound_at,
           bsuid_hash = coalesce(v_bsuid, bsuid_hash), bsuid_sealed = case when v_bsuid is not null then coalesce(p_bsuid_sealed, bsuid_sealed) else bsuid_sealed end
     where id = v_row.id
    returning * into v_row;
  end if;

  -- The number or ID may already be verified on an account.
  if v_row.user_id is null or exists (select 1 from public.verified_phones p join public.profiles r on r.id = p.user_id
       where p.phone_e164 = v_row.phone_e164 and p.released_at is null and not public.wa_is_username(p.phone_e164) and r.phone_e164 is null) then
    perform public.link_whatsapp_identity_to_user(v_row.id, p.user_id)
       from public.verified_phones p where p.phone_e164 = v_row.phone_e164 and p.released_at is null;
    if found then
      select * into v_row from public.whatsapp_identities where id = v_row.id;
    end if;
  end if;

  return jsonb_build_object('identity', to_jsonb(v_row) - 'bsuid_hash' - 'bsuid_sealed', 'created', v_created);
end;
$$;
revoke all on function public.whatsapp_identity_ensure(text, text, text, timestamptz, text, text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_identity_ensure(text, text, text, timestamptz, text, text, text) to service_role;

drop function public.whatsapp_record_refused(text, text);
create function public.whatsapp_record_refused(p_reason text, p_stop_phone text default null, p_stop_bsuid_hash text default null)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  insert into public.whatsapp_refused_daily (day, reason, count)
  values ((now() at time zone 'Africa/Lagos')::date, p_reason, 1)
  on conflict (day, reason) do update set count = public.whatsapp_refused_daily.count + 1;
  update public.whatsapp_identities set opted_out_at = coalesce(opted_out_at, timezone('utc', now()))
   where phone_e164 = p_stop_phone or bsuid_hash = p_stop_bsuid_hash;
end;
$$;
revoke all on function public.whatsapp_record_refused(text, text, text) from public, anon, authenticated;
grant execute on function public.whatsapp_record_refused(text, text, text) to service_role;

create or replace function public.whatsapp_forget_optout()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  delete from public.whatsapp_optouts where phone_hash in (new.phone_hash, new.bsuid_hash);
  return null;
end;
$$;

select pg_temp.patch('public.whatsapp_purge_unregistered(timestamptz,integer)',
  'i.phone_hash, i.opted_out_at', 'i.phone_hash, i.bsuid_hash, i.opted_out_at',
  'insert into public.whatsapp_optouts (phone_hash, opted_out_at) values (v_i.phone_hash, v_i.opted_out_at)',
  'insert into public.whatsapp_optouts (phone_hash, opted_out_at) select h, v_i.opted_out_at from unnest(array[v_i.phone_hash, v_i.bsuid_hash]) h where h is not null');

select pg_temp.patch('public.unlink_whatsapp_number(uuid,text)',
  'insert into public.whatsapp_optouts (phone_hash, opted_out_at) values (v_i.phone_hash, v_i.opted_out_at)',
  'insert into public.whatsapp_optouts (phone_hash, opted_out_at) select h, v_i.opted_out_at from unnest(array[v_i.phone_hash, v_i.bsuid_hash]) h where h is not null',
  E'phone_hash = ''removed:'' || id::text,', E'phone_hash = ''removed:'' || id::text, bsuid_hash = null, bsuid_sealed = null,');

-- A code from an account with no number proves that WhatsApp account; there is no number to compare with the one typed.
select pg_temp.patch('public.complete_phone_verification_from_whatsapp(text,text,text,uuid,boolean)',
  'if v_sender <> v_row.phone_e164 and not p_accept_sender_number then',
  'if v_sender <> v_row.phone_e164 and not p_accept_sender_number and not public.wa_is_username(v_sender) then',
  'case when p_accept_sender_number then v_sender', 'case when p_accept_sender_number or public.wa_is_username(v_sender) then v_sender');

-- With no number on the profile, any new code is still a change of WhatsApp account and needs the fresh check.
select pg_temp.patch('public.require_number_change_grant()', 'p.phone_e164 <> new.phone_e164', 'p.phone_e164 is distinct from new.phone_e164');
select pg_temp.patch('public.request_phone_verification(text)', 'if v_phone is null then', 'if v_phone is null or public.wa_is_username(v_phone) then');

create or replace function public.wa_login_owner(p_phone text)
returns uuid language sql stable security definer set search_path = public
as $$
  select case when public.wa_is_username(p_phone)
    then (select v.user_id from public.verified_phones v where v.phone_e164 = p_phone and v.released_at is null limit 1)
    else (select p.id from public.profiles p where p.phone_e164 = p_phone and p.phone_verified_at is not null limit 1) end;
$$;

select pg_temp.patch('public.account_password_context(uuid)',
  'where p.user_id = u.id and p.released_at is null limit 1', 'where p.user_id = u.id and p.released_at is null and not public.wa_is_username(p.phone_e164) limit 1');
select pg_temp.patch('public.phone_verification_status()',
  E'''phone_e164'', v_profile.phone_e164,', E'''phone_e164'', v_profile.phone_e164,\n    ''username_account'', v_profile.phone_verified_at is not null and v_profile.phone_e164 is null,',
  E'''phone_e164'', v_pending.phone_e164,', E'''phone_e164'', case when not public.wa_is_username(v_pending.phone_e164) then v_pending.phone_e164 end,');
select pg_temp.patch('public.inspect_whatsapp_claim_token(text)',
  E'v_masked := left(v_row.phone_e164, 6) || '' ••• '' || right(v_row.phone_e164, 4);',
  E'v_masked := case when public.wa_is_username(v_row.phone_e164) then ''Your WhatsApp account'' else left(v_row.phone_e164, 6) || '' ••• '' || right(v_row.phone_e164, 4) end;');
select pg_temp.patch('public.redeem_whatsapp_claim_token(text)',
  E'''phone_e164'', v_row.phone_e164,', E'''phone_e164'', case when not public.wa_is_username(v_row.phone_e164) then v_row.phone_e164 end,');

select pg_temp.patch('public.admin_release_verified_phone(uuid,text)',
  'right(v_active.phone_e164, 4)', 'public.wa_last4(v_active.phone_e164)');
select pg_temp.patch('public.request_buyer_last4(public.requests)',
  E'right(regexp_replace(coalesce(p.phone_e164, wi.phone_e164, ''''), ''[^0-9]'', '''', ''g''), 4)', 'public.wa_last4(coalesce(p.phone_e164, wi.phone_e164))');
select pg_temp.patch('public.desk_poll_unrecorded(bigint,bigint,uuid,integer)',
  E'right(regexp_replace(coalesce(wi.phone_e164, ''''), ''\\D'', '''', ''g''), 4)', 'public.wa_last4(wi.phone_e164)');
select pg_temp.patch('public.desk_pending_escalation_emails()',
  E'right(regexp_replace(coalesce(wi.phone_e164, ''''), ''\\D'', '''', ''g''), 4)', 'public.wa_last4(wi.phone_e164)');
select pg_temp.patch('public.desk_notify_human_action()',
  E'right(regexp_replace(coalesce(i.phone_e164, ''''), ''\\D'', '''', ''g''), 4)', E'nullif(public.wa_last4(i.phone_e164), ''user'')');
select pg_temp.patch('public.desk_notify_thread_change()',
  E'right(regexp_replace(coalesce(i.phone_e164, ''''), ''\\D'', '''', ''g''), 4)', E'nullif(public.wa_last4(i.phone_e164), ''user'')');
select pg_temp.patch('public.admin_get_user_phone_unrecorded(uuid)',
  'right(vp.phone_e164, 4)', 'public.wa_last4(vp.phone_e164)', 'right(v_active.phone_e164, 4)', 'public.wa_last4(v_active.phone_e164)');
select pg_temp.patch('public.admin_unlink_test_number(uuid,text,text)', 'right(p.phone_e164, 4)', 'public.wa_last4(p.phone_e164)');

-- Before payment a user ID or a named username is a contact detail, as a number or an @handle already is.
select pg_temp.patch('public.mask_contact_text(text)', '  -- Social handles.',
  E'  t := regexp_replace(t, ''\\m[A-Z]{2}\\.(?:ENT\\.)?(?=[A-Za-z0-9]*[0-9])[A-Za-z0-9]{10,128}\\M'', ''[hidden]'', ''g'');\n'
  || E'  t := regexp_replace(t, ''(\\m(?:whats\\s?app|wa)\\s+(?:user\\s?name|handle)\\s*(?:is\\s|:|=)\\s*)@?[A-Za-z0-9._]{3,}'', ''\\1[hidden]'', ''gi'');\n'
  || '  -- Social handles.');

notify pgrst, 'reload schema';
