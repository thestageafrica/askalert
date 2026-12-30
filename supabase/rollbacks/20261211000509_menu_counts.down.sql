-- Takes back 20261211000509_menu_counts.sql
drop function if exists public.my_request_opened(uuid);
drop function if exists public.my_request_news();
drop function if exists public.notice_request_id(text);
drop function if exists public.admin_menu_counts();
drop function if exists public.admin_page_opened(text);
drop table if exists public.admin_page_seen;
CREATE OR REPLACE FUNCTION public.notifications_set_mode()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_vendor_url boolean := coalesce(new.url ~ '^/vendor(/|$)', false);
  v_vendor_evt boolean := new.event_type ~ '^(vendor|inspection_assigned|inspection_reassigned|lead_)'
                          or new.event_type in ('quote_accepted', 'quote_reopened', 'lead_reopened', 'new_lead');
begin
  if new.mode is null then
    new.mode := case when v_vendor_url or v_vendor_evt then 'vendor' else 'buyer' end;
  elsif new.mode = 'buyer' and v_vendor_url then
    new.mode := 'vendor';
  end if;
  return new;
end;
$function$;
notify pgrst, 'reload schema';
