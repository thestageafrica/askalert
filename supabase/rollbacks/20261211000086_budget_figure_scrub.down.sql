-- Rollback of 86. Puts back the rewritten rows (which gives vendors the figures again) and the 84 trigger.
drop trigger if exists zz_requests_hide_budget_figure on public.requests;
drop function if exists public.requests_hide_budget_figure();

create or replace function public.vendor_leads_strip_budget()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.payload := public.vendor_safe_json(new.payload);
  return new;
end;
$$;

do $$
begin
  if to_regclass('public.budget_scrub86_backup') is null then
    return;
  end if;
  update public.vendor_leads t set payload = b.old
    from public.budget_scrub86_backup b where b.surface = 'lead' and b.row_id = t.id;
  update public.requests t set need_payload = t.need_payload || jsonb_build_object('summary', b.old)
    from public.budget_scrub86_backup b where b.surface = 'request_summary' and b.row_id = t.id;
  update public.messages t set body = b.old->>'body', body_summary = b.old->>'body_summary'
    from public.budget_scrub86_backup b where b.surface = 'chat' and b.row_id = t.id;
  update public.notifications t set title = b.old->>'title', body = b.old->>'body', data = nullif(b.old->'data', 'null'::jsonb)
    from public.budget_scrub86_backup b where b.surface = 'notification' and b.row_id = t.id;
  update public.whatsapp_outbox t set payload = b.old
    from public.budget_scrub86_backup b where b.surface = 'whatsapp' and b.row_id = t.id;
end;
$$;

drop table if exists public.budget_scrub86_backup;
delete from public.app_settings where key = 'budget.scrub86';
drop function if exists public.budget_figure_scrub();
drop function if exists public.budget_figure_report();
drop function if exists public.budget_figure_rows();
drop function if exists public.budget_row_request(text);
drop function if exists public.budget_vendor_prices(uuid, uuid);
drop function if exists public.budget_figures(uuid);
drop function if exists public.budget_figure_hide_json(jsonb, bigint[], text);
drop function if exists public.budget_figure_hide_text(text, bigint[]);
drop function if exists public.budget_figure_pattern(bigint);
