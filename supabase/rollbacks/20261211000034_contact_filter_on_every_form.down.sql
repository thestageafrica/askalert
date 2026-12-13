do $$
declare t text;
begin
  foreach t in array array['quotes','quote_revisions','offers','requests','vendor_leads','vendor_rate_cards','reviews',
    'booking_change_requests','booking_extra_work','booking_visit_changes','booking_events','bookings','claims']
  loop
    execute format('drop trigger if exists zz_mask_contact on public.%I', t);
  end loop;
end;
$$;
create or replace function public.conversation_hub_mask_body(p_body text)
returns jsonb language sql immutable set search_path = public
as $$
  select jsonb_build_object('body', public.redact_contact_text(p_body),
    'filtered', public.redact_contact_text(p_body) is distinct from coalesce(p_body, ''));
$$;
drop function if exists public.mask_contact_columns();
drop function if exists public.mask_contact_keys(jsonb, boolean);
drop function if exists public.mask_contact_text(text);
