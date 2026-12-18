-- Migration 84 found the buyer's limit by the word "budget". This one looks for the figure itself, for each request's
-- real values, in every stored text a vendor can read: lead rows, request summaries, chat lines written by the system,
-- vendor notifications (the app list, push and status emails are made from them) and vendor WhatsApp messages.
--   * A figure that equals this vendor's own price on the request is their price, not a leak: left alone.
--   * What a buyer or a vendor typed in the chat is their own message: counted, not rewritten.
--   * WhatsApp messages already sent cannot be recalled: counted, the record is left as it was.
--   * A row that names no request is counted as "unlinked", not rewritten.
-- Counts only: app_settings key budget.scrub86, or select * from public.budget_figure_report().
-- Down: supabase/rollbacks/20261211000086_budget_figure_scrub.down.sql

-- 45000 also as 45,000 / 45 000 / 45k / 45 thousand / ₦45,000 / N45,000 / NGN 45000 / 4500000 (kobo).
create or replace function public.budget_figure_pattern(p_naira bigint)
returns text
language sql
immutable
set search_path = public
as $$
  select '(?<![0-9A-Za-z])(?<![0-9][,.])((₦|NGN|N) ?)?((' || concat_ws('|',
      p_naira::text,
      to_char(p_naira, 'FM999,999,999,999'),
      replace(to_char(p_naira, 'FM999,999,999,999'), ',', ' '),
      (p_naira * 100)::text
    ) || ')(\.00)?' ||
    case when p_naira % 100 = 0
      then '|' || replace(rtrim(to_char(p_naira / 1000.0, 'FM999999990.9'), '.'), '.', '\.') || ' ?(k|thousand)' else '' end ||
    case when p_naira >= 100000 and p_naira % 10000 = 0
      then '|' || replace(rtrim(to_char(p_naira / 1000000.0, 'FM999990.99'), '.'), '.', '\.') || ' ?(m|million)' else '' end ||
    ')(?![0-9A-Za-z])(?![,.][0-9])';
$$;

create or replace function public.budget_figure_hide_text(p_text text, p_values bigint[])
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v bigint;
  r text := p_text;
begin
  foreach v in array coalesce(p_values, '{}') loop
    r := regexp_replace(r, public.budget_figure_pattern(v), '[amount hidden]', 'gi');
  end loop;
  return r;
end;
$$;

