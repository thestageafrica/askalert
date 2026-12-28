-- Photos and voice notes in the chat cost more than a text. How many messages each counts as, the free plans' photo
-- allowance and the size limits are settings (Usage costs and limits); a plan can carry its own. Four new switches, all off.
-- Down: supabase/rollbacks/20261211000403_chat_media_weights.down.sql

insert into public.feature_switches (key, enabled) values
  ('chat_media_into_whatsapp', false), ('chat_image_text_check', false), ('assist_reads_images', false), ('assist_reads_voice', false)
on conflict (key) do nothing;

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label, app_reads) values
  ('text_weight', 1, 1, 50, 'chat', 'count', 'A text counts as this many messages', true),
  ('photo_weight', 3, 1, 50, 'chat', 'count', 'A photo counts as this many messages', true),
  ('voice_weight', 5, 1, 50, 'chat', 'count', 'A voice note counts as this many messages', true),
  ('free_photos_per_month', 5, 0, 1000, 'chat', 'count', 'Photos a month on a free plan', true),
  ('chat_photos_per_day', 30, 1, 1000, 'media', 'count', 'Chat photos one person can send in a day', false),
  ('voice_note_seconds', 60, 5, 300, 'media', 'seconds', 'Longest voice note', true)
on conflict (key) do nothing;
-- A request carries up to three photos. Only the old default is changed, never a value somebody chose.
update public.price_settings set value_minor = 3 where key = 'whatsapp_photos_per_request' and value_minor = 4 and updated_by is null;

create or replace function public.chat_message_units(p_limits jsonb, p_kind text)
returns integer language sql stable security definer set search_path = public as $$
  select greatest(case p_kind
    when 'image' then coalesce((p_limits ->> 'photoWeight')::integer, public.usage_setting('photo_weight', 3))
    when 'voice' then coalesce((p_limits ->> 'voiceWeight')::integer, public.usage_setting('voice_weight', 5))
    else coalesce((p_limits ->> 'textWeight')::integer, public.usage_setting('text_weight', 1)) end, 1);
$$;
revoke all on function public.chat_message_units(jsonb, text) from public, anon, authenticated;

-- Null: no separate limit on photos, only the message allowance.
create or replace function public.chat_photo_allowance(p_limits jsonb, p_plan_id text)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce((p_limits ->> 'photosPerMonth')::integer, case when public.plan_is_free(p_plan_id) then public.usage_setting('free_photos_per_month', 5) end);
$$;
revoke all on function public.chat_photo_allowance(jsonb, text) from public, anon, authenticated;

create or replace function public.plan_shown_limits(p_limits jsonb, p_plan_id text)
returns jsonb language sql stable security definer set search_path = public as $$
  select p_limits || jsonb_strip_nulls(jsonb_build_object('photosPerMonth', public.chat_photo_allowance(p_limits, p_plan_id)));
$$;
revoke all on function public.plan_shown_limits(jsonb, text) from public, anon, authenticated;

create or replace function public.chat_photos_this_month(p_user_id uuid, p_mode text)
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::integer from public.usage_events u
   where u.user_id = p_user_id and u.mode = p_mode and u.type in ('relay_message', 'chat_message') and u.meta ->> 'message_kind' = 'image'
     and u.created_at >= greatest(date_trunc('month', timezone('utc', now())), coalesce((select max(s.allowance_from) from public.subscriptions s
           where s.user_id = p_user_id and s.mode = p_mode and s.status = 'active'), '-infinity'::timestamptz));
$$;
revoke all on function public.chat_photos_this_month(uuid, text) from public, anon, authenticated;

