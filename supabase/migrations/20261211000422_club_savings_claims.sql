-- "You pay less than elsewhere" for an Ivy Club product, off by default. A claim needs what it was compared with, that price, a
-- note of the evidence and its date. The saving is worked out from today's price, and an old comparison stops showing.
-- Down: supabase/rollbacks/20261211000422_club_savings_claims.down.sql

insert into public.feature_switches (key, enabled) values ('club_savings_claims', false) on conflict (key) do nothing;
insert into public.price_settings (key, value_minor, min_minor, max_minor, grp, unit, label) values
  ('club_evidence_days', 60, 1, 365, 'club', 'days', 'A price comparison is shown for this long after its evidence date')
on conflict (key) do nothing;

create table public.club_price_claims (
  product_id uuid primary key references public.club_products (id) on delete cascade,
  compare_minor integer not null check (compare_minor > 0),
  compared_with text not null check (length(compared_with) between 3 and 120),
  evidence_note text not null check (length(evidence_note) between 10 and 1000),
  evidence_date date not null,
  set_by uuid,
  updated_at timestamptz not null default timezone('utc', now())
);
alter table public.club_price_claims enable row level security;
revoke all on public.club_price_claims from anon, authenticated;
grant select, insert, update, delete on public.club_price_claims to service_role;
create policy club_price_claims_service on public.club_price_claims to service_role using (true) with check (true);

create function public.admin_save_club_price_claim(p_product uuid, p_compare_minor integer, p_compared_with text, p_note text, p_date date)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.club_staff(array['admin_super']);
  if p_compare_minor is null then
    delete from public.club_price_claims where product_id = p_product;
  else
    if p_compare_minor <= 0 or length(btrim(coalesce(p_compared_with, ''))) not between 3 and 120 or length(btrim(coalesce(p_note, ''))) not between 10 and 1000
       or p_date is null or p_date > timezone('utc', now())::date then
      raise exception 'evidence_required' using errcode = '22023';
    end if;
    insert into public.club_price_claims (product_id, compare_minor, compared_with, evidence_note, evidence_date, set_by)
    values (p_product, p_compare_minor, btrim(p_compared_with), btrim(p_note), p_date, auth.uid())
    on conflict (product_id) do update set compare_minor = excluded.compare_minor, compared_with = excluded.compared_with, evidence_note = excluded.evidence_note,
      evidence_date = excluded.evidence_date, set_by = excluded.set_by, updated_at = timezone('utc', now());
  end if;
  insert into public.audit_log (actor, action, table_name, record_id, payload)
  values (auth.uid()::text, 'club_price_claim_saved', 'club_price_claims', p_product, jsonb_build_object('compare_minor', p_compare_minor, 'evidence_date', p_date));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_save_club_price_claim(uuid, integer, text, text, date) from public, anon;
grant execute on function public.admin_save_club_price_claim(uuid, integer, text, text, date) to authenticated;

-- What a member may see, or null: the switch is on, the evidence is recent, and today's price really is lower.
create function public.club_saving(b public.club_batches)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('saving_minor', c.compare_minor - (b.price ->> 'unit_total_minor')::integer, 'compared_with', c.compared_with, 'checked_on', c.evidence_date)
    from public.club_price_claims c
   where c.product_id = b.product_id and public.feature_on('club_savings_claims') and c.compare_minor > (b.price ->> 'unit_total_minor')::integer
     and c.evidence_date >= timezone('utc', now())::date - public.usage_setting('club_evidence_days', 60);
$$;
revoke all on function public.club_saving(public.club_batches) from public, anon, authenticated;

do $do$
declare v_def text;
begin
  v_def := replace(pg_get_functiondef('public.club_item_json(club_products,club_batches,uuid)'::regprocedure), chr(13), '');
  if position('''price'', public.club_price_lines(b),' in v_def) = 0 then raise exception 'club_item_json did not match'; end if;
  execute replace(v_def, '''price'', public.club_price_lines(b),', '''price'', public.club_price_lines(b), ''saving'', public.club_saving(b),');
  v_def := replace(pg_get_functiondef('public.club_batch_card(club_batches,uuid)'::regprocedure), chr(13), '');
  if position('''progress'', public.club_progress(b),' in v_def) = 0 then raise exception 'club_batch_card did not match'; end if;
  execute replace(v_def, '''progress'', public.club_progress(b),', '''progress'', public.club_progress(b), ''saving'', public.club_saving(b),');
end $do$;

notify pgrst, 'reload schema';
