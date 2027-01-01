-- Undoes 20261211000558_mail_fields_support_badge.sql. Emails written with the newer fields would show them as written, so stop waiting emails first.

CREATE OR REPLACE FUNCTION public.rich_text_problem(p_text text, p_kind text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
declare m text[];
begin
  if p_text ~* '\m(escrow|held|holds?|holding|protected funds?|release funds?|safekeeping|paystack)\M' then return 'word_not_allowed'; end if;
  for m in select regexp_matches(p_text, '(!?)\[[^\n]*?\]\(([^()\s]*)\)', 'g') loop
    if m[1] = '!' then
      if m[2] !~ ('^' || p_kind || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$') then return 'image_not_ours'; end if;
    elsif m[2] !~* '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}([/?#][^\s<>"''\\]*)?$' and (m[2] !~ '^/[A-Za-z0-9._~/?=&#%-]*$' or m[2] like '//%') then return 'link_invalid';
    end if;
  end loop;
  if p_kind = 'mail' then
    for m in select regexp_matches(p_text, '\{([a-z_]{2,30})\}', 'g') loop
      if m[1] not in ('first_name', 'user_id') then return 'field_unknown'; end if;
    end loop;
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_mail_send(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid(); v_test boolean := coalesce((p ->> 'test')::boolean, false); a jsonb; v_id uuid; v_problem text; v_category text := p ->> 'category'; n integer := 0; v_start timestamptz := greatest(coalesce(nullif(p ->> 'starts_at', '')::timestamptz, now()), now()); v_hour integer;
begin
  perform public.mail_staff();
  if not public.feature_on('admin_mail_enabled') then raise exception 'mail_off' using errcode = '22023'; end if;
  if v_category is null or v_category not in ('account', 'offer') then raise exception 'category_invalid' using errcode = '22023'; end if;
  if v_category = 'offer' and not public.has_admin_role(array['admin_super', 'admin_operations']) then raise exception 'not_authorised' using errcode = '42501'; end if;
  if length(btrim(coalesce(p ->> 'subject', ''))) not between 1 and 120 or p ->> 'subject' ~ '[\r\n]' or length(btrim(coalesce(p ->> 'body', ''))) not between 1 and 20000 then raise exception 'text_invalid' using errcode = '22023'; end if;
  v_problem := coalesce(public.rich_text_problem(p ->> 'body', 'mail'), public.rich_text_problem(p ->> 'subject', 'mail'));
  if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
  if (select count(*) from regexp_matches(p ->> 'body', '!\[', 'g')) > 1 then raise exception 'one_picture' using errcode = '22023'; end if;
  a := case when v_test then jsonb_build_object('who', 'people', 'people', jsonb_build_array(v_uid)) else public.audience_clean(p -> 'audience') end;
  perform pg_advisory_xact_lock(hashtext('mail:' || v_uid));
  if a ->> 'who' = 'people' then
    n := jsonb_array_length(a -> 'people');
    if n > public.mail_setting('many_people', 20) and not public.has_admin_role(array['admin_super']) then raise exception 'too_many_for_role' using errcode = '42501'; end if;
  elsif not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
  -- Emails that one staff member may start in an hour. A super admin's audience is held back by the daily cap instead.
  select count(*) into v_hour from public.mail_recipients r join public.mails m on m.id = r.mail_id where m.created_by = v_uid and m.created_at > now() - interval '1 hour';
  if not public.has_admin_role(array['admin_super']) and v_hour + n > public.mail_setting('staff_hour', 30) then raise exception 'staff_limit' using errcode = '22023'; end if;
  insert into public.mails (subject, body, category, audience, is_test, starts_at, created_by, filled) values (case when v_test then left('[Test] ' || btrim(p ->> 'subject'), 120) else btrim(p ->> 'subject') end, btrim(p ->> 'body'), v_category, a, v_test, case when v_test then now() else v_start end, v_uid, a ->> 'who' = 'people') returning id into v_id;
  if a ->> 'who' = 'people' then
    insert into public.mail_recipients (mail_id, user_id, status, reason) select v_id, x.id, case when x.why is null then 'queued' else 'skipped' end, coalesce(x.why, '')
      from (select u::uuid as id, case when v_test then null else public.mail_blocked(u::uuid, v_category) end as why from jsonb_array_elements_text(a -> 'people') u) x where exists (select 1 from auth.users z where z.id = x.id);
    get diagnostics n = row_count;
    update public.mails set planned = n where id = v_id;
  end if;
  -- The audit row keeps a copy of the exact words that went out.
  insert into public.audit_log (actor, action, table_name, record_id, payload) values (v_uid::text, case when v_test then 'mail_test' else 'mail_sent' end, 'mails', v_id, jsonb_build_object('subject', btrim(p ->> 'subject'), 'body', btrim(p ->> 'body'), 'category', v_category, 'audience', a, 'people', n, 'starts_at', v_start));
  return jsonb_build_object('id', v_id, 'people', n);
end;
$function$;

CREATE OR REPLACE FUNCTION public.mail_claim(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_left integer; v jsonb;
begin
  perform public.mail_service();
  if not public.feature_on('admin_mail_enabled') then return '[]'; end if;
  perform public.mail_fill();
  update public.mails m set status = 'sent' where m.status = 'sending' and m.filled and not exists (select 1 from public.mail_recipients r where r.mail_id = m.id and r.status in ('queued', 'sending'));
  -- What is on its way counts too, so two runs together cannot go over the cap.
  v_left := public.mail_setting('daily_cap', 40) - public.mail_sent_today() - (select count(*)::integer from public.mail_recipients where status = 'sending' and claimed_at > now() - interval '10 minutes');
  if v_left <= 0 then return '[]'; end if;
  -- Someone who said no after the email was written does not get it.
  update public.mail_recipients r set status = 'skipped', reason = public.mail_blocked(r.user_id, m.category) from public.mails m
   where m.id = r.mail_id and r.status = 'queued' and m.starts_at <= now() and not m.is_test and r.id in (select id from public.mail_recipients where status = 'queued' order by created_at limit 200) and public.mail_blocked(r.user_id, m.category) is not null;
  with due as (
    select r.id from public.mail_recipients r join public.mails m on m.id = r.mail_id
     where m.starts_at <= now() and m.status in ('scheduled', 'sending') and (r.status = 'queued' or (r.status = 'sending' and r.claimed_at < now() - interval '10 minutes'))
     order by m.is_test desc, r.created_at limit least(greatest(p_limit, 1), 50, v_left) for update of r skip locked
  ), took as (update public.mail_recipients r set status = 'sending', claimed_at = now(), attempts = r.attempts + 1 from due where r.id = due.id returning r.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'user_id', t.user_id, 'email', u.email, 'first_name', coalesce(nullif(split_part(btrim(coalesce(p.display_name, '')), ' ', 1), ''), 'there'), 'code', coalesce(p.user_code, p.public_code, ''), 'subject', m.subject, 'body', m.body, 'category', m.category,
      'address', coalesce((select value ->> 'address' from public.app_settings where key = 'admin_mail'), ''))), '[]'::jsonb) into v
    from took t join public.mails m on m.id = t.mail_id join auth.users u on u.id = t.user_id left join public.profiles p on p.id = t.user_id;
  update public.mails set status = 'sending' where status = 'scheduled' and starts_at <= now();
  return v;
end;
$function$;

drop function public.admin_mail_sample(jsonb, jsonb);
drop function public.my_support_unread(text);
drop function public.mail_fields(uuid, jsonb, boolean);
drop function public.mail_fallbacks_clean(jsonb);
drop function public.mail_leftover(text, text);
drop function public.mail_field_names();
alter table public.mails drop column fallbacks;

notify pgrst, 'reload schema';
