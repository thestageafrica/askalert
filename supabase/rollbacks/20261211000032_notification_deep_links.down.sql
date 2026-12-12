create or replace function public.notifications_fix_link()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.url := public.notification_fixed_link(new.url, new.data);
  return new;
end;
$$;
drop function if exists public.notification_deep_link(text, text, jsonb);
