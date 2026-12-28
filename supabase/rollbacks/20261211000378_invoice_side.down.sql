-- Undo 20261211000378_invoice_side.sql
CREATE OR REPLACE FUNCTION public.buyer_list_payments()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  -- The older function picks only the signed-in person's payments.
  v jsonb := public.buyer_list_payments_pre283();
begin
  return coalesce((
    select jsonb_agg(
             x.v || case when p.status in ('paid', 'partially_refunded', 'refunded') then
                      jsonb_build_object('paid_total_minor', public.payment_paid_figures(p.id)->'total_minor',
                                         'processing_fee_minor', public.payment_paid_figures(p.id)->'fee_minor')
                    else '{}'::jsonb end
             order by x.n)
      from jsonb_array_elements(v) with ordinality as x(v, n)
      join public.payments p on p.id = (x.v->>'id')::uuid
     where not (p.purpose = 'fee_topup' and p.status in ('paid', 'partially_refunded', 'refunded') and exists (
       select 1 from public.payments m where m.id = p.parent_payment_id and m.status in ('paid', 'partially_refunded', 'refunded')))
  ), '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_payment_invoice(p_payment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  -- Raises for anyone who may not see this invoice.
  v jsonb := public.get_payment_invoice_pre283(p_payment_id);
  p public.payments;
  f jsonb;
begin
  select * into p from public.payments where id = p_payment_id;
  if p.status in ('paid', 'partially_refunded', 'refunded')
     and (p.buyer_user_id = auth.uid() or public.is_admin() or public.is_service_role()) then
    f := public.payment_paid_figures(p.id);
    v := v || jsonb_build_object('processing_fee_minor', f->'fee_minor', 'paid_total_minor', f->'total_minor');
  end if;
  return v;
end;
$function$;

drop function if exists public.payment_side(uuid);
notify pgrst, 'reload schema';
