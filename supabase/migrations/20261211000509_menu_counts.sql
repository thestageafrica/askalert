-- Numbers beside the menu items: what waits for staff on each admin page, and which of a buyer's requests have news.
-- Down: supabase/rollbacks/20261211000509_menu_counts.down.sql

-- When a staff member last opened a page that only lists new things. A page with a queue does not need this: its number goes down when the work is done.
create table public.admin_page_seen (
  user_id uuid not null references auth.users(id) on delete cascade,
  page text not null check (page in ('/requests', '/bookings', '/users')),
  seen_at timestamptz not null default timezone('utc', now()),
  primary key (user_id, page)
);
alter table public.admin_page_seen enable row level security;
create policy admin_page_seen_none on public.admin_page_seen for all to authenticated using (false) with check (false);
revoke all on public.admin_page_seen from anon, authenticated;

create function public.admin_page_opened(p_page text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']) then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  if p_page is null or p_page not in ('/requests', '/bookings', '/users') then raise exception 'invalid_page' using errcode = '22023'; end if;
  insert into public.admin_page_seen (user_id, page) values (auth.uid(), p_page)
  on conflict (user_id, page) do update set seen_at = timezone('utc', now());
end;
$$;
revoke all on function public.admin_page_opened(text) from public, anon;
grant execute on function public.admin_page_opened(text) to authenticated;

-- Numbers only: no name, no reference and no amount. "waiting" is work to do, "fresh" is new since this person last looked.
create function public.admin_menu_counts()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_now timestamptz := timezone('utc', now());
  v_desk boolean := public.has_admin_role(array['admin_super', 'admin_operations', 'admin_support', 'admin_readonly']);
  v_money boolean := public.has_admin_role(array['admin_super', 'admin_operations', 'admin_finance', 'admin_readonly']);
  v_waiting jsonb := '{}'::jsonb;
  v_fresh jsonb := '{}'::jsonb;
  v_tabs jsonb := '{}'::jsonb;
begin
  if not (v_desk or v_money) then raise exception 'permission_denied' using errcode = '42501'; end if;

  -- Support messages follow the same rule as the inbox: finance counts only those about money.
  v_tabs := jsonb_build_object('inbox', (
    select count(*) from public.support_desk d
      left join public.support_tickets t on t.id = d.ticket_id
      left join public.claims c on c.id = d.claim_id
     where d.waiting_since is not null
       and (t.status in ('open', 'in_progress') or c.status in ('open', 'under_review'))
       and public.support_staff_sees(case when d.ticket_id is null then 'claim' else 'ticket' end, coalesce(d.ticket_id, d.claim_id))));

  if v_money then
    v_waiting := v_waiting || jsonb_build_object(
      '/payments', (select count(distinct r.payment_id) from public.refunds r where r.status = 'processing'),
      '/payouts', (select count(*) from public.payouts p where p.status = 'failed'
                      or (p.status = 'pending' and not p.frozen and p.carried_by is null and p.eligible_at <= v_now))
                + case when v_desk then (select count(*) from public.vendor_bank_checks b where b.status = 'pending_review') else 0 end);
  end if;

  if v_desk then
    v_tabs := v_tabs || jsonb_build_object(
      'issues', (select count(*) from public.claims c where c.booking_id is not null and c.status in ('open', 'under_review')),
      'claims', (select count(*) from public.claims c where c.booking_id is null and c.status in ('open', 'under_review')),
      'money', (select count(*) from public.job_price_cases c where c.status = 'open')
             + (select count(*) from public.refund_requests q where q.status = 'pending')
             + (select count(*) from public.chat_payment_flags f where f.status = 'open'),
      'visits', (select count(*) from public.visit_cases c where c.status = 'open'),
      'appeals', (select count(*) from public.booking_appeals a where a.status = 'open'),
      'chat-reports', (select count(*) from public.conversation_abuse_reports r where r.status = 'open'),
      'mistakes', (select count(*) from public.chat_mistake_reports r where r.status = 'open'));
    v_waiting := v_waiting || jsonb_build_object(
      '/vendors', (select count(*) from public.vendor_profiles p where p.status::text = 'pending_review'),
      '/avatars', (select count(*) from public.profile_avatars a where a.status = 'needs_review'),
      '/visit-photos', (select count(*) from public.visit_safety_checks c where c.status = 'buyer_rejected' and c.report_reviewed_at is null)
                     + (select count(*) from public.visit_safety_checks c join public.bookings b on b.id = c.booking_id
                         where c.status in ('awaiting_review', 'not_scanned') and c.deleted_at is null and b.current_stage in ('visit', 'service')),
      '/messages-review', (select count(*) from public.moderation_reviews r where r.state = 'needs_person'),
      '/media-checks', (select count(*) from public.chat_attachments a where a.status in ('review', 'not_scanned') and a.message_id is not null and a.removed_at is null)
                     + (select count(*) from public.message_media m where m.check_status in ('review', 'not_scanned') and m.status = 'stored')
                     + (select count(*) from public.vendor_portfolio i where i.status in ('review', 'not_scanned') and i.removed_at is null),
      '/ratings', (select count(*) from public.reviews rv where rv.checked_at is null and rv.hidden_at is null
                     and exists (select 1 from public.claims c where c.booking_id = rv.booking_id)),
      '/club', (select count(*) from public.club_product_requests q where q.status = 'new') + (select count(*) from public.club_claims c where c.status = 'open'),
      '/plug', (select count(*) from public.plug_reviews r where r.status = 'OPEN'));
    v_fresh := jsonb_build_object(
      '/requests', (select count(*) from public.requests r where r.created_at > coalesce((select s.seen_at from public.admin_page_seen s where s.user_id = auth.uid() and s.page = '/requests'), v_now - interval '1 day')),
      '/bookings', (select count(*) from public.bookings b where b.created_at > coalesce((select s.seen_at from public.admin_page_seen s where s.user_id = auth.uid() and s.page = '/bookings'), v_now - interval '1 day')),
      '/users', (select count(*) from public.profiles p where p.created_at > coalesce((select s.seen_at from public.admin_page_seen s where s.user_id = auth.uid() and s.page = '/users'), v_now - interval '1 day')));
  end if;

  -- A dispute has a claim and an inbox row. The menu number counts it once: tickets from the inbox, claims from their own desks.
  v_waiting := v_waiting || jsonb_build_object('/disputes', case when v_desk then
      (select count(*) from public.support_desk d join public.support_tickets t on t.id = d.ticket_id where d.waiting_since is not null and t.status in ('open', 'in_progress'))
      + (select coalesce(sum(e.value::text::integer), 0) from jsonb_each(v_tabs - 'inbox') e)
    else (v_tabs ->> 'inbox')::integer end);
  return jsonb_build_object('waiting', v_waiting, 'fresh', v_fresh, 'disputes', v_tabs);
end;
$$;
revoke all on function public.admin_menu_counts() from public, anon;
grant execute on function public.admin_menu_counts() to authenticated;

-- The request a notice is about, only when the notice opens that request.
create function public.notice_request_id(p_url text)
returns uuid language sql immutable set search_path = public as $$
  select substring(p_url from '/app/request/[^?#]*\?(?:[^#]*&)?id=([0-9a-fA-F-]{36})(?:[&#]|$)')::uuid;
$$;
revoke all on function public.notice_request_id(text) from public, anon, authenticated;

create function public.my_request_news()
returns uuid[] language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  return coalesce((select array_agg(distinct r.id)
    from public.notifications n join public.requests r on r.id = public.notice_request_id(n.url) and r.buyer_user_id = auth.uid()
   where n.user_id = auth.uid()::text and n.read_at is null and n.url like '%/app/request/%'), '{}');
end;
$$;
revoke all on function public.my_request_news() from public, anon;
grant execute on function public.my_request_news() to authenticated;

-- Opening the request is reading its news.
create function public.my_request_opened(p_request_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  update public.notifications n set read_at = timezone('utc', now())
   where n.user_id = auth.uid()::text and n.read_at is null
     and n.url like '%/app/request/%' and public.notice_request_id(n.url) = p_request_id;
end;
$$;
revoke all on function public.my_request_opened(uuid) from public, anon;
grant execute on function public.my_request_opened(uuid) to authenticated;
-- A notice that opens a buyer's request belongs to the buyer side, whatever its event is called.
-- "Vendors contacted" was filed under vendor, so a buyer never saw it in their bell.
create or replace function pg_temp.patch(p_sig text, p_pairs text[]) returns void language sql as $$
  select public.migration_patch('509', p_sig, p_pairs);
$$;
select pg_temp.patch('public.notifications_set_mode()', array[
  $a$  if new.mode is null then
$a$, $b$  if new.url ~ '^/app/request/' then
    new.mode := 'buyer';
  elsif new.mode is null then
$b$]);
notify pgrst, 'reload schema';