-- Strings are rewritten; a bare number equal to the figure is dropped unless its key names a price or a count.
create or replace function public.budget_figure_hide_json(p jsonb, p_values bigint[], p_key text default '')
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
begin
  if p_key ~* '(id|ids|url|ref|wamid)$' then
    return p;
  end if;
  case jsonb_typeof(p)
    when 'object' then
      return coalesce((select jsonb_object_agg(e.key, public.budget_figure_hide_json(e.value, p_values, e.key))
        from jsonb_each(p) e), '{}'::jsonb);
    when 'array' then
      return coalesce((select jsonb_agg(public.budget_figure_hide_json(a.value, p_values, p_key) order by a.ordinality)
        from jsonb_array_elements(p) with ordinality a), '[]'::jsonb);
    when 'string' then
      return to_jsonb(public.budget_figure_hide_text(p #>> '{}', p_values));
    when 'number' then
      if p_key !~* '(quote|price|amount|total|fee|quantity|count|version)'
         and exists (select 1 from unnest(p_values) v where (p #>> '{}')::numeric in (v, v * 100)) then
        return 'null'::jsonb;
      end if;
      return p;
    else
      return p;
  end case;
end;
$$;

-- The buyer's figures for a request, in naira. Under ₦1,000 would match half of everything, so it is left out.
create or replace function public.budget_figures(p_request_id uuid)
returns bigint[]
language sql
stable
set search_path = public
as $$
  select coalesce(array_agg(distinct x.naira), '{}') from (
    select r.budget_max_minor::bigint / 100 as naira from public.requests r where r.id = p_request_id
    union all
    select r.budget_min_minor::bigint / 100 from public.requests r where r.id = p_request_id
    union all
    select round(replace(j.t, ',', '')::numeric / j.div)::bigint
      from public.requests r,
      lateral (values
        (r.need_payload->>'budgetMaxMinor', 100), (r.need_payload->>'budgetMinMinor', 100),
        (r.need_payload->'structured'->>'budgetMaxMinor', 100), (r.need_payload->'structured'->>'budgetMinMinor', 100),
        (r.need_payload->'structured'->'attributes'->>'budget', 1)
      ) j(t, div)
     where r.id = p_request_id and j.t ~ '^[0-9][0-9,]{0,14}$'
  ) x where x.naira >= 1000;
$$;

-- This vendor's own prices on a request, in naira.
create or replace function public.budget_vendor_prices(p_request_id uuid, p_vendor_profile_id uuid)
returns bigint[]
language sql
stable
set search_path = public
as $$
  with rows_of as (
    select to_jsonb(q) as j from public.quotes q
     where q.request_id = p_request_id and q.vendor_profile_id = p_vendor_profile_id
    union all
    select to_jsonb(l) - 'payload' from public.vendor_leads l
     where l.request_id = p_request_id and l.vendor_profile_id = p_vendor_profile_id
    union all
    select to_jsonb(b) from public.bookings b join public.quotes q on q.id = b.quote_id
     where q.request_id = p_request_id and b.vendor_profile_id = p_vendor_profile_id
    union all
    select to_jsonb(jq) from public.booking_job_quotes jq
      join public.bookings b on b.id = jq.booking_id
      join public.quotes q on q.id = b.quote_id
     where q.request_id = p_request_id and b.vendor_profile_id = p_vendor_profile_id
  )
  select coalesce(array_agg(distinct (e.value #>> '{}')::bigint / 100), '{}')
    from rows_of, lateral jsonb_each(rows_of.j) e
   where e.key ~ '_minor$' and jsonb_typeof(e.value) = 'number';
$$;

-- The request a row is about, from the ids written in it (lead, request, quote, booking, chat or message).
create or replace function public.budget_row_request(p_text text)
returns uuid
language sql
stable
set search_path = public
as $$
  with ids as (
    select distinct m[1]::uuid as id
      from regexp_matches(coalesce(p_text, ''), '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})', 'gi') m
  )
  select x.request_id from (
    select l.request_id, 1 as o from ids join public.vendor_leads l on l.id = ids.id
    union all select r.id, 2 from ids join public.requests r on r.id = ids.id
    union all select q.request_id, 3 from ids join public.quotes q on q.id = ids.id
    union all select q.request_id, 4 from ids join public.bookings b on b.id = ids.id join public.quotes q on q.id = b.quote_id
    union all select c.request_id, 5 from ids join public.conversations c on c.id = ids.id
    union all select c.request_id, 6 from ids join public.messages m on m.id = ids.id join public.conversations c on c.id = m.conversation_id
  ) x where x.request_id is not null order by x.o limit 1;
$$;

-- Every vendor-readable row that carries a figure, and what kind of hit it is. Ids only, never text.
create or replace function public.budget_figure_rows()
returns table (surface text, kind text, row_id uuid, hide bigint[])
language sql
stable
security definer
set search_path = public
as $$
  with candidates as (
    select 'lead' as surface, l.id as row_id, l.vendor_profile_id, l.request_id, l.payload as content, 'system' as author
      from public.vendor_leads l
    union all
    select 'request_summary', r.id, null::uuid, r.id, to_jsonb(r.need_payload->>'summary'), 'system'
      from public.requests r where r.need_payload->>'summary' is not null
    union all
    select 'chat', m.id, cp.vendor_profile_id, c.request_id, to_jsonb(concat_ws(E'\n', m.body, m.body_summary)),
           case when m.sender_role in ('buyer', 'vendor') then m.sender_role || '_typed' else 'system' end
      from public.messages m
      join public.conversations c on c.id = m.conversation_id and c.kind = 'buyer_vendor'
      left join lateral (
        select p.vendor_profile_id from public.conversation_participants p
         where p.conversation_id = c.id and p.role = 'vendor' limit 1
      ) cp on true
    union all
    select 'notification', n.id, vp.id, public.budget_row_request(concat_ws(' ', n.url, n.data::text, n.dedupe_key)),
           jsonb_build_object('title', n.title, 'body', n.body, 'data', n.data), 'system'
      from public.notifications n
      join public.vendor_profiles vp on vp.user_id::text = n.user_id
     where n.url like '/vendor%' or n.mode = 'vendor'
    union all
    select 'whatsapp', o.id, v.vendor_profile_id, q.request_id, o.payload,
           case when o.status = 'sent' or o.provider_wamid is not null then 'sent' else 'system' end
      from public.whatsapp_outbox o
      join lateral (
        select x.vendor_profile_id from (
          select l.vendor_profile_id from public.vendor_leads l where l.identity_id = o.identity_id
          union all select w.vendor_profile_id from public.vendor_whatsapp_links w where w.identity_id = o.identity_id
          union all select vp.id from public.whatsapp_identities i join public.vendor_profiles vp on vp.user_id = i.user_id
                     where i.id = o.identity_id
        ) x limit 1
      ) v on true
      cross join lateral (
        select public.budget_row_request(concat_ws(' ', o.idempotency_key, o.payload::text)) as request_id
      ) q
      -- A number can be a buyer and a vendor: what went to the buyer of that request may say their own budget.
     where not exists (
       select 1 from public.requests r
        where r.id = q.request_id
          and (r.whatsapp_identity_id = o.identity_id
            or r.buyer_user_id = (select i.user_id from public.whatsapp_identities i where i.id = o.identity_id))
     )
  ),
  figured as (
    select c.*,
           case when c.request_id is not null then public.budget_figures(c.request_id)
             else (select coalesce(array_agg(distinct f), '{}') from public.vendor_leads l,
                     lateral unnest(public.budget_figures(l.request_id)) f
                    where l.vendor_profile_id = c.vendor_profile_id)
           end as figures
      from candidates c
  ),
  hits as (
    select f.*,
           (select coalesce(array_agg(x), '{}') from unnest(f.figures) x
             where f.request_id is null or f.vendor_profile_id is null
                or x <> all (public.budget_vendor_prices(f.request_id, f.vendor_profile_id))) as hide
      from figured f
     where cardinality(f.figures) > 0
       and public.budget_figure_hide_json(f.content, f.figures) is distinct from f.content
  )
  select h.surface,
         case
           when public.budget_figure_hide_json(h.content, h.hide) is not distinct from h.content then 'vendor_own_price'
           when h.author = 'sent' then 'already_sent'
           when h.author in ('buyer_typed', 'vendor_typed') then h.author
           when h.request_id is null then 'unlinked'
           else 'to_scrub'
         end,
         h.row_id, h.hide
    from hits h;
$$;

create or replace function public.budget_figure_report()
returns table (surface text, kind text, rows bigint)
language sql
stable
security definer
set search_path = public
as $$
  select f.surface, f.kind, count(*) from public.budget_figure_rows() f group by 1, 2 order by 1, 2;
$$;

-- What was rewritten, as it was, so the rollback can put it back. Nobody reads it through the API; drop it once checked.
create table if not exists public.budget_scrub86_backup (
  surface  text not null,
  row_id   uuid not null,
  old      jsonb not null,
  taken_at timestamptz not null default timezone('utc', now()),
  primary key (surface, row_id)
);
alter table public.budget_scrub86_backup enable row level security;
revoke all on table public.budget_scrub86_backup from public, anon, authenticated;

create or replace function public.budget_figure_scrub()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  h record;
  v_before jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) into v_before from public.budget_figure_report() t;

  for h in select * from public.budget_figure_rows() f where f.kind = 'to_scrub' loop
    if h.surface = 'lead' then
      insert into public.budget_scrub86_backup (surface, row_id, old)
        select h.surface, l.id, l.payload from public.vendor_leads l where l.id = h.row_id on conflict do nothing;
      update public.vendor_leads set payload = public.budget_figure_hide_json(payload, h.hide) where id = h.row_id;
    elsif h.surface = 'request_summary' then
      insert into public.budget_scrub86_backup (surface, row_id, old)
        select h.surface, r.id, to_jsonb(r.need_payload->>'summary') from public.requests r where r.id = h.row_id on conflict do nothing;
      -- summaryAuto off, or the summary would be rebuilt from the same words and put the figure back.
      update public.requests
         set need_payload = need_payload || jsonb_build_object(
               'summary', public.budget_figure_hide_text(need_payload->>'summary', h.hide), 'summaryAuto', false)
       where id = h.row_id;
    elsif h.surface = 'chat' then
      insert into public.budget_scrub86_backup (surface, row_id, old)
        select h.surface, m.id, jsonb_build_object('body', m.body, 'body_summary', m.body_summary)
          from public.messages m where m.id = h.row_id on conflict do nothing;
      update public.messages
         set body = public.budget_figure_hide_text(body, h.hide),
             body_summary = public.budget_figure_hide_text(body_summary, h.hide)
       where id = h.row_id;
    elsif h.surface = 'notification' then
      insert into public.budget_scrub86_backup (surface, row_id, old)
        select h.surface, n.id, jsonb_build_object('title', n.title, 'body', n.body, 'data', n.data)
          from public.notifications n where n.id = h.row_id on conflict do nothing;
      update public.notifications
         set title = public.budget_figure_hide_text(title, h.hide),
             body = public.budget_figure_hide_text(body, h.hide),
             data = public.budget_figure_hide_json(data, h.hide)
       where id = h.row_id;
    elsif h.surface = 'whatsapp' then
      insert into public.budget_scrub86_backup (surface, row_id, old)
        select h.surface, o.id, o.payload from public.whatsapp_outbox o where o.id = h.row_id on conflict do nothing;
      update public.whatsapp_outbox set payload = public.budget_figure_hide_json(payload, h.hide) where id = h.row_id;
    end if;
  end loop;

  return jsonb_build_object('before', v_before,
    'after', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.budget_figure_report() t));
end;
$$;

-- New text too: the buyer's own sentence may name the figure without the word "budget".
create or replace function public.requests_hide_budget_figure()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_values bigint[];
begin
  if new.need_payload->>'summary' is null then
    return new;
  end if;
  select coalesce(array_agg(x / 100), '{}') into v_values
    from unnest(array[new.budget_max_minor, new.budget_min_minor]::bigint[]) x where x >= 100000;
  new.need_payload := jsonb_set(new.need_payload, '{summary}',
    to_jsonb(public.budget_figure_hide_text(new.need_payload->>'summary', v_values)));
  return new;
end;
$$;
-- Named to fire after the trigger that writes the summary (Postgres runs them in name order).
drop trigger if exists zz_requests_hide_budget_figure on public.requests;
create trigger zz_requests_hide_budget_figure
  before insert or update on public.requests
  for each row execute function public.requests_hide_budget_figure();

create or replace function public.vendor_leads_strip_budget()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.payload := public.vendor_safe_json(new.payload);
  if new.request_id is not null then
    new.payload := public.budget_figure_hide_json(new.payload, array(
      select f from unnest(public.budget_figures(new.request_id)) f
       where f <> all (public.budget_vendor_prices(new.request_id, new.vendor_profile_id))));
  end if;
  return new;
end;
$$;

revoke all on function public.budget_figure_pattern(bigint) from public, anon, authenticated;
revoke all on function public.budget_figure_hide_text(text, bigint[]) from public, anon, authenticated;
revoke all on function public.budget_figure_hide_json(jsonb, bigint[], text) from public, anon, authenticated;
revoke all on function public.budget_figures(uuid) from public, anon, authenticated;
revoke all on function public.budget_vendor_prices(uuid, uuid) from public, anon, authenticated;
revoke all on function public.budget_row_request(text) from public, anon, authenticated;
revoke all on function public.budget_figure_rows() from public, anon, authenticated;
revoke all on function public.budget_figure_report() from public, anon, authenticated;
revoke all on function public.budget_figure_scrub() from public, anon, authenticated;
grant execute on function public.budget_figure_report() to service_role;

insert into public.app_settings (key, value)
values ('budget.scrub86', public.budget_figure_scrub())
on conflict (key) do update set value = excluded.value;
