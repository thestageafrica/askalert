-- Down for 20261211000443_vendor_cards.sql.
drop function public.buyer_shortlist_vendor(uuid, uuid, boolean);
drop function public.buyer_saved_vendors();
drop function public.buyer_save_vendor(uuid, boolean);
drop function public.vendor_my_card();
drop function public.vendor_public_page(uuid, timestamptz);
drop function public.buyer_request_vendors(uuid);
drop function public.vendor_card(uuid);
drop function public.vendor_open_today(jsonb, date[]);
drop function public.user_vendor_blocked(uuid, uuid);
drop table public.buyer_shortlist;
