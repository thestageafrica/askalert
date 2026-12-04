-- Prompt 78: First contact on WhatsApp — identity states, free-request allowance,
-- single-use claim tokens, vendor intake drafts, outbound metering, and configurable texts.

-- ---------------------------------------------------------------------------
-- 1. Extend whatsapp_identities with state, free allowance counter, and referral attribution
-- ---------------------------------------------------------------------------
alter table public.whatsapp_identities
  add column if not exists identity_state text not null default 'prospect'
    check (identity_state in ('prospect', 'buyer_capture', 'vendor_intake', 'linked', 'blocked')),
  add column if not exists free_requests_used integer not null default 0
    check (free_requests_used >= 0),
  add column if not exists referral_credits integer not null default 0
    check (referral_credits >= 0),
  add column if not exists referral_code_attributed text,
  add column if not exists referral_attributed_at timestamptz;

update public.whatsapp_identities
   set identity_state = case
     when blocked then 'blocked'
     when user_id is not null then 'linked'
     else identity_state
   end
 where identity_state = 'prospect'
   and (blocked or user_id is not null);

create index if not exists whatsapp_identities_state_idx
  on public.whatsapp_identities (identity_state);

-- ---------------------------------------------------------------------------
-- 2. vendor_intake_drafts (lightweight WhatsApp vendor pre-onboarding)
-- ---------------------------------------------------------------------------
create table if not exists public.vendor_intake_drafts (
  id uuid primary key default gen_random_uuid(),
  whatsapp_identity_id uuid not null references public.whatsapp_identities (id) on delete cascade,
  phone_e164 text not null,
  category_slug text,
  state_slug text,
  area_slug text,
  business_name text,
  step text not null default 'category'
    check (step in ('category', 'state', 'area', 'business_name', 'completed')),
  claimed_by_user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists vendor_intake_drafts_identity_idx
  on public.vendor_intake_drafts (whatsapp_identity_id, created_at desc);

drop trigger if exists vendor_intake_drafts_set_updated_at on public.vendor_intake_drafts;
create trigger vendor_intake_drafts_set_updated_at
before update on public.vendor_intake_drafts
for each row execute function public.set_updated_at();

alter table public.vendor_intake_drafts enable row level security;

drop policy if exists vendor_intake_drafts_own_read on public.vendor_intake_drafts;
create policy vendor_intake_drafts_own_read on public.vendor_intake_drafts
  for select to authenticated
  using (claimed_by_user_id = auth.uid());

grant select, insert, update, delete on table public.vendor_intake_drafts to service_role;
grant select on table public.vendor_intake_drafts to authenticated;

-- ---------------------------------------------------------------------------
-- 3. whatsapp_claim_tokens (single-use 24h claim links)
-- ---------------------------------------------------------------------------
create table if not exists public.whatsapp_claim_tokens (
  id uuid primary key default gen_random_uuid(),
  whatsapp_identity_id uuid not null references public.whatsapp_identities (id) on delete cascade,
  phone_e164 text not null,
  token_hash text not null unique,
  purpose text not null default 'buyer_claim'
    check (purpose in ('buyer_claim', 'vendor_onboarding')),
  vendor_draft_id uuid references public.vendor_intake_drafts (id) on delete set null,
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by_user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists whatsapp_claim_tokens_identity_idx
  on public.whatsapp_claim_tokens (whatsapp_identity_id, created_at desc);

alter table public.whatsapp_claim_tokens enable row level security;
grant select, insert, update, delete on table public.whatsapp_claim_tokens to service_role;

-- ---------------------------------------------------------------------------
-- 4. whatsapp_usage_events (outbound message metering)
-- ---------------------------------------------------------------------------
create table if not exists public.whatsapp_usage_events (
  id uuid primary key default gen_random_uuid(),
  whatsapp_identity_id uuid not null references public.whatsapp_identities (id) on delete cascade,
  thread_id uuid,
  outbox_id uuid,
  message_kind text not null default 'text',
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists whatsapp_usage_events_created_idx
  on public.whatsapp_usage_events (created_at desc);

alter table public.whatsapp_usage_events enable row level security;
grant select, insert, update, delete on table public.whatsapp_usage_events to service_role;

-- ---------------------------------------------------------------------------
-- 5. Seed configurable allowance and message texts in app_settings
-- ---------------------------------------------------------------------------
insert into public.app_settings (key, value)
values (
  'whatsapp.new_user_free_requests',
  jsonb_build_object('allowance', 1)
)
on conflict (key) do nothing;

insert into public.app_settings (key, value)
values (
  'whatsapp.first_contact_texts',
  jsonb_build_object(
    'welcome_body',
    'Welcome to AskAlert. I am AskAlert''s AI assistant. Tell me what you need and I will find trusted vendors and gather quotes for you.',
    'welcome_footer',
    'Terms: {{site_url}}/terms • Privacy: {{site_url}}/privacy',
    'returning_menu_body',
    'Welcome back to AskAlert. How can I help today?',
    'link_out_body',
    'You have used your free WhatsApp request allowance. Sign in on AskAlert or start the Starter plan to continue on WhatsApp: {{site_url}}/app',
    'claim_offer_body',
    'Create your AskAlert account to track quotes and keep your number verified: {{claim_url}}',
    'vendor_intro_body',
    'Great! Let us get your vendor draft started. Which service category fits your business best?',
    'vendor_complete_body',
    'Your vendor draft is saved. Finish your documents and face check on the web (approval is reviewed by our team): {{claim_url}}',
    'status_empty_body',
    'You have no open requests right now. Tap New request or tell me what you need.',
    'unrelated_fallback_body',
    'I help match you with trusted local vendors in Lagos. Tap a button below or tell me what service you need.'
  )
)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 6. RPC: create_whatsapp_claim_token (service_role only)
-- ---------------------------------------------------------------------------
create or replace function public.create_whatsapp_claim_token(
  p_identity_id uuid,
  p_purpose text default 'buyer_claim',
  p_vendor_draft_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_identity record;
  v_raw_token text;
  v_hash text;
  v_expires timestamptz := timezone('utc', now()) + interval '24 hours';
  v_id uuid;
begin
  if p_purpose not in ('buyer_claim', 'vendor_onboarding') then
    raise exception 'invalid_claim_purpose';
  end if;

  select id, phone_e164
    into v_identity
    from public.whatsapp_identities
   where id = p_identity_id;

  if not found then
    raise exception 'identity_not_found';
  end if;

  v_raw_token := encode(extensions.gen_random_bytes(24), 'hex');
  v_hash := encode(extensions.digest(v_raw_token, 'sha256'), 'hex');

  insert into public.whatsapp_claim_tokens (
    whatsapp_identity_id,
    phone_e164,
    token_hash,
    purpose,
    vendor_draft_id,
    expires_at
  )
  values (
    v_identity.id,
    v_identity.phone_e164,
    v_hash,
    p_purpose,
    p_vendor_draft_id,
    v_expires
  )
  returning id into v_id;

  return jsonb_build_object(
    'id', v_id,
    'token', v_raw_token,
    'purpose', p_purpose,
    'expires_at', v_expires
  );
end;
$$;

revoke all on function public.create_whatsapp_claim_token(uuid, text, uuid) from public;
grant execute on function public.create_whatsapp_claim_token(uuid, text, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 7. RPC: inspect_whatsapp_claim_token (anon + authenticated, non-enumerating)
-- ---------------------------------------------------------------------------
create or replace function public.inspect_whatsapp_claim_token(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
  v_row record;
  v_taken_by uuid;
  v_draft_json jsonb := null;
  v_masked text;
begin
  if p_token is null or length(trim(p_token)) < 16 then
    return jsonb_build_object('valid', false, 'status', 'not_found');
  end if;

  v_hash := encode(extensions.digest(trim(p_token), 'sha256'), 'hex');

  select *
    into v_row
    from public.whatsapp_claim_tokens
   where token_hash = v_hash;

  if not found then
    return jsonb_build_object('valid', false, 'status', 'not_found');
  end if;

  if v_row.used_at is not null then
    return jsonb_build_object('valid', false, 'status', 'used', 'purpose', v_row.purpose);
  end if;

  if v_row.expires_at <= timezone('utc', now()) then
    return jsonb_build_object('valid', false, 'status', 'expired', 'purpose', v_row.purpose);
  end if;

  select user_id
    into v_taken_by
    from public.verified_phones
   where phone_e164 = v_row.phone_e164
     and released_at is null
   limit 1;

  if v_taken_by is not null and (auth.uid() is null or v_taken_by <> auth.uid()) then
    return jsonb_build_object('valid', false, 'status', 'phone_taken', 'purpose', v_row.purpose);
  end if;

  v_masked := left(v_row.phone_e164, 6) || ' ••• ' || right(v_row.phone_e164, 4);

  if v_row.vendor_draft_id is not null then
    select jsonb_build_object(
      'category_slug', category_slug,
      'state_slug', state_slug,
      'area_slug', area_slug,
      'business_name', business_name
    )
      into v_draft_json
      from public.vendor_intake_drafts
     where id = v_row.vendor_draft_id;
  end if;

  return jsonb_build_object(
    'valid', true,
    'status', 'valid',
    'purpose', v_row.purpose,
    'masked_phone', v_masked,
    'expires_at', v_row.expires_at,
    'vendor_draft', v_draft_json
  );
end;
$$;

revoke all on function public.inspect_whatsapp_claim_token(text) from public;
grant execute on function public.inspect_whatsapp_claim_token(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. RPC: redeem_whatsapp_claim_token (authenticated only)
-- ---------------------------------------------------------------------------
create or replace function public.redeem_whatsapp_claim_token(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_hash text;
  v_row record;
  v_taken_by uuid;
  v_other record;
  v_merged_requests integer := 0;
  v_draft_json jsonb := null;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  if p_token is null or length(trim(p_token)) < 16 then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  v_hash := encode(extensions.digest(trim(p_token), 'sha256'), 'hex');

  select *
    into v_row
    from public.whatsapp_claim_tokens
   where token_hash = v_hash
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if v_row.used_at is not null then
    return jsonb_build_object('ok', false, 'error', 'used');
  end if;

  if v_row.expires_at <= timezone('utc', now()) then
    return jsonb_build_object('ok', false, 'error', 'expired');
  end if;

  -- Enforce Prompt 77 one-number-one-account gate.
  select user_id
    into v_taken_by
    from public.verified_phones
   where phone_e164 = v_row.phone_e164
     and released_at is null
   limit 1;

  if v_taken_by is not null and v_taken_by <> v_uid then
    return jsonb_build_object('ok', false, 'error', 'already_verified_elsewhere');
  end if;

  -- Release any previous active verified number on this user if switching.
  update public.verified_phones
     set released_at = timezone('utc', now()),
         release_reason = 'replaced_by_claim_link'
   where user_id = v_uid
     and phone_e164 <> v_row.phone_e164
     and released_at is null;

  -- Record verified phone (or refresh if already active for this user).
  if v_taken_by is null then
    insert into public.verified_phones (phone_e164, user_id, method)
    values (v_row.phone_e164, v_uid, 'whatsapp_signup');
  else
    update public.verified_phones
       set last_confirmed_at = timezone('utc', now())
     where user_id = v_uid
       and phone_e164 = v_row.phone_e164
       and released_at is null;
  end if;

  -- Clear any unverified copies of this phone on other accounts and notify them.
  for v_other in
    select id
      from public.profiles
     where phone_e164 = v_row.phone_e164
       and phone_verified_at is null
       and id <> v_uid
  loop
    update public.profiles
       set phone_e164 = null
     where id = v_other.id;

    if to_regclass('public.notifications') is not null then
      insert into public.notifications (user_id, event_type, title, body, url)
      values (
        v_other.id::text,
        'phone_released',
        'Your unverified WhatsApp number was cleared',
        'That number was verified on another AskAlert account. Add your own WhatsApp number in Account settings.',
        '/app/account/'
      );
    end if;
  end loop;

  -- Update caller's profile.
  update public.profiles
     set phone_e164 = v_row.phone_e164,
         phone_verified_at = timezone('utc', now())
   where id = v_uid;

  -- Link whatsapp_identities and mark state = linked.
  update public.whatsapp_identities
     set user_id = v_uid,
         identity_state = 'linked'
   where id = v_row.whatsapp_identity_id;

  -- Merge WhatsApp-only buyer requests without duplicates.
  if to_regclass('public.requests') is not null then
    update public.requests
       set buyer_user_id = v_uid
     where whatsapp_identity_id = v_row.whatsapp_identity_id
       and buyer_user_id is null;
    get diagnostics v_merged_requests = row_count;
  end if;

  -- Mark token consumed.
  update public.whatsapp_claim_tokens
     set used_at = timezone('utc', now()),
         used_by_user_id = v_uid
   where id = v_row.id;

  -- Claim vendor intake draft if present.
  if v_row.vendor_draft_id is not null then
    update public.vendor_intake_drafts
       set claimed_by_user_id = v_uid
     where id = v_row.vendor_draft_id
     returning jsonb_build_object(
       'category_slug', category_slug,
       'state_slug', state_slug,
       'area_slug', area_slug,
       'business_name', business_name
     )
       into v_draft_json;
  end if;

  return jsonb_build_object(
    'ok', true,
    'purpose', v_row.purpose,
    'phone_e164', v_row.phone_e164,
    'merged_requests', v_merged_requests,
    'vendor_draft', v_draft_json
  );
end;
$$;

revoke all on function public.redeem_whatsapp_claim_token(text) from public;
grant execute on function public.redeem_whatsapp_claim_token(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Admin settings RPCs for WhatsApp first-contact allowance & message texts
-- ---------------------------------------------------------------------------
create or replace function public.get_whatsapp_first_contact_settings()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allowance integer := 1;
  v_texts jsonb := '{}'::jsonb;
begin
  select coalesce((value ->> 'allowance')::integer, 1)
    into v_allowance
    from public.app_settings
   where key = 'whatsapp.new_user_free_requests';

  select coalesce(value, '{}'::jsonb)
    into v_texts
    from public.app_settings
   where key = 'whatsapp.first_contact_texts';

  return jsonb_build_object(
    'allowance', v_allowance,
    'texts', v_texts
  );
end;
$$;

revoke all on function public.get_whatsapp_first_contact_settings() from public;
grant execute on function public.get_whatsapp_first_contact_settings() to authenticated, service_role;

create or replace function public.set_whatsapp_first_contact_settings(
  p_allowance integer,
  p_texts jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then
    raise exception 'not_signed_in';
  end if;

  select role into v_role
    from public.user_roles
   where user_id = v_uid
     and role in ('admin_super', 'admin_operations')
   limit 1;

  if v_role is null then
    raise exception 'forbidden_admin_only';
  end if;

  if p_allowance is null or p_allowance < 0 or p_allowance > 20 then
    raise exception 'invalid_allowance';
  end if;

  insert into public.app_settings (key, value)
  values ('whatsapp.new_user_free_requests', jsonb_build_object('allowance', p_allowance))
  on conflict (key) do update set value = excluded.value;

  if p_texts is not null and jsonb_typeof(p_texts) = 'object' then
    insert into public.app_settings (key, value)
    values ('whatsapp.first_contact_texts', p_texts)
    on conflict (key) do update set value = public.app_settings.value || excluded.value;
  end if;

  if to_regclass('public.audit_log') is not null then
    insert into public.audit_log (actor, action, table_name, record_id, payload)
    values (
      v_uid::text,
      'whatsapp_first_contact_settings_updated',
      'app_settings',
      null,
      jsonb_build_object('allowance', p_allowance, 'texts_updated', p_texts is not null)
    );
  end if;

  return public.get_whatsapp_first_contact_settings();
end;
$$;

revoke all on function public.set_whatsapp_first_contact_settings(integer, jsonb) from public;
grant execute on function public.set_whatsapp_first_contact_settings(integer, jsonb) to authenticated;