-- What a photo and a voice note would take from this person, before they send one. Charges nothing.
create or replace function public.chat_media_quote(p_user_id uuid, p_mode text, p_kind text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_sub public.subscriptions; v_limits jsonb; v_units integer; v_limit integer; v_used integer; v_photos integer; v_extra integer; v_cost integer; v_balance integer;
begin
  -- No account yet: nothing to charge, and no paid plan.
  if p_user_id is null then
    return jsonb_build_object('units', public.chat_message_units('{}'::jsonb, p_kind), 'extra_cost_minor', 0, 'voice_allowed', false, 'affordable', true, 'paid_plan', false);
  end if;
  v_sub := public.ensure_plan_assignment(p_user_id, p_mode);
  v_limits := public.plan_limits_for_subscription(v_sub);
  v_units := public.chat_message_units(v_limits, p_kind);
  v_limit := coalesce((v_limits ->> case p_mode when 'vendor' then 'chatMessages' else 'relayedMessages' end)::integer, 0);
  v_used := public.usage_count_for_meter(p_user_id, p_mode, case p_mode when 'vendor' then 'chat_message' else 'relay_message' end);
  v_photos := case when p_kind = 'image' then public.chat_photo_allowance(v_limits, v_sub.plan_id) end;
  v_extra := case when v_photos is not null and public.chat_photos_this_month(p_user_id, p_mode) >= v_photos then v_units
    else least(greatest(v_used + v_units - v_limit, 0), v_units) end;
  v_cost := v_extra * public.entitlement_credit_cost('relay_message');
  v_balance := (public.ensure_credit_wallet(p_user_id, p_mode)).balance_minor;
  return jsonb_build_object('units', v_units, 'extra_cost_minor', v_cost, 'voice_allowed', coalesce((v_limits ->> 'voiceNotes')::boolean, false),
    'affordable', v_extra = 0 or (v_cost > 0 and v_balance >= v_cost), 'paid_plan', not public.plan_is_free(v_sub.plan_id),
    'photos_left', case when v_photos is not null then greatest(v_photos - public.chat_photos_this_month(p_user_id, p_mode), 0) end);
end;
$$;
revoke all on function public.chat_media_quote(uuid, text, text) from public, anon, authenticated;

-- The same for the person's own message box.
create or replace function public.my_chat_media_cost(p_mode text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or p_mode is null or p_mode not in ('buyer', 'vendor') then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  return public.chat_media_quote(auth.uid(), p_mode, 'image') - 'voice_allowed' - 'paid_plan';
end;
$$;
revoke all on function public.my_chat_media_cost(text) from public, anon;
grant execute on function public.my_chat_media_cost(text) to authenticated, service_role;

-- Voice notes come with Buyer Starter and Vendor Pro. Every version, so people on a plan now have them too.
update public.plan_versions set limits = limits || jsonb_build_object('voiceNotes', plan_id in ('plan_buyer_starter', 'plan_vendor_pro')) where not limits ? 'voiceNotes';

do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.usage_count_for_meter(uuid,text,text,timestamp with time zone)', $x$select count(*)::integer from public.usage_events u$x$,
      $x$select coalesce(sum(case when u.type in ('relay_message', 'chat_message') then greatest(u.units, 1) else 1 end), 0)::integer from public.usage_events u$x$),
    ('public.consume_entitlement_pre350(uuid,text,text,jsonb,text)', $x$  v_tokens integer;
begin$x$,
      $x$  v_tokens integer;
  -- Set by the chat functions for one send: 'image' or 'voice'. Never read from the caller's context.
  v_kind text := nullif(current_setting('askalert.message_kind', true), '');
  v_photo_limit integer;
  v_photo_over boolean := false;
begin$x$),
    ('public.consume_entitlement_pre350(uuid,text,text,jsonb,text)', $x$      v_reason := 'You have used all chat messages for this month.';
$x$,
      $x$      v_reason := 'You have used all chat messages for this month.';
      v_units := public.chat_message_units(v_limits, coalesce(v_kind, 'text'));
      if v_kind = 'image' then
        v_photo_limit := public.chat_photo_allowance(v_limits, v_sub.plan_id);
        v_photo_over := v_photo_limit is not null and public.chat_photos_this_month(v_uid, v_mode) >= v_photo_limit;
        if v_photo_over then v_reason := 'You have used all photos for this month.'; end if;
      end if;
$x$),
    ('public.consume_entitlement_pre350(uuid,text,text,jsonb,text)', $x$  if v_after > v_limit then
$x$,
      $x$  if v_after > v_limit or v_photo_over then
$x$),
    ('public.consume_entitlement_pre350(uuid,text,text,jsonb,text)', $x$    v_credit_cost := public.entitlement_credit_cost(v_action);
$x$,
      $x$    v_credit_cost := public.entitlement_credit_cost(v_action);
    -- A photo counts as several messages: credit pays for those past the allowance. Past the photo allowance, for all of them.
    if v_action = 'relay_message' then
      v_credit_cost := v_credit_cost * case when v_photo_over then v_units else least(v_units, v_after - v_limit) end;
    end if;
$x$),
    ('public.consume_entitlement_pre350(uuid,text,text,jsonb,text)', $x$        'channel', v_context->>'channel'
$x$,
      $x$        'channel', v_context->>'channel',
        'message_kind', case when v_action = 'relay_message' then v_kind end
$x$),
    ('public.consume_entitlement_or_raise(uuid,text,text,jsonb,text)', $x$coalesce(current_setting('askalert.wa_reply_unmetered', true), '') = 'on' then$x$,
      $x$coalesce(current_setting('askalert.wa_reply_unmetered', true), '') = 'on'
     and coalesce(current_setting('askalert.message_kind', true), '') = '' then$x$),
    ('public.plan_clean_limits(text,text,jsonb)', $x$if v_key = 'whatsappEnabled' or$x$,
      $x$if v_key in ('whatsappEnabled', 'voiceNotes') or$x$),
    ('public.plan_clean_limits(text,text,jsonb)', $x$      v_min := null; v_max := null;
      if p_audience$x$,
      $x$      v_min := null; v_max := null;
      if v_key = 'photosPerMonth' then v_min := 0; v_max := 100000;
      elsif v_key in ('textWeight', 'photoWeight', 'voiceWeight') then v_min := 1; v_max := 50;
      elsif p_audience$x$),
    ('public.my_plan_hub(text)', $x$public.plan_checkout_price(x.id), 'limits', v.limits)$x$,
      $x$public.plan_checkout_price(x.id), 'limits', public.plan_shown_limits(v.limits, x.id))$x$),
    ('public.public_plan_catalog()', $x$public.plan_checkout_price(x.id), 'limits', v.limits)$x$,
      $x$public.plan_checkout_price(x.id), 'limits', public.plan_shown_limits(v.limits, x.id))$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(c.was in v_def) = 0 or position(c.becomes in v_def) > 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.was, c.becomes);
  end loop;
end $do$;

notify pgrst, 'reload schema';
