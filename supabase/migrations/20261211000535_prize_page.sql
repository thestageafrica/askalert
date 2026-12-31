-- One answer for the new Prize Draw page. my_prize stays exactly as it is, and this reads it: how tickets are earned, the seed, the public
-- number, the draw and the winner do not change. It adds the server's time, the rule in numbers, the public value of a finished draw, a draw that
-- has not opened yet, and the last three finished draws. A name is given only where the public results page gives it.
-- Down: supabase/rollbacks/20261211000535_prize_page.down.sql

create function public.my_prize_page(p_mode text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_prize jsonb := public.my_prize(p_mode); v_now timestamptz := timezone('utc', now()); v_id uuid;
begin
  if auth.uid() is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if not public.feature_on('prize_draw_enabled') then return jsonb_build_object('on', false); end if;
  v_id := (v_prize ->> 'id')::uuid;
  return jsonb_build_object('on', true, 'now', v_now,
    'prize', case when v_id is not null then v_prize || (select jsonb_build_object('per', c.entries_per_referrals, 'min_job_kobo', c.min_job_value_kobo, 'drand_value', d.drand_value)
        from public.prize_campaigns c left join public.prize_draws d on d.campaign_id = c.id and d.status = 'DRAWN' where c.id = v_id) end,
    'upcoming', case when v_id is null then (select jsonb_build_object('title', c.title, 'value_kobo', c.prize_value_kobo, 'starts_at', c.starts_at, 'ends_at', c.ends_at)
        from public.prize_campaigns c where c.status = 'LIVE' and c.starts_at > v_now and c.eligible_mode in (p_mode, 'both') order by c.starts_at limit 1) end,
    'past', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'drawn_at', x.run_at, 'ticket', coalesce(w.ticket_number, x.winning_ticket),
          'name', case when w.name_consent and w.status in ('VERIFIED', 'FULFILLED') and public.plug_person_active(w.user_id)
            then (select nullif(left(split_part(btrim(coalesce(p.display_name, '')), ' ', 1), 30), '') from public.profiles p where p.id = w.user_id) end) order by x.run_at desc), '[]'::jsonb)
        from (select c.id, c.title, d.run_at, d.winning_ticket from public.prize_campaigns c join public.prize_draws d on d.campaign_id = c.id
               where d.status = 'DRAWN' and c.status in ('DRAWN', 'FULFILLED') and c.id is distinct from v_id order by d.run_at desc limit 3) x
        left join lateral (select * from public.prize_winners y where y.campaign_id = x.id and y.status not in ('UNCLAIMED', 'FORFEITED') order by y.place desc limit 1) w on true));
end;
$$;
revoke all on function public.my_prize_page(text) from public, anon;
grant execute on function public.my_prize_page(text) to authenticated;
