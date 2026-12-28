-- Phase 15, prompt 157 (naira only): an exchange rate typed by a super admin, its history, and repricing of
-- what has not been paid. Dollar payment and conversion are not built.
-- Down: supabase/rollbacks/20261211000366_club_rates.down.sql

create table if not exists public.club_rates (
  id                bigint generated always as identity primary key,
  rate_kobo_per_usd integer not null check (rate_kobo_per_usd between 10000 and 10000000),
  source            text not null check (length(source) between 3 and 120),
  reason            text not null,
  set_by            uuid,
  created_at        timestamptz not null default timezone('utc', now())
);
alter table public.club_rates enable row level security;
revoke all on public.club_rates from anon, authenticated;
grant select, insert on public.club_rates to service_role;
create policy club_rates_service on public.club_rates to service_role using (true) with check (true);
alter table public.club_settings add column if not exists reprice_threshold_pct numeric(5,2) not null default 3 check (reprice_threshold_pct between 0 and 50);

create or replace function public.admin_set_club_rate(p_rate integer, p_source text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.club_batches; v_price jsonb; v_pct numeric; v_changed integer := 0; r record;
begin
  perform public.club_staff(array['admin_super']);
  if length(btrim(coalesce(p_reason, ''))) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  insert into public.club_rates (rate_kobo_per_usd, source, reason, set_by) values (p_rate, btrim(p_source), left(btrim(p_reason), 200), auth.uid());
  select reprice_threshold_pct into v_pct from public.club_settings where side = 'import';
  for b in select * from public.club_batches where state in ('INTEREST', 'GATE_READY', 'PAYMENT_OPEN')
             and abs(p_rate - rate_kobo_per_usd) > rate_kobo_per_usd * v_pct / 100 for update loop
    v_price := public.club_price(b.cost, p_rate, b.fx_buffer_pct);
    update public.club_batches set rate_kobo_per_usd = p_rate, rate_source = btrim(p_source), rate_at = timezone('utc', now()), price = v_price where id = b.id;
    insert into public.club_batch_events (batch_id, from_state, to_state, actor, note)
    values (b.id, b.state, b.state, auth.uid(), 'repriced ' || (b.price->>'unit_total_minor') || ' to ' || (v_price->>'unit_total_minor'));
    v_changed := v_changed + 1;
    for r in select user_id from public.club_interest where batch_id = b.id and status = 'active' loop
      perform public.club_tell(r.user_id, 'import', 'Price updated', 'The exchange rate moved, so the price of a shipment you follow changed. Paid orders keep their price.',
        'club.reprice:' || b.id::text || ':' || p_rate::text || ':' || r.user_id::text);
    end loop;
  end loop;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_rate_set', 'club_rates', null, jsonb_build_object('rate_kobo_per_usd', p_rate, 'repriced', v_changed));
  return jsonb_build_object('ok', true, 'repriced', v_changed);
end;
$$;
revoke all on function public.admin_set_club_rate(integer, text, text) from public, anon;
grant execute on function public.admin_set_club_rate(integer, text, text) to authenticated, service_role;

create or replace function public.admin_club_rates()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.club_staff(array['admin_super', 'admin_finance']);
  return coalesce((select jsonb_agg(jsonb_build_object('rate_kobo_per_usd', rate_kobo_per_usd, 'source', source, 'reason', reason, 'at', created_at) order by id desc)
                     from (select * from public.club_rates order by id desc limit 60) x), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_club_rates() from public, anon;
grant execute on function public.admin_club_rates() to authenticated, service_role;

notify pgrst, 'reload schema';
