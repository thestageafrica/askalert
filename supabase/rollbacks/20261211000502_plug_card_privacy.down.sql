-- Takes back 20261211000502_plug_card_privacy.sql
-- The records of the privacy confirmation are kept: with one of them the old check on the table does not fit, so it goes back only without them.
drop trigger if exists plug_switch_guard on public.feature_switches;
drop function if exists public.plug_switch_guard();
drop function if exists public.admin_plug_confirm_privacy(text, text);
drop function if exists public.admin_plug_checklist();
delete from public.price_settings where key = 'plug_card_days';
drop index if exists public.plug_card_marks_created_idx;
alter table public.legal_signoffs drop constraint if exists legal_signoffs_scope_check;
do $$ begin
  if exists (select 1 from public.legal_signoffs where scope <> 'prize_draw') then
    alter table public.legal_signoffs add constraint legal_signoffs_scope_check check (scope in ('prize_draw', 'plug_privacy'));
  else
    alter table public.legal_signoffs add constraint legal_signoffs_scope_check check (scope = 'prize_draw');
  end if;
end $$;

CREATE OR REPLACE FUNCTION public.admin_prize_campaigns()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.plug_staff(true);
  return jsonb_build_object('on', public.feature_on('prize_draw_enabled'),
    'signoffs', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'at', recorded_at, 'note', reference_note, 'document', document_path) order by recorded_at desc) from public.legal_signoffs), '[]'::jsonb),
    'campaigns', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'description', c.description, 'prize_type', c.prize_type, 'prize_value_kobo', c.prize_value_kobo, 'period_months', c.period_months,
        'starts_on', (c.starts_at at time zone 'Africa/Lagos')::date, 'ends_at', c.ends_at, 'closes_at', public.prize_closes_at(c), 'status', c.status, 'max_entries_per_user', c.max_entries_per_user,
        'min_job_value_kobo', c.min_job_value_kobo, 'entries_per_referrals', c.entries_per_referrals, 'eligible_mode', c.eligible_mode, 'terms_version', c.terms_version, 'terms_text', c.terms_text,
        'seed_commitment', c.seed_commitment, 'free_entry_enabled', c.free_entry_enabled, 'frozen_at', c.frozen_at, 'entries_hash', c.entries_hash, 'drand_round', c.drand_round, 'cancel_reason', c.cancel_reason,
        'entries', (select count(*) from public.prize_entries e where e.campaign_id = c.id and e.status = 'ACTIVE'), 'removed', (select count(*) from public.prize_entries e where e.campaign_id = c.id and e.status = 'REMOVED'),
        'checks', public.prize_checks(c), 'image', (select jsonb_build_object('id', i.id, 'path', i.storage_path, 'thumb', coalesce(i.thumb_path, i.storage_path), 'alt', i.alt, 'status', i.status) from public.prize_picture(c.id) i where i.id is not null)
      ) order by c.created_at desc) from public.prize_campaigns c), '[]'::jsonb));
end;
$function$;

CREATE OR REPLACE FUNCTION public.plug_run(p_limit integer DEFAULT 300)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_id uuid; v_checked integer := 0; v_expired integer := 0; v_failed integer := 0;
begin
  if coalesce(auth.role(), '') not in ('', 'service_role') then raise exception 'not_authorised' using errcode = '42501'; end if;
  if not pg_try_advisory_xact_lock(hashtext('plug_run')) then return jsonb_build_object('busy', true); end if;
  -- An invite that no account took up is forgotten after the cookie time.
  delete from public.plug_referrals where status = 'INVITED' and created_at < timezone('utc', now()) - make_interval(days => public.usage_setting('plug_cookie_days', 30));
  for v_id in select id from public.plug_referrals where status not in ('INVITED', 'REVERSED', 'REJECTED') order by checked_at nulls first, id limit greatest(p_limit, 1) loop
    begin
      perform public.plug_check(v_id);
      v_checked := v_checked + 1;
    exception when others then
      v_failed := v_failed + 1;
      perform public.ops_alert('plug_check', sqlstate);
      update public.plug_referrals set checked_at = timezone('utc', now()) where id = v_id;
    end;
  end loop;
  for v_id in select id from public.plug_rewards where status = 'VESTED' and expires_at <= timezone('utc', now()) order by expires_at limit greatest(p_limit, 1) loop
    begin
      perform public.plug_reward_expire(v_id);
      v_expired := v_expired + 1;
    exception when others then
      v_failed := v_failed + 1;
      perform public.ops_alert('plug_expire', sqlstate);
    end;
  end loop;
  return jsonb_build_object('checked', v_checked, 'expired', v_expired, 'failed', v_failed);
end;
$function$;

CREATE OR REPLACE FUNCTION public.plug_account_deleted()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  update public.plug_codes set status = 'REVOKED', revoked_at = timezone('utc', now()) where user_id = new.id and status = 'ACTIVE';
  if new.deleted_at is not null then
    update public.plug_invitee_identity_seen set first_user_id = null where first_user_id = new.id;
  end if;
  return new;
end;
$function$;


notify pgrst, 'reload schema';
