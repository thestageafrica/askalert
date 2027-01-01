-- 548: the city of the Ivy Club pickup hub is a setting (club_hub_name, "Lagos" until a super admin changes it), not a word typed into texts.
-- Two notices, the club page, the shipment page and the staff page read it. The vendor page also gets the date a person sent their Export details.
-- No amount, rule or switch changes.
-- Down: supabase/rollbacks/20261211000548_club_hub_name.down.sql

insert into public.app_settings (key, value) values ('club_hub_name', '"Lagos"'::jsonb) on conflict (key) do nothing;

create function public.club_hub_name() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select nullif(btrim(s.value #>> '{}'), '') from public.app_settings s where s.key = 'club_hub_name'), 'Lagos');
$$;
revoke all on function public.club_hub_name() from public, anon, authenticated;

create function public.admin_save_club_hub(p_name text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_old text := public.club_hub_name(); v_new text := btrim(coalesce(p_name, '')); v_reason text := left(btrim(coalesce(p_reason, '')), 200);
begin
  perform public.club_staff(array['admin_super']);
  if length(v_reason) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  -- It goes into messages, so it is a place name and nothing else.
  if length(v_new) not between 2 and 40 or v_new !~ '^[[:alpha:]][[:alpha:] ''-]*$' then
    raise exception 'hub_invalid' using errcode = '22023';
  end if;
  insert into public.app_settings (key, value) values ('club_hub_name', to_jsonb(v_new))
  on conflict (key) do update set value = excluded.value, updated_at = timezone('utc', now());
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_hub_changed', 'app_settings', null, jsonb_build_object('old', v_old, 'new', v_new, 'reason', v_reason));
  return jsonb_build_object('ok', true, 'hub', v_new);
end;
$$;
revoke all on function public.admin_save_club_hub(text, text) from public, anon;
grant execute on function public.admin_save_club_hub(text, text) to authenticated, service_role;

select public.migration_patch('548', 'public.my_club(text)', array[
  $a$'level', m.level,$a$, $a$'level', m.level, 'hub', public.club_hub_name(),$a$,
  $a$'business_name', business_name))$a$, $a$'business_name', business_name, 'sent_at', consented_at))$a$]);
select public.migration_patch('548', 'public.club_item_json(public.club_products,public.club_batches,uuid)', array[
  $a$'fee_back', public.fee_back_now('club_order'),$a$, $a$'fee_back', public.fee_back_now('club_order'), 'hub', public.club_hub_name(),$a$]);
select public.migration_patch('548', 'public.admin_club_overview(text)', array[
  $a$'pickup_info', s.pickup_info,$a$, $a$'pickup_info', s.pickup_info, 'hub', public.club_hub_name(),$a$]);
select public.migration_patch('548', 'public.admin_add_club_milestone(uuid,text,text,date,date)', array[
  $a$'Arrived at the Lagos hub'$a$, $a$'Arrived at the ' || public.club_hub_name() || ' hub'$a$]);
select public.migration_patch('548', 'public.club_status_notice()', array[
  $a$' arrived at the Lagos hub.'$a$, $a$' arrived at the ' || public.club_hub_name() || ' hub.'$a$]);
