-- Down for 20261211000403_chat_media_weights.sql
do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.public_plan_catalog()', $x$public.plan_checkout_price(x.id), 'limits', public.plan_shown_limits(v.limits, x.id))$x$,
      $x$public.plan_checkout_price(x.id), 'limits', v.limits)$x$),
    ('public.my_plan_hub(text)', $x$public.plan_checkout_price(x.id), 'limits', public.plan_shown_limits(v.limits, x.id))$x$,
      $x$public.plan_checkout_price(x.id), 'limits', v.limits)$x$),
    ('public.plan_clean_limits(text,text,jsonb)', $x$      v_min := null; v_max := null;
      if v_key = 'photosPerMonth' then v_min := 0; v_max := 100000;
      elsif v_key in ('textWeight', 'photoWeight', 'voiceWeight') then v_min := 1; v_max := 50;
      elsif p_audience$x$,
      $x$      v_min := null; v_max := null;
      if p_audience$x$),
    ('public.plan_clean_limits(text,text,jsonb)', $x$if v_key in ('whatsappEnabled', 'voiceNotes') or$x$,
      $x$if v_key = 'whatsappEnabled' or$x$),
    ('public.consume_entitlement_or_raise(uuid,text,text,jsonb,text)', $x$coalesce(current_setting('askalert.wa_reply_unmetered', true), '') = 'on'
     and coalesce(current_setting('askalert.message_kind', true), '') = '' then$x$,
      $x$coalesce(current_setting('askalert.wa_reply_unmetered', true), '') = 'on' then$x$),
    ('public.consume_entitlement_pre350(uuid,text,text,jsonb,text)', $x$        'channel', v_context->>'channel',
        'message_kind', case when v_action = 'relay_message' then v_kind end
$x$,
      $x$        'channel', v_context->>'channel'
$x$),
    ('public.consume_entitlement_pre350(uuid,text,text,jsonb,text)', $x$    v_credit_cost := public.entitlement_credit_cost(v_action);
    -- A photo counts as several messages: credit pays for those past the allowance. Past the photo allowance, for all of them.
    if v_action = 'relay_message' then
      v_credit_cost := v_credit_cost * case when v_photo_over then v_units else least(v_units, v_after - v_limit) end;
    end if;
$x$,
      $x$    v_credit_cost := public.entitlement_credit_cost(v_action);
$x$),
    ('public.consume_entitlement_pre350(uuid,text,text,jsonb,text)', $x$  if v_after > v_limit or v_photo_over then
$x$,
      $x$  if v_after > v_limit then
$x$),
    ('public.consume_entitlement_pre350(uuid,text,text,jsonb,text)', $x$      v_reason := 'You have used all chat messages for this month.';
      v_units := public.chat_message_units(v_limits, coalesce(v_kind, 'text'));
      if v_kind = 'image' then
        v_photo_limit := public.chat_photo_allowance(v_limits, v_sub.plan_id);
        v_photo_over := v_photo_limit is not null and public.chat_photos_this_month(v_uid, v_mode) >= v_photo_limit;
        if v_photo_over then v_reason := 'You have used all photos for this month.'; end if;
      end if;
$x$,
      $x$      v_reason := 'You have used all chat messages for this month.';
$x$),
    ('public.consume_entitlement_pre350(uuid,text,text,jsonb,text)', $x$  v_tokens integer;
  -- Set by the chat functions for one send: 'image' or 'voice'. Never read from the caller's context.
  v_kind text := nullif(current_setting('askalert.message_kind', true), '');
  v_photo_limit integer;
  v_photo_over boolean := false;
begin$x$,
      $x$  v_tokens integer;
begin$x$),
    ('public.usage_count_for_meter(uuid,text,text,timestamp with time zone)', $x$select coalesce(sum(case when u.type in ('relay_message', 'chat_message') then greatest(u.units, 1) else 1 end), 0)::integer from public.usage_events u$x$,
      $x$select count(*)::integer from public.usage_events u$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(c.was in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, c.was, c.becomes);
  end loop;
end $do$;

drop function if exists public.my_chat_media_cost(text);
drop function if exists public.chat_media_quote(uuid, text, text);
drop function if exists public.plan_shown_limits(jsonb, text);
drop function if exists public.chat_photos_this_month(uuid, text);
drop function if exists public.chat_photo_allowance(jsonb, text);
drop function if exists public.chat_message_units(jsonb, text);
update public.plan_versions set limits = limits - array['voiceNotes', 'photosPerMonth', 'textWeight', 'photoWeight', 'voiceWeight'];
update public.price_settings set value_minor = 4 where key = 'whatsapp_photos_per_request' and value_minor = 3 and updated_by is null;
delete from public.price_settings where key in ('text_weight', 'photo_weight', 'voice_weight', 'free_photos_per_month', 'chat_photos_per_day', 'voice_note_seconds');
delete from public.feature_switches where key in ('chat_media_into_whatsapp', 'chat_image_text_check', 'assist_reads_images', 'assist_reads_voice');

notify pgrst, 'reload schema';
