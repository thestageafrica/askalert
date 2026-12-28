-- Down for 20261211000423_club_staff_tools.sql
do $do$
declare c record; v_def text;
begin
  for c in select * from (values
    ('public.admin_move_club_batch(uuid,text,text)', $x$if v_from is null or not public.club_move_allowed(v_from, p_to) or p_to in ('ORDERED', 'IN_TRANSIT', 'ARRIVED_HUB', 'READY') then$x$, $x$if v_from is null or not public.club_move_allowed(v_from, p_to) then$x$),
    ('public.admin_open_club_window(uuid)', $x$union select user_id from public.club_watchers union select user_id from public.club_wishes where product_id = b.product_id loop$x$, $x$union select user_id from public.club_watchers loop$x$),
    ('public.admin_close_club_window(uuid,text,text)', $x$status in ('paid', 'refund_due') and p_rule = 'extend' loop$x$, $x$status in ('paid', 'refund_due') loop$x$),
    ('public.admin_add_club_milestone(uuid,text,text,date,date)', $x$where batch_id = p_batch and status = 'paid' and v_to is null loop$x$, $x$where batch_id = p_batch and status = 'paid' loop$x$)
  ) as x(fn, was, becomes) loop
    v_def := replace(pg_get_functiondef(c.fn::regprocedure), chr(13), '');
    if position(replace(c.was, chr(13), '') in v_def) = 0 then raise exception '% did not match', c.fn; end if;
    execute replace(v_def, replace(c.was, chr(13), ''), replace(c.becomes, chr(13), ''));
  end loop;
end $do$;
drop trigger if exists club_status_notice on public.club_batches;
drop function if exists public.club_status_notice();
drop function if exists public.club_tell_batch(uuid, uuid, text, text, text);
drop function if exists public.admin_club_list(text, jsonb, integer, boolean);
drop function if exists public.admin_club_editor(uuid);
drop function if exists public.admin_club_preview(uuid);
drop function if exists public.admin_duplicate_club(text, uuid);
drop function if exists public.admin_publish_club_batch(uuid, boolean);
create or replace function public.admin_list_club_batches()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_money boolean;
begin
  perform public.club_staff();
  v_money := public.has_admin_role(array['admin_super', 'admin_finance']);
  return jsonb_build_object('money', v_money,
    'suppliers', case when v_money then coalesce((select jsonb_agg(to_jsonb(s) order by s.name) from public.club_suppliers s), '[]'::jsonb) else '[]'::jsonb end,
    'products', coalesce((select jsonb_agg(to_jsonb(p) - case when v_money then '' else 'supplier_id' end order by p.name) from public.club_products p), '[]'::jsonb),
    'batches', coalesce((select jsonb_agg(
        case when v_money then to_jsonb(b) else to_jsonb(b) - array['cost', 'price', 'rate_kobo_per_usd', 'rate_source', 'fx_buffer_pct'] end
        || jsonb_build_object('product_name', p.name) order by b.created_at desc)
      from public.club_batches b join public.club_products p on p.id = b.product_id), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_list_club_batches() from public, anon;
grant execute on function public.admin_list_club_batches() to authenticated, service_role;

delete from public.price_settings where key = 'club_export_rows';

notify pgrst, 'reload schema';
