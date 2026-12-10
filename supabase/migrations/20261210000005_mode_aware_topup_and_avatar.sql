-- Mode-aware credit top-up + reliable avatar signed uploads
-- 1) create_payment_invoice accepts p_mode and stores it in payments.meta
-- 2) request_avatar_upload returns a usable signed_url (or clear error)
-- Down: supabase/rollbacks/20261210000005_mode_aware_topup_and_avatar.down.sql

-- ---------------------------------------------------------------------------
-- 1. create_payment_invoice(purpose, ref_ids, mode)
-- ---------------------------------------------------------------------------
-- Drop prior 2-arg signature first to avoid PostgREST overload ambiguity.
drop function if exists public.create_payment_invoice(text, jsonb);

create or replace function public.create_payment_invoice(
  p_purpose   text,
  p_ref_ids   jsonb default '{}',
  p_mode      text  default 'buyer'
)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  v_uid           uuid := auth.uid();
  v_booking_id    uuid;
  v_insp_id       uuid;
  v_amount        integer;
  v_description   text;
  v_for_label     text;
  v_vendor_id     uuid;
  v_config        jsonb;
  v_expiry_hours  integer;
  v_expires_at    timestamptz;
  v_rates         public.rate_settings;
  v_vat_minor     integer := 0;
  v_net_minor     integer;
  v_gross_minor   integer;
  v_line_items    jsonb;
  v_snapshot      jsonb;
  v_pay_number    text;
  v_payment_id    uuid;
  v_existing_id   uuid;
  v_booking_total integer;
  v_mode          text := coalesce(nullif(trim(p_mode), ''), 'buyer');
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;

  if v_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode: %', v_mode using errcode = '22023';
  end if;

  if p_purpose not in (
    'buyer_starter','vendor_pro','credit_topup',
    'inspection_fee','inspection_balance',
    'service_payment','booking_fee','change_order','staged_fee'
  ) then
    raise exception 'invalid_purpose: %', p_purpose using errcode = '22023';
  end if;

  -- Purpose / mode guardrails
  if p_purpose = 'buyer_starter' and v_mode <> 'buyer' then
    raise exception 'invalid_mode_for_purpose' using errcode = '22023';
  end if;
  if p_purpose = 'vendor_pro' and v_mode <> 'vendor' then
    raise exception 'invalid_mode_for_purpose' using errcode = '22023';
  end if;

  v_config       := public.purpose_config(p_purpose);
  v_expiry_hours := coalesce((v_config->>'expiry_hours')::integer, 24);

  if p_purpose in ('service_payment','inspection_balance','change_order') then
    begin
      select (value #>> '{}')::integer into v_expiry_hours
        from public.app_settings where key = 'payment.service_payment_expiry_hours';
    exception when others then null; end;
  else
    begin
      select (value #>> '{}')::integer into v_expiry_hours
        from public.app_settings where key = 'payment.invoice_expiry_hours';
    exception when others then null; end;
  end if;

  v_expires_at := timezone('utc', now()) + (v_expiry_hours || ' hours')::interval;
  v_rates      := public.get_active_rate_settings();

  if p_purpose = 'buyer_starter' then
    begin
      select (value #>> '{}')::integer into v_amount
        from public.app_settings where key = 'buyer_starter_price_minor';
    exception when others then v_amount := null; end;
    v_amount      := coalesce(v_amount, 300000);
    v_description := 'Buyer Starter pass, 30 days';
    v_for_label   := 'Buyer Starter — 30 days of expanded access';

  elsif p_purpose = 'vendor_pro' then
    begin
      select (value #>> '{}')::integer into v_amount
        from public.app_settings where key = 'vendor_pro_price_minor';
    exception when others then v_amount := null; end;
    v_amount      := coalesce(v_amount, 500000);
    v_description := 'Vendor Pro subscription';
    v_for_label   := 'Vendor Pro — full access and lead priority';

  elsif p_purpose = 'credit_topup' then
    begin
      select (value #>> '{}')::integer into v_amount
        from public.app_settings where key = 'credit_pack_minor';
    exception when others then v_amount := null; end;
    v_amount      := coalesce(v_amount, 100000);
    v_description := case when v_mode = 'vendor' then 'Vendor credit top-up' else 'Credit top-up' end;
    v_for_label   := case
      when v_mode = 'vendor' then 'Credit top-up — added to your vendor wallet'
      else 'Credit top-up — added to your AskAlert wallet'
    end;

  elsif p_purpose in ('inspection_fee', 'inspection_balance') then
    v_insp_id := (p_ref_ids->>'inspection_booking_id')::uuid;
    if v_insp_id is null then
      raise exception 'ref_ids.inspection_booking_id required for %', p_purpose
        using errcode = '22023';
    end if;
    if p_purpose = 'inspection_fee' then
      select ib.fee_minor, ib.vendor_profile_id
        into v_amount, v_vendor_id
        from public.inspection_bookings ib
        join public.bookings b on b.id = ib.booking_id
       where ib.id = v_insp_id
         and b.buyer_user_id = v_uid;
      if not found then
        raise exception 'inspection_not_found_or_forbidden' using errcode = '42501';
      end if;
      v_description := 'Inspection visit fee';
      v_for_label   := 'Inspection fee — visit and diagnosis';
    else
      select ib.vendor_profile_id, b.total_minor
        into v_vendor_id, v_booking_total
        from public.inspection_bookings ib
        join public.bookings b on b.id = ib.booking_id
       where ib.id = v_insp_id
         and b.buyer_user_id = v_uid;
      if not found then
        raise exception 'inspection_not_found_or_forbidden' using errcode = '42501';
      end if;
      select coalesce(v_booking_total - sum(p.amount_minor), v_booking_total)
        into v_amount
        from public.payments p
       where p.inspection_booking_id = v_insp_id
         and p.purpose = 'inspection_fee'
         and p.status = 'paid';
      v_amount      := greatest(v_amount, 0);
      v_description := 'Job completion balance';
      v_for_label   := 'Job completion — balance payment';
    end if;

  elsif p_purpose in ('service_payment', 'booking_fee', 'change_order') then
    v_booking_id := (p_ref_ids->>'booking_id')::uuid;
    if v_booking_id is null then
      raise exception 'ref_ids.booking_id required for %', p_purpose
        using errcode = '22023';
    end if;
    select b.total_minor, b.vendor_profile_id
      into v_amount, v_vendor_id
      from public.bookings b
     where b.id = v_booking_id
       and b.buyer_user_id = v_uid;
    if not found then
      raise exception 'booking_not_found_or_forbidden' using errcode = '42501';
    end if;
    v_description := v_config->>'label';
    v_for_label   := v_description || ' — ' || p_purpose;

  elsif p_purpose = 'staged_fee' then
    raise exception 'staged_fee_not_user_initiated' using errcode = '22023';
  end if;

  if v_amount is null or v_amount <= 0 then
    raise exception 'invalid_amount: computed amount is zero or null for purpose %', p_purpose
      using errcode = '22023';
  end if;

  if v_rates.vat_enabled and p_purpose in ('buyer_starter','vendor_pro','credit_topup') then
    if v_rates.prices_include_vat then
      v_net_minor   := floor(v_amount::numeric / (1 + v_rates.vat_pct / 100) + 0.5)::integer;
      v_vat_minor   := v_amount - v_net_minor;
      v_gross_minor := v_amount;
    else
      v_vat_minor   := floor(v_amount::numeric * v_rates.vat_pct / 100 + 0.5)::integer;
      v_net_minor   := v_amount;
      v_gross_minor := v_amount + v_vat_minor;
    end if;
  else
    v_net_minor   := v_amount;
    v_vat_minor   := 0;
    v_gross_minor := v_amount;
  end if;

  v_line_items := jsonb_build_array(
    jsonb_build_object(
      'label',       v_description,
      'unit_minor',  v_amount,
      'quantity',    1,
      'total_minor', v_amount
    )
  );

  v_snapshot := jsonb_build_object(
    'purpose',          p_purpose,
    'mode',             v_mode,
    'line_items',       v_line_items,
    'subtotal_minor',   v_amount,
    'discount_minor',   0,
    'vat_enabled',      v_rates.vat_enabled,
    'vat_pct',          v_rates.vat_pct,
    'vat_inclusive',    v_rates.prices_include_vat,
    'vat_minor',        v_vat_minor,
    'net_minor',        v_net_minor,
    'staged_fee_minor', 0,
    'total_minor',      v_gross_minor,
    'currency',         'NGN',
    'rates_id',         v_rates.id,
    'for_label',        v_for_label,
    'billed_to_label',  'Your AskAlert account',
    'computed_at',      timezone('utc', now())
  );

  if p_purpose in ('buyer_starter','vendor_pro','credit_topup') then
    update public.payments set
      status        = 'cancelled',
      cancelled_at  = timezone('utc', now()),
      superseded_by = null
     where buyer_user_id = v_uid
       and purpose       = p_purpose
       and status        in ('pending_payment', 'pending')
       and coalesce(meta->>'mode', 'buyer') = v_mode
       and id != coalesce(v_payment_id, '00000000-0000-0000-0000-000000000000'::uuid);
  elsif p_purpose in ('inspection_fee','inspection_balance') then
    update public.payments set
      status        = 'cancelled',
      cancelled_at  = timezone('utc', now())
     where buyer_user_id          = v_uid
       and inspection_booking_id  = v_insp_id
       and purpose                = p_purpose
       and status                 in ('pending_payment', 'pending');
  elsif p_purpose in ('service_payment','booking_fee','change_order') then
    update public.payments set
      status        = 'cancelled',
      cancelled_at  = timezone('utc', now())
     where buyer_user_id = v_uid
       and booking_id    = v_booking_id
       and purpose       = p_purpose
       and status        in ('pending_payment', 'pending');
  end if;

  v_pay_number := public.get_next_pay_number();

  insert into public.payments (
    buyer_user_id, vendor_profile_id, provider, purpose,
    amount_minor, currency, status, description,
    pay_number, breakdown_snapshot, expires_at,
    net_minor, gross_minor, vat_minor,
    booking_id, inspection_booking_id,
    meta, rates_snapshot
  ) values (
    v_uid,
    v_vendor_id,
    'flutterwave',
    p_purpose,
    v_gross_minor,
    'NGN',
    'pending_payment',
    v_description,
    v_pay_number,
    v_snapshot,
    v_expires_at,
    v_net_minor,
    v_gross_minor,
    v_vat_minor,
    v_booking_id,
    v_insp_id,
    jsonb_build_object(
      'ref_ids', p_ref_ids,
      'purpose', p_purpose,
      'mode',    v_mode
    ),
    row_to_json(v_rates)::jsonb
  )
  returning id into v_payment_id;

  return jsonb_build_object(
    'payment_id',    v_payment_id,
    'pay_number',    v_pay_number,
    'total_minor',   v_gross_minor,
    'currency',      'NGN',
    'expires_at',    v_expires_at,
    'status',        'pending_payment',
    'mode',          v_mode,
    'breakdown',     v_snapshot
  );
end;
$$;

revoke all on function public.create_payment_invoice(text, jsonb, text) from public, anon, authenticated;
grant execute on function public.create_payment_invoice(text, jsonb, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. request_avatar_upload — stop swallowing storage errors; return token form
--    that clients can also rebuild via Storage API.
-- ---------------------------------------------------------------------------
create or replace function public.request_avatar_upload(
  p_mode text
)
returns jsonb
language plpgsql
security definer
set search_path = public, storage, extensions
as $$
declare
  v_user_id    uuid;
  v_count      integer;
  v_path       text;
  v_avatar_id  uuid;
  v_signed_url text;
  v_token      text;
  v_expires_in integer := 300;
  v_err        text;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'not_signed_in' using errcode = '28000';
  end if;

  if p_mode not in ('buyer', 'vendor') then
    raise exception 'invalid_mode' using errcode = '22000';
  end if;

  select count(*) into v_count
  from public.profile_avatars
  where user_id = v_user_id
    and mode = p_mode
    and created_at > now() - interval '24 hours';

  if v_count >= 3 then
    raise exception 'rate_limit_exceeded' using errcode = '55P03';
  end if;

  v_avatar_id := gen_random_uuid();
  v_path := p_mode || '/' || v_user_id::text || '/' || v_avatar_id::text || '.webp';

  insert into public.profile_avatars (id, user_id, mode, storage_path, status)
  values (v_avatar_id, v_user_id, p_mode, v_path, 'pending_upload');

  begin
    select r.signed_url, r.token
      into v_signed_url, v_token
      from storage.create_signed_upload_url('avatars-pending', v_path) as r(signed_url text, token text);
  exception
    when undefined_function then
      v_signed_url := null;
      v_token := null;
      v_err := 'signed_upload_fn_missing';
    when others then
      v_signed_url := null;
      v_token := null;
      v_err := SQLERRM;
  end;

  -- Relative Storage URLs need the project origin; leave as-is when already absolute.
  if v_signed_url is not null and left(v_signed_url, 1) = '/' then
    v_signed_url := rtrim(current_setting('app.settings.supabase_url', true), '/')
                    || '/storage/v1' || v_signed_url;
    if v_signed_url not like 'http%' then
      -- setting missing — client will rebuild via Storage API using path/token
      v_signed_url := null;
    end if;
  end if;

  return jsonb_build_object(
    'avatar_id',    v_avatar_id,
    'storage_path', v_path,
    'signed_url',   v_signed_url,
    'token',        v_token,
    'expires_in',   v_expires_in,
    'error',        v_err
  );
end;
$$;

revoke all on function public.request_avatar_upload(text) from public, anon;
grant execute on function public.request_avatar_upload(text) to authenticated;

-- Tighten pending upload policy: path must be under the caller's uid folder.
drop policy if exists "avatar_pending_upload" on storage.objects;
create policy "avatar_pending_upload"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatars-pending'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

-- ---------------------------------------------------------------------------
-- 3. notify() (8-arg): rewrite /app/ deep links to /vendor/ when mode is
--    vendor so in-app notification URLs are recognizably mode-separated.
--    Never recreate the 6-arg overload — it conflicts with the 8-arg form.
-- ---------------------------------------------------------------------------
drop function if exists public.notify(text, text, text, jsonb, text, text);

create or replace function public.notify(
  p_user_id    text,
  p_mode       text,
  p_event_key  text,
  p_params     jsonb  default '{}'::jsonb,
  p_deep_link  text   default null,
  p_dedupe_key text   default null,
  p_id         text   default null,
  p_tx_ref     text   default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tmpl   public.notification_templates%rowtype;
  v_title  text;
  v_body   text;
  v_url    text;
  v_id     uuid;
  v_key    text;
  v_val    text;
  v_mode   text;
  v_secret text;
begin
  v_mode := coalesce(nullif(trim(p_mode), ''), 'buyer');

  if p_dedupe_key is not null then
    select id into v_id
      from public.notifications
     where dedupe_key = p_dedupe_key
     limit 1;
    if found then
      return v_id;
    end if;
  end if;

  select * into v_tmpl
    from public.notification_templates
   where event_key = p_event_key;

  if not found then
    raise exception 'notify: unknown event_key "%"', p_event_key using errcode = '22023';
  end if;

  v_title := v_tmpl.title_tmpl;
  v_body  := v_tmpl.body_tmpl;

  v_title := replace(v_title, '{{mode}}', v_mode);
  v_body  := replace(v_body,  '{{mode}}', v_mode);

  for v_key, v_val in
    select key, value from jsonb_each_text(coalesce(p_params, '{}'::jsonb))
  loop
    v_title := replace(v_title, '{{' || v_key || '}}', coalesce(v_val, ''));
    v_body  := replace(v_body,  '{{' || v_key || '}}', coalesce(v_val, ''));
  end loop;

  if p_deep_link is not null then
    v_url := p_deep_link;
  elsif v_tmpl.deep_link = 'mode:plan' then
    v_url := case when v_mode = 'vendor' then '/vendor/plan/' else '/app/plan/' end;
  elsif v_tmpl.deep_link = 'mode:credits' then
    v_url := case when v_mode = 'vendor' then '/vendor/credits/' else '/app/credits/' end;
  elsif v_tmpl.deep_link = 'mode:help' then
    v_url := case when v_mode = 'vendor' then '/vendor/help/' else '/app/help/' end;
  elsif v_tmpl.deep_link is not null and v_tmpl.deep_link not like 'mode:%' then
    v_url := v_tmpl.deep_link;
  else
    v_url := public.resolve_deep_link(p_event_key, v_mode, p_id, p_tx_ref);
  end if;

  -- Recognisable mode paths: vendor notifications never keep /app/* URLs.
  if v_mode = 'vendor' then
    if v_url is null or v_url = '' then
      v_url := '/vendor/';
    elsif v_url like '/app/%' then
      v_url := '/vendor/' || substr(v_url, length('/app/') + 1);
    elsif v_url = '/app' then
      v_url := '/vendor/';
    end if;
  elsif v_url is null or v_url = '' then
    v_url := '/app/';
  end if;

  insert into public.notifications
    (user_id, event_type, title, body, url, data, mode, dedupe_key)
  values
    (p_user_id, p_event_key, v_title, v_body, v_url,
     coalesce(p_params, '{}'::jsonb) || jsonb_build_object('mode', v_mode),
     v_mode,
     p_dedupe_key)
  returning id into v_id;

  if v_tmpl.channels ? 'push' then
    begin
      v_secret := current_setting('app.cron_secret', true);
      perform pg_net.http_post(
        url     := rtrim(current_setting('app.supabase_url', true), '/') || '/functions/v1/send-push',
        headers := jsonb_build_object(
          'content-type',           'application/json',
          'x-askalert-cron-secret', coalesce(v_secret, '')
        ),
        body    := jsonb_build_object('notificationId', v_id, 'mode', v_mode)
      );
    exception when others then
      null;
    end;
  end if;

  return v_id;
end;
$$;

revoke all on function public.notify(text, text, text, jsonb, text, text, text, text) from public, anon;
grant execute on function public.notify(text, text, text, jsonb, text, text, text, text) to service_role, authenticated;
