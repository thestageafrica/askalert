-- Rolls back 550. Whose Export product is whose is lost, and a product hidden for want of a plan would show again, so take vendors' products off show first.
drop trigger club_products_export_plan on public.club_products;
CREATE OR REPLACE FUNCTION public.admin_export_interest(p_page integer DEFAULT 1, p_export boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_all boolean := coalesce(p_export, false); v_size integer; v_skip integer; v_total integer; v_rows jsonb;
begin
  if auth.uid() is null or not public.staff_has_permission('view_export_interest') then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  v_size := case when v_all then public.usage_setting('club_export_rows', 2000) else 25 end;
  v_skip := case when v_all then 0 else (greatest(coalesce(p_page, 1), 1) - 1) * v_size end;
  select count(*) into v_total from public.club_export_interest;
  select coalesce(jsonb_agg(x.r order by x.at desc, x.user_id, x.role), '[]'::jsonb) into v_rows from (
    select i.consented_at as at, i.user_id, i.role, jsonb_build_object('user_id', i.user_id, 'role', i.role, 'categories', i.categories, 'volume_band', i.volume_band, 'state', i.state,
        'business_name', i.business_name, 'consented_at', i.consented_at, 'vendor_id', v.id,
        'name', coalesce(nullif(btrim(v.business_name), ''), nullif(btrim(v.display_name), ''), nullif(btrim(p.display_name), '')),
        'phone', p.phone_e164, 'email', u.email, 'told_at', n.sent_at) as r
      from public.club_export_interest i
      left join public.vendor_profiles v on v.user_id = i.user_id
      left join public.profiles p on p.id = i.user_id
      left join auth.users u on u.id = i.user_id
      left join public.club_export_notices n on n.user_id = i.user_id
     order by i.consented_at desc, i.user_id, i.role limit v_size offset v_skip) x;
  -- Every look, not one in ten minutes: the list has phone numbers and emails. The record says who and how many, never whom.
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, case when v_all then 'export_interest_downloaded' else 'export_interest_opened' end, 'club_export_interest', null,
          jsonb_build_object('rows', jsonb_array_length(v_rows), 'page', case when v_all then null else greatest(coalesce(p_page, 1), 1) end));
  return jsonb_build_object('total', v_total, 'page_size', v_size, 'rows', v_rows);
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_can_see(p club_products, b club_batches, p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.published and (not p.demo or exists (select 1 from public.club_testers where user_id = p_user))
     and (b.id is null or (b.state <> 'DRAFT' and not b.hidden) or exists (select 1 from public.club_orders where batch_id = b.id and user_id = p_user and status <> 'released'));
$function$;

CREATE OR REPLACE FUNCTION public.club_join(p_side text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := public.club_caller(p_side); v_fee integer;
begin
  if public.feature_on('club_whatsapp_join') then raise exception 'join_by_code' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('club_join:' || v_uid::text || p_side));
  if exists (select 1 from public.club_members where user_id = v_uid and side = p_side) then
    return jsonb_build_object('ok', true, 'charged_minor', 0);
  end if;
  select join_fee_minor into v_fee from public.club_settings where side = p_side;
  if v_fee > 0 then
    if coalesce((select balance_minor from public.credit_wallets where user_id = v_uid and mode = public.club_mode(p_side)), 0) < v_fee then
      raise exception 'insufficient_credits' using errcode = '22023';
    end if;
    perform public.credit_ledger_apply(v_uid, public.club_mode(p_side), 'spend', v_fee, 'Ivy Club joining fee',
      'club_join:' || v_uid::text || ':' || p_side, v_uid, jsonb_build_object('action', 'club_join'));
  end if;
  insert into public.club_members (user_id, side, fee_minor) values (v_uid, p_side, v_fee);
  perform public.club_tell(v_uid, p_side, 'Welcome to Ivy Club', case when v_fee > 0 then 'You joined. The joining fee was taken from your credit.' else 'You joined.' end,
    'club.joined:' || v_uid::text || ':' || p_side);
  return jsonb_build_object('ok', true, 'charged_minor', v_fee);
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_join_code_start(p_side text, p_consent text, p_device text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_uid uuid := public.club_caller(p_side); v_code text := ''; v_bytes bytea; v_id uuid; v_expires timestamptz;
  v_device text := encode(extensions.digest(coalesce(p_device, ''), 'sha256'), 'hex');
  v_since timestamptz := timezone('utc', now()) - interval '1 hour';
begin
  if not public.feature_on('club_whatsapp_join') then raise exception 'join_in_app' using errcode = '22023'; end if;
  if p_consent is distinct from 'club_group_v1' then raise exception 'consent_required' using errcode = '22023'; end if;
  if length(coalesce(p_device, '')) not between 8 and 100 then raise exception 'device_required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('club_join:' || v_uid::text || p_side));
  if exists (select 1 from public.club_members where user_id = v_uid and side = p_side) then
    raise exception 'already_joined' using errcode = '22023';
  end if;
  if (select count(*) from public.club_join_codes where user_id = v_uid and created_at > v_since) >= public.usage_setting('club_codes_account_hour', 5)
     or (select count(*) from public.club_join_codes where device_hash = v_device and created_at > v_since) >= public.usage_setting('club_codes_device_hour', 10) then
    raise exception 'rate_limited' using errcode = '22023';
  end if;
  update public.club_join_codes set status = 'cancelled' where user_id = v_uid and side = p_side and status = 'pending';
  v_bytes := extensions.gen_random_bytes(8);
  for i in 0..7 loop
    v_code := v_code || substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  v_expires := timezone('utc', now()) + make_interval(mins => public.usage_setting('club_code_minutes', 15));
  insert into public.club_join_codes (user_id, side, code_hash, device_hash, consent_version, expires_at)
  values (v_uid, p_side, encode(extensions.digest(v_code, 'sha256'), 'hex'), v_device, p_consent, v_expires) returning id into v_id;
  return jsonb_build_object('code', 'IC-' || v_code, 'expires_at', v_expires);
end;
$function$;

CREATE OR REPLACE FUNCTION public.club_join_from_whatsapp(p_phone text, p_code text, p_wamid text, p_identity uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  c public.club_join_codes; v_phone text := public.normalize_phone_e164(p_phone); v_temp text; v_link jsonb; v_identity uuid := p_identity;
  v_now timestamptz := timezone('utc', now());
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'not_authorised' using errcode = '42501'; end if;
  if v_phone is null then return jsonb_build_object('outcome', 'not_found'); end if;
  if exists (select 1 from public.club_join_codes where used_wamid = p_wamid) then return jsonb_build_object('outcome', 'already_processed'); end if;
  if (select count(*) from public.phone_verify_attempts where sender_phone_e164 = v_phone and created_at >= v_now - interval '1 hour') >= 10 then
    return jsonb_build_object('outcome', 'rate_limited');
  end if;
  select * into c from public.club_join_codes
   where code_hash = encode(extensions.digest(regexp_replace(upper(btrim(coalesce(p_code, ''))), '^IC-', ''), 'sha256'), 'hex') for update;
  if c.id is null or c.status <> 'pending' or c.expires_at <= v_now then
    if c.status = 'pending' then update public.club_join_codes set status = 'expired' where id = c.id; end if;
    insert into public.phone_verify_attempts (sender_phone_e164) values (v_phone);
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if not public.feature_on('club_whatsapp_join') or not public.club_visible(c.user_id)
     or (c.side = 'export' and not exists (select 1 from public.vendor_profiles where user_id = c.user_id)) then
    return jsonb_build_object('outcome', 'club_off');
  end if;
  if exists (select 1 from public.verified_phones where phone_e164 = v_phone and released_at is null and user_id <> c.user_id) then
    return jsonb_build_object('outcome', 'number_taken');
  end if;
  -- An account keeps the number it has. Changing it is done under Account, not by joining a club.
  if exists (select 1 from public.verified_phones where user_id = c.user_id and released_at is null and phone_e164 <> v_phone) then
    return jsonb_build_object('outcome', 'other_number');
  end if;
  if exists (select 1 from public.verified_phones where phone_e164 = v_phone and user_id = c.user_id and released_at is null) then
    if v_identity is null then select id into v_identity from public.whatsapp_identities where phone_e164 = v_phone limit 1; end if;
    if v_identity is not null then perform public.link_whatsapp_identity_to_user(v_identity, c.user_id); end if;
  else
    -- The usual verification step does the linking, with a code only it ever sees.
    v_temp := 'CLUB-' || upper(gen_random_uuid()::text);
    insert into public.phone_verification_codes (user_id, phone_e164, code_hash, expires_at, status)
    values (c.user_id, v_phone, encode(extensions.digest(v_temp, 'sha256'), 'hex'), v_now + interval '1 minute', 'pending');
    v_link := public.complete_phone_verification_from_whatsapp(v_phone, v_temp, p_wamid, p_identity, false);
    if v_link ->> 'outcome' <> 'verified' then
      return jsonb_build_object('outcome', case v_link ->> 'outcome' when 'already_verified_elsewhere' then 'number_taken' else 'rate_limited' end);
    end if;
  end if;

  update public.club_join_codes set status = 'used', used_wamid = p_wamid where id = c.id;
  insert into public.club_members (user_id, side, level, joined_via, consent_version, consented_at)
  values (c.user_id, c.side, case when c.side = 'import' and exists (select 1 from public.club_orders where user_id = c.user_id and status = 'collected') then 'ivy' else 'member' end,
          'whatsapp', c.consent_version, c.created_at)
  on conflict (user_id, side) do nothing;
  perform public.club_group_assign(c.user_id, c.side);
  perform public.club_tell(c.user_id, c.side, 'You have joined Ivy Club',
    case when exists (select 1 from public.club_members where user_id = c.user_id and side = c.side and group_id is not null)
      then 'Open the club page for your WhatsApp group.' else 'Your group link will arrive soon.' end, 'club.joined:' || c.id::text);
  return jsonb_build_object('outcome', 'joined', 'side', c.side,
    'link', exists (select 1 from public.club_members where user_id = c.user_id and side = c.side and group_id is not null));
end;
$function$;

CREATE OR REPLACE FUNCTION public.my_club(p_side text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := public.club_caller(p_side); s public.club_settings; m public.club_members;
begin
  select * into s from public.club_settings where side = p_side;
  select * into m from public.club_members where user_id = v_uid and side = p_side;
  return jsonb_build_object('side', p_side, 'headline', s.headline, 'intro', s.intro, 'join_fee_minor', s.join_fee_minor,
    'joined', m.user_id is not null, 'by_code', public.feature_on('club_whatsapp_join'), 'code_minutes', public.usage_setting('club_code_minutes', 15), 'level', m.level, 'hub', public.club_hub_name(),
    'interest', case when p_side = 'export' then coalesce((
      select jsonb_agg(jsonb_build_object('role', role, 'categories', categories, 'volume_band', volume_band, 'state', state, 'business_name', business_name, 'sent_at', consented_at))
        from public.club_export_interest where user_id = v_uid), '[]'::jsonb) else '[]'::jsonb end);
end;
$function$;

CREATE OR REPLACE FUNCTION public.plan_run_reminders(p_now timestamp with time zone DEFAULT now(), p_limit integer DEFAULT 500)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record; v_days integer; v_stage integer; v_date text; v_title text; v_body text; v_key text;
  v_ended boolean; v_grace integer := coalesce(public.plan_setting('grace_days'), 0);
  v_low integer := coalesce(public.plan_setting('low_credit_requests'), 0);
  v_month text := to_char(timezone('utc', p_now), 'YYYY-MM');
  v_sub public.subscriptions; v_limit integer; v_used integer; v_pct integer; v_price integer; v_word text;
  v_ends integer := 0; v_nudges integer := 0; v_moved integer := 0;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  -- A plan whose time is up falls back to the free allowance, or to the renewal waiting behind it, at any hour.
  for r in select distinct user_id, mode from public.subscriptions
            where status = 'active' and not public.plan_is_free(plan_id) and ends_at <= p_now
            limit greatest(p_limit, 1)
  loop
    perform public.ensure_plan_assignment(r.user_id, r.mode);
    v_moved := v_moved + 1;
  end loop;
  if public.plan_is_night(p_now) then return jsonb_build_object('moved', v_moved, 'endings', 0, 'nudges', 0); end if;

  for r in
    select s.id, s.user_id, s.mode, s.ends_at, p.name
      from public.subscriptions s join public.plans p on p.id = s.plan_id
     where s.status in ('active', 'expired') and not public.plan_is_free(s.plan_id)
       and s.ends_at > p_now - interval '2 days' and s.ends_at < p_now + make_interval(days => public.usage_setting('plan_reminder_1_days', 7) + 1)
       and not exists (select 1 from public.subscriptions n where n.user_id = s.user_id and n.mode = s.mode and n.id <> s.id
                         and n.status in ('active', 'scheduled') and not public.plan_is_free(n.plan_id) and n.ends_at >= s.ends_at)
     order by s.ends_at limit greatest(p_limit, 1)
  loop
    v_days := (r.ends_at at time zone 'Africa/Lagos')::date - (p_now at time zone 'Africa/Lagos')::date;
    continue when v_days > public.usage_setting('plan_reminder_1_days', 7);
    -- A late run sends the nearest one only.
    v_stage := case when v_days <= 0 then 0 when v_days <= public.usage_setting('plan_reminder_3_days', 1) then 1 when v_days <= public.usage_setting('plan_reminder_2_days', 3) then 3 else 7 end;
    v_key := 'plan-end:' || r.id::text || ':' || (r.ends_at at time zone 'Africa/Lagos')::date::text || ':' || v_stage;
    v_ended := r.ends_at <= p_now;
    v_date := to_char(r.ends_at at time zone 'Africa/Lagos', 'FMDD Mon YYYY');
    v_title := case when v_ended then 'Your ' || r.name || ' plan ended' when v_days <= 0 then 'Your ' || r.name || ' plan ends today'
                    when v_days = 1 then 'Your ' || r.name || ' plan ends tomorrow' else 'Your ' || r.name || ' plan ends in ' || v_days || ' days' end;
    v_body := case when v_ended and v_grace > 0 then 'It ended on ' || v_date || '. You can still use it for a few days. Renew to keep it.'
                   when v_ended then 'It ended on ' || v_date || '. ' || public.plan_fallback_words(r.mode) || ' You can renew at any time.'
                   else 'It ends on ' || v_date || ' and does not renew automatically. Renew to keep ' || case r.mode when 'vendor' then r.name else 'your allowance' end || '.' end;
    if public.plan_tell(r.user_id, r.mode, 'reminder', v_key, v_title, v_body, true) then
      perform public.plan_tell_whatsapp(r.user_id, r.mode, v_key, v_title || '. ' || v_body, r.name, v_date, v_ended);
      v_ends := v_ends + 1;
    end if;
  end loop;

  -- Allowance nudges, for people who used something this month.
  for r in
    select u.user_id, u.mode from public.usage_events u
     where u.created_at >= date_trunc('month', timezone('utc', p_now)) and u.user_id is not null
       and ((u.mode = 'buyer' and u.type = 'request') or (u.mode = 'vendor' and u.type = 'lead_alert'))
     group by 1, 2
  loop
    v_word := case r.mode when 'vendor' then 'lead' else 'request' end;
    v_sub := public.ensure_plan_assignment(r.user_id, r.mode);
    v_limit := (public.plan_limits_for_subscription(v_sub) ->> case r.mode when 'vendor' then 'leadAlertsPerMonth' else 'requestsPerMonth' end)::integer;
    if r.mode = 'vendor' then
      v_limit := v_limit + coalesce((select sum(cl.amount_credits)::integer from public.credit_ledger cl
        where cl.user_id = r.user_id and cl.mode = 'vendor' and cl.entry_type = 'earn' and cl.meta ->> 'kind' = 'booking_alert_bonus'
          and cl.created_at >= date_trunc('month', timezone('utc', p_now))), 0);
    end if;
    continue when coalesce(v_limit, 0) <= 0;
    v_used := public.usage_count_for_meter(r.user_id, r.mode, case r.mode when 'vendor' then 'lead_alert' else 'request' end);
    v_pct := v_used * 100 / v_limit;
    continue when v_pct < public.usage_setting('allowance_notice_percent', 80);
    if public.plan_tell(r.user_id, r.mode, 'nudge',
         'plan-use:' || r.user_id::text || ':' || r.mode || ':' || v_month || ':' || coalesce(extract(epoch from v_sub.allowance_from)::bigint::text, '0') || ':' || case when v_pct >= 100 then 100 else 80 end,
         case when v_pct >= 100 then 'You have used this month''s ' || v_word || 's' else 'You have used most of this month''s ' || v_word || 's' end,
         'You have used ' || v_used || ' of ' || v_limit || '. Your allowance starts again next month. Open your plan to see your choices.', false) then
      v_nudges := v_nudges + 1;
    end if;
  end loop;

  -- Low credit, only for people who have been spending it.
  if v_low > 0 then
    for r in
      select w.user_id, w.mode, w.balance_minor from public.credit_wallets w
       where exists (select 1 from public.credit_ledger l where l.user_id = w.user_id and l.mode = w.mode and l.entry_type = 'spend' and l.created_at > p_now - interval '30 days')
    loop
      v_price := case r.mode when 'vendor' then public.vendor_extra_lead_price(r.user_id) else public.price_of('buyer_extra_request') end;
      continue when coalesce(v_price, 0) <= 0 or r.balance_minor >= v_price::bigint * v_low;
      v_word := case r.mode when 'vendor' then 'lead' else 'request' end;
      if public.plan_tell(r.user_id, r.mode, 'nudge', 'plan-credit:' || r.user_id::text || ':' || r.mode || ':' || v_month,
           'Your credit is running low',
           case r.balance_minor / v_price when 0 then 'Your credit does not cover another ' || v_word || '.'
             when 1 then 'Your credit covers 1 more ' || v_word || '.' else 'Your credit covers ' || r.balance_minor / v_price || ' more ' || v_word || 's.' end
             || ' Add credit to carry on after your allowance.', false) then
        v_nudges := v_nudges + 1;
      end if;
    end loop;
  end if;
  return jsonb_build_object('moved', v_moved, 'endings', v_ends, 'nudges', v_nudges);
end;
$function$;

drop function public.admin_export_interest(integer,boolean,boolean);
drop function public.club_export_needs_plan();
drop function public.export_allowed(uuid);
drop function public.export_plan_active(uuid);
drop function public.export_plan_words(uuid,boolean);
drop function public.export_rule_on();
revoke all on function public.admin_export_interest(integer, boolean) from public, anon;
grant execute on function public.admin_export_interest(integer, boolean) to authenticated, service_role;
alter table public.club_products drop constraint club_products_vendor_export, drop column vendor_user_id;
delete from public.feature_switches where key in ('export_requires_plan', 'export_open');
