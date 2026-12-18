-- Name an open lead for the vendor who owns it: the buyer's first name and the request title as a vendor may read it
-- (no budget figure, no phone number). Used by "Which lead is this for?".
-- Down: supabase/rollbacks/20261211000094_whatsapp_lead_label.down.sql
create or replace function public.whatsapp_lead_label_for(p_identity_id uuid, p_lead_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_party text;
  v_title text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only';
  end if;
  select nullif(split_part(btrim(coalesce(p.display_name, '')), ' ', 1), ''),
         left(public.budget_figure_hide_text(public.vendor_safe_text(
           coalesce(nullif(btrim(r.need_payload->>'title'), ''),
                    nullif(btrim(split_part(coalesce(r.need_payload->>'summary', ''), E'\n', 1)), ''),
                    nullif(initcap(replace(coalesce(r.category_slug, ''), '-', ' ')), ''),
                    'your request')),
           public.budget_figures(r.id)), 60)
    into v_party, v_title
    from public.vendor_leads vl
    join public.vendor_whatsapp_links l on l.vendor_profile_id = vl.vendor_profile_id and l.identity_id = p_identity_id
    join public.requests r on r.id = vl.request_id
    left join public.profiles p on p.id = r.buyer_user_id
   where vl.id = p_lead_id
   limit 1;
  if not found then
    return null;
  end if;
  return jsonb_build_object('party', v_party, 'title', v_title);
end;
$$;
revoke all on function public.whatsapp_lead_label_for(uuid, uuid) from public, anon, authenticated;
grant execute on function public.whatsapp_lead_label_for(uuid, uuid) to service_role;
