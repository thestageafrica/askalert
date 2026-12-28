-- Pricing settings (part 2): vendor lead price by category group. New charging, so it is behind the switch
-- lead_pricing, off. The price depends on the category only; nothing about the buyer's budget is read. A vendor
-- pays once per lead, when they themselves first send a quote on it. Down: supabase/rollbacks/20261211000355_lead_prices.down.sql

insert into public.feature_switches (key, enabled) values ('lead_pricing', false) on conflict (key) do nothing;

create table if not exists public.category_price_groups (
  category_slug text primary key,
  group_key     text not null check (group_key in ('everyday', 'home_trades', 'larger_jobs')),
  updated_by    uuid,
  updated_at    timestamptz not null default timezone('utc', now())
);
alter table public.category_price_groups enable row level security;
revoke all on public.category_price_groups from anon, authenticated;
grant select, insert, update, delete on public.category_price_groups to service_role;
create policy category_price_groups_service on public.category_price_groups to service_role using (true) with check (true);

insert into public.category_price_groups (category_slug, group_key) values
  ('beauty-at-home', 'everyday'), ('home-care', 'everyday'), ('tailoring', 'everyday'), ('tutors', 'everyday'),
  ('carpentry', 'home_trades'), ('auto-services', 'home_trades'), ('security', 'home_trades'),
  ('events', 'larger_jobs'), ('shortlets', 'larger_jobs'), ('real-estate', 'larger_jobs'),
  ('professional-services', 'larger_jobs'), ('car-hire', 'larger_jobs')
on conflict (category_slug) do nothing;
insert into public.category_price_groups (category_slug, group_key)
select slug, 'home_trades' from public.categories on conflict (category_slug) do nothing;

create or replace function public.category_default_price_group()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.category_price_groups (category_slug, group_key) values (new.slug, 'home_trades') on conflict (category_slug) do nothing;
  return new;
end;
$$;
revoke all on function public.category_default_price_group() from public, anon, authenticated;
drop trigger if exists categories_price_group on public.categories;
create trigger categories_price_group after insert on public.categories for each row execute function public.category_default_price_group();

create or replace function public.lead_price_group(p_category_slug text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select group_key from public.category_price_groups where category_slug = p_category_slug), 'home_trades');
$$;
revoke all on function public.lead_price_group(text) from public, anon, authenticated;

create or replace function public.charge_lead_on_quote()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_group text; v_price integer; v_res jsonb;
begin
  -- Quotes the system sends for a vendor are not a choice the vendor made, so they are not charged.
  if new.lead_id is null or coalesce(new.created_by_channel, '') = 'system' or not public.feature_on('lead_pricing') then
    return new;
  end if;
  v_group := public.lead_price_group((select category_slug from public.requests where id = new.request_id));
  v_price := public.price_of('lead_' || v_group);
  if coalesce(v_price, 0) <= 0 then
    return new;
  end if;
  v_res := public.credit_ledger_apply(new.vendor_user_id, 'vendor', 'spend', v_price, 'Lead price',
    'lead:' || new.lead_id::text || ':' || new.vendor_user_id::text, null,
    jsonb_build_object('action', 'lead', 'price_minor', v_price, 'group', v_group, 'lead_id', new.lead_id));
  if not coalesce((v_res->>'ok')::boolean, false) then
    raise exception 'insufficient_credits' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.charge_lead_on_quote() from public, anon, authenticated;
drop trigger if exists quotes_charge_lead on public.quotes;
create trigger quotes_charge_lead before insert on public.quotes for each row execute function public.charge_lead_on_quote();

-- What quoting this lead will cost the signed-in vendor; null when nothing will be charged.
create or replace function public.my_lead_price(p_lead_id uuid)
returns integer language plpgsql stable security definer set search_path = public as $$
declare l public.vendor_leads; v_uid uuid := auth.uid(); v_price integer;
begin
  if v_uid is null then
    raise exception 'not_signed_in' using errcode = '42501';
  end if;
  select * into l from public.vendor_leads where id = p_lead_id;
  if l.id is null or not exists (select 1 from public.vendor_profiles where id = l.vendor_profile_id and user_id = v_uid) then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  if not public.feature_on('lead_pricing')
     or exists (select 1 from public.credit_ledger where idempotency_key = 'lead:' || p_lead_id::text || ':' || v_uid::text) then
    return null;
  end if;
  v_price := public.price_of('lead_' || public.lead_price_group((select category_slug from public.requests where id = l.request_id)));
  return nullif(v_price, 0);
end;
$$;
revoke all on function public.my_lead_price(uuid) from public, anon;
grant execute on function public.my_lead_price(uuid) to authenticated, service_role;

create or replace function public.admin_list_price_groups()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('slug', g.category_slug, 'name', coalesce(c.name, g.category_slug), 'group', g.group_key,
      'changed_at', case when g.updated_by is not null then g.updated_at end,
      'changed_by', (select split_part(u.email, '@', 1) from auth.users u where u.id = g.updated_by)) order by g.category_slug)
    from public.category_price_groups g left join public.categories c on c.slug = g.category_slug), '[]'::jsonb);
end;
$$;
revoke all on function public.admin_list_price_groups() from public, anon;
grant execute on function public.admin_list_price_groups() to authenticated, service_role;

create or replace function public.admin_save_category_group(p_slug text, p_group text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_reason text := left(btrim(coalesce(p_reason, '')), 300); v_old text;
begin
  if auth.uid() is null or not public.has_admin_role(array['admin_super']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if length(v_reason) < 10 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  select group_key into v_old from public.category_price_groups where category_slug = p_slug for update;
  if v_old is null or p_group not in ('everyday', 'home_trades', 'larger_jobs') then
    raise exception 'price_unknown' using errcode = '22023';
  end if;
  if v_old <> p_group then
    update public.category_price_groups set group_key = p_group, updated_by = auth.uid(), updated_at = timezone('utc', now()) where category_slug = p_slug;
    perform public.price_record_change('category:' || p_slug, v_old, p_group, v_reason);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.admin_save_category_group(text, text, text) from public, anon;
grant execute on function public.admin_save_category_group(text, text, text) to authenticated, service_role;

notify pgrst, 'reload schema';
