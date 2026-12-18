-- "AC repair" is written "AC repair" on every channel. A label made from a service slug comes out as "Ac Repair" (initcap), and
-- many database functions make labels that way. Instead of changing each of them, the notices they write pass through
-- display_label once, as they are stored: the in-app notice, the delivery rows that WhatsApp, push and email are sent from,
-- and the request event the Choose message is read from. The list is the one in packages/core/src/display-label.ts.
-- Only the capitalised whole word is changed ("Ac", "Tv", "Cctv", "Dstv"). Down: supabase/rollbacks/20261211000113_acronyms_in_notices.down.sql

create or replace function public.display_label(p_text text)
returns text
language sql
immutable
as $$
  select regexp_replace(regexp_replace(regexp_replace(regexp_replace(p_text,
    '\mAc\M', 'AC', 'g'), '\mTv\M', 'TV', 'g'), '\mCctv\M', 'CCTV', 'g'), '\mDstv\M', 'DSTV', 'g');
$$;

create or replace function public.notices_display_label()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_table_name = 'request_events' then
    if jsonb_typeof(new.data) = 'object' then
      if jsonb_typeof(new.data->'title') = 'string' then
        new.data := jsonb_set(new.data, '{title}', to_jsonb(public.display_label(new.data->>'title')));
      end if;
      if jsonb_typeof(new.data->'body') = 'string' then
        new.data := jsonb_set(new.data, '{body}', to_jsonb(public.display_label(new.data->>'body')));
      end if;
    end if;
  else
    new.title := public.display_label(new.title);
    new.body := public.display_label(new.body);
  end if;
  return new;
end;
$$;

drop trigger if exists notices_display_label_trg on public.notifications;
create trigger notices_display_label_trg before insert on public.notifications
  for each row execute function public.notices_display_label();
drop trigger if exists notices_display_label_trg on public.buyer_update_deliveries;
create trigger notices_display_label_trg before insert on public.buyer_update_deliveries
  for each row execute function public.notices_display_label();
drop trigger if exists notices_display_label_trg on public.request_events;
create trigger notices_display_label_trg before insert on public.request_events
  for each row execute function public.notices_display_label();
