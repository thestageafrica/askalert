-- Takes back 20261211000503_prize_details_key.sql
-- The old functions cannot open what the Edge Function locked: those details are deleted and the winners are asked again.
update public.prize_winners w set status = 'NOTIFIED', verified_at = null, claim_by = timezone('utc', now()) + make_interval(days => public.usage_setting('prize_claim_days', 7))
 where w.status = 'VERIFIED' and exists (select 1 from public.prize_winner_details d where d.winner_id = w.id);
delete from public.prize_winner_details;
alter table public.prize_winner_details drop column if exists key_id;
alter table public.prize_winner_details drop column if exists sealed;
alter table public.prize_winner_details add column sealed bytea not null;
drop function if exists public.service_prize_key_seen(text, integer);
drop function if exists public.service_prize_confirm(uuid, uuid, boolean, text, text);
drop function if exists public.service_prize_asked(uuid, uuid);
drop function if exists public.service_prize_old_details(text);
drop function if exists public.service_prize_rewrite(uuid, text, text, text);

CREATE OR REPLACE FUNCTION public.prize_checks(c prize_campaigns)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'legal', exists (select 1 from public.legal_signoffs where scope = 'prize_draw'),
    'terms', c.terms_version > 0 and btrim(c.terms_text) <> '',
    'image', coalesce((select i.status = 'clean' and btrim(i.alt) <> '' from public.prize_picture(c.id) i where i.id is not null), false),
    'seed', c.seed_commitment is not null and exists (select 1 from public.prize_seeds where campaign_id = c.id),
    'dates', public.prize_closes_at(c) > timezone('utc', now()),
    'alone', not exists (select 1 from public.prize_campaigns o where o.id <> c.id and o.status = 'LIVE' and (o.eligible_mode = c.eligible_mode or 'both' in (o.eligible_mode, c.eligible_mode))));
$function$;

CREATE OR REPLACE FUNCTION public.admin_prize_campaigns()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.plug_staff(true);
  return jsonb_build_object('on', public.feature_on('prize_draw_enabled'),
    'signoffs', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'at', recorded_at, 'note', reference_note, 'document', document_path) order by recorded_at desc) from public.legal_signoffs where scope = 'prize_draw'), '[]'::jsonb),
    'campaigns', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'description', c.description, 'prize_type', c.prize_type, 'prize_value_kobo', c.prize_value_kobo, 'period_months', c.period_months,
        'starts_on', (c.starts_at at time zone 'Africa/Lagos')::date, 'ends_at', c.ends_at, 'closes_at', public.prize_closes_at(c), 'status', c.status, 'max_entries_per_user', c.max_entries_per_user,
        'min_job_value_kobo', c.min_job_value_kobo, 'entries_per_referrals', c.entries_per_referrals, 'eligible_mode', c.eligible_mode, 'terms_version', c.terms_version, 'terms_text', c.terms_text,
        'seed_commitment', c.seed_commitment, 'free_entry_enabled', c.free_entry_enabled, 'frozen_at', c.frozen_at, 'entries_hash', c.entries_hash, 'drand_round', c.drand_round, 'cancel_reason', c.cancel_reason,
        'entries', (select count(*) from public.prize_entries e where e.campaign_id = c.id and e.status = 'ACTIVE'), 'removed', (select count(*) from public.prize_entries e where e.campaign_id = c.id and e.status = 'REMOVED'),
        'checks', public.prize_checks(c), 'image', (select jsonb_build_object('id', i.id, 'path', i.storage_path, 'thumb', coalesce(i.thumb_path, i.storage_path), 'alt', i.alt, 'status', i.status) from public.prize_picture(c.id) i where i.id is not null)
      ) order by c.created_at desc) from public.prize_campaigns c), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.my_prize_confirm(p_winner uuid, p_name_consent boolean, p_details jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_prize_details(p_winner uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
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
$function$;


drop function if exists public.prize_key_ready();
drop table if exists public.prize_key_state;
revoke all on function public.my_prize_confirm(uuid, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.my_prize_confirm(uuid, boolean, jsonb) to authenticated;
notify pgrst, 'reload schema';
