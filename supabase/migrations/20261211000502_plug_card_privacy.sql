-- Plug can be turned on only after a super admin has recorded that the published Privacy Policy covers the card mark.
-- Card marks are deleted after a number of days (a setting), and with the account.
-- Down: supabase/rollbacks/20261211000502_plug_card_privacy.down.sql

create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('502', p_sig, p_pairs);
$$;

alter table public.legal_signoffs drop constraint legal_signoffs_scope_check;
alter table public.legal_signoffs add constraint legal_signoffs_scope_check check (scope in ('prize_draw', 'plug_privacy'));
select pg_temp.patch('public.admin_prize_campaigns()', array[
  $a$order by recorded_at desc) from public.legal_signoffs), '[]'::jsonb),$a$, $a$order by recorded_at desc) from public.legal_signoffs where scope = 'prize_draw'), '[]'::jsonb),$a$]);

create or replace function public.admin_plug_confirm_privacy(p_note text, p_page text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then raise exception 'permission_denied' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_note, ''))) not between 20 and 1000 or char_length(btrim(coalesce(p_page, ''))) not between 12 and 300 or btrim(p_page) !~ '^https://' then
    raise exception 'fields_invalid' using errcode = '22023';
  end if;
  insert into public.legal_signoffs (scope, recorded_by, reference_note, document_path) values ('plug_privacy', auth.uid(), btrim(p_note), btrim(p_page)) returning id into v_id;
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (auth.uid()::text, 'legal_signoff_recorded', 'legal_signoffs', v_id, jsonb_build_object('scope', 'plug_privacy'));
  return v_id;
end;
$$;

create or replace function public.admin_plug_checklist()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.plug_staff(true);
  return jsonb_build_object('on', public.feature_on('plug_enabled'), 'card_days', public.usage_setting('plug_card_days', 180),
    'privacy', (select jsonb_build_object('at', recorded_at, 'note', reference_note, 'page', document_path) from public.legal_signoffs where scope = 'plug_privacy' order by recorded_at desc limit 1));
end;
$$;

create or replace function public.plug_switch_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.key = 'plug_enabled' and new.enabled and not exists (select 1 from public.legal_signoffs where scope = 'plug_privacy') then
    raise exception 'plug_privacy_required' using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists plug_switch_guard on public.feature_switches;
create trigger plug_switch_guard before insert or update of enabled on public.feature_switches for each row execute function public.plug_switch_guard();

insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label)
values ('plug_card_days', 180, 30, 730, 'plug', 'days', 'The one-way mark of a payer card is deleted after') on conflict (key) do nothing;
create index if not exists plug_card_marks_created_idx on public.plug_card_marks (created_at);
select pg_temp.patch('public.plug_run(integer)', array[
  $a$  for v_id in select id from public.plug_referrals where status not in ('INVITED', 'REVERSED', 'REJECTED')$a$,
  $a$  delete from public.plug_card_marks where created_at < timezone('utc', now()) - make_interval(days => public.usage_setting('plug_card_days', 180));
  for v_id in select id from public.plug_referrals where status not in ('INVITED', 'REVERSED', 'REJECTED')$a$]);
select pg_temp.patch('public.plug_account_deleted()', array[
  $a$  if new.deleted_at is not null then$a$, $a$  if new.deleted_at is not null then
    delete from public.plug_card_marks where user_id = new.id;$a$]);

revoke all on function public.admin_plug_confirm_privacy(text, text), public.admin_plug_checklist(), public.plug_switch_guard() from public, anon, authenticated;
grant execute on function public.admin_plug_confirm_privacy(text, text), public.admin_plug_checklist() to authenticated;
-- The server asks this before it makes a card mark.
grant execute on function public.feature_on(text) to service_role;

notify pgrst, 'reload schema';
