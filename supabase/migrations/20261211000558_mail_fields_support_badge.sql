-- Fields in admin emails ([First Name], {{first_name}} and {first_name} are the same), words for a missing value, a stop for anything
-- left unfilled, and the number on the support button. Nothing about money changes.
-- Deploy: this file first, then process-jobs, then the admin and web apps.
-- Down: supabase/rollbacks/20261211000558_mail_fields_support_badge.down.sql

alter table public.mails add column fallbacks jsonb not null default '{}' check (jsonb_typeof(fallbacks) = 'object');

create function public.mail_field_names() returns text[] language sql immutable set search_path to 'public' as $$
  select array['first_name', 'full_name', 'business_name', 'email', 'user_id', 'membership_id', 'plan', 'city', 'platform_name'];
$$;

/* What a reader would see as written: a field we do not know, one that was never closed, or formatting marks that were not used. Null when there is none. */
create function public.mail_leftover(p_subject text, p_body text) returns text language plpgsql immutable set search_path to 'public' as $$
declare v_names text := replace(array_to_string(public.mail_field_names(), '|'), '_', '[ _]+'); v_field text; s text; b text;
begin
  v_field := '(\{\{|\{)\s*(' || v_names || ')\s*(\}\}|\})|\[\s*(' || v_names || ')\s*\](?!\()';
  s := regexp_replace(coalesce(p_subject, ''), v_field, 'x', 'gi');
  b := regexp_replace(coalesce(p_body, ''), v_field, 'x', 'gi');
  b := regexp_replace(b, '!?\[{1,2}([^\]\[\n]*)\]{1,2}\([^()\s]*\)', '\1', 'g');
  b := regexp_replace(b, '\*\*([^*\n]+)\*\*', '\1', 'g');
  return coalesce(substring(s from '\{[^{}\n]{1,60}\}|\[[^\]\[\n]{1,60}\](?!\()|\*[^*\n]+\*|\*\*|__[^_\n]+__'), substring(b from '\{[^{}\n]{1,60}\}|\[[^\]\[\n]{1,60}\](?!\()|\*\*|__[^_\n]+__'));
end;
$$;

/* Staff words for a missing value: known fields only, one short line each. */
create function public.mail_fallbacks_clean(p jsonb) returns jsonb language plpgsql immutable set search_path to 'public' as $$
declare k text; w text; v jsonb := '{}';
begin
  if p is null or jsonb_typeof(p) = 'null' then return v; end if;
  if jsonb_typeof(p) <> 'object' then raise exception 'fallback_invalid' using errcode = '22023'; end if;
  for k, w in select * from jsonb_each_text(p) loop
    w := btrim(coalesce(w, ''));
    if k <> all (public.mail_field_names()) or length(w) not between 1 and 60 or w ~ '[\r\n{}\[\]*]' or public.rich_text_problem(w, 'mail') is not null then raise exception 'fallback_invalid' using errcode = '22023'; end if;
    v := v || jsonb_build_object(k, w);
  end loop;
  return v;
end;
$$;

/* One person's values. A value we do not have becomes the words staff chose, or ours. */
create function public.mail_fields(p_user uuid, p_fallbacks jsonb, p_mask boolean default false) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_object_agg(k, coalesce(nullif(btrim(x.have ->> k), ''), nullif(p_fallbacks ->> k, ''), x.ours ->> k))
    from (select jsonb_build_object(
        'first_name', split_part(btrim(coalesce(p.display_name, '')), ' ', 1),
        'full_name', p.display_name,
        'business_name', (select coalesce(nullif(btrim(v.business_name), ''), v.display_name) from public.vendor_profiles v where v.user_id = p_user order by v.created_at desc limit 1),
        'email', case when p_mask then public.mask_email(u.email) else u.email end,
        'user_id', coalesce(p.user_code, p.public_code),
        'membership_id', (select c.code from public.person_codes c where c.kind = 'club' and c.user_id = p_user limit 1),
        'plan', (select l.name from public.subscriptions s join public.plans l on l.id = s.plan_id where s.user_id = p_user and s.status = 'active' and s.ends_at > now() order by s.ends_at desc limit 1),
        'city', (select case when top.slug like 'lagos%' then 'Lagos' else top.name end from public.areas top where top.slug = coalesce(
            (select v.area_slugs[1] from public.vendor_profiles v where v.user_id = p_user order by v.created_at desc limit 1),
            (select q.area_slug from public.requests q where q.buyer_user_id = p_user order by q.created_at desc limit 1))),
        'platform_name', 'AskAlert') as have,
      jsonb_build_object('first_name', 'there', 'full_name', 'there', 'business_name', 'your business', 'email', 'your email address', 'user_id', 'not set yet', 'membership_id', 'not set yet', 'plan', 'Free', 'city', 'your area', 'platform_name', 'AskAlert') as ours
      from (select 1) one left join public.profiles p on p.id = p_user left join auth.users u on u.id = p_user) x, unnest(public.mail_field_names()) k;
$$;

select public.migration_patch('558', 'public.rich_text_problem(text,text)', array[
  $o$if m[1] not in ('first_name', 'user_id') then$o$, $n$if m[1] <> all (public.mail_field_names()) then$n$]);

select public.migration_patch('558', 'public.admin_mail_send(jsonb)', array[
  $o$  if (select count(*) from regexp_matches(p ->> 'body', '!\[', 'g')) > 1$o$,
  $n$  if public.mail_leftover(p ->> 'subject', p ->> 'body') is not null then raise exception 'placeholder_left' using errcode = '22023'; end if;
  if (select count(*) from regexp_matches(p ->> 'body', '!\[', 'g')) > 1$n$,
  $o$is_test, starts_at, created_by, filled)$o$, $n$is_test, starts_at, created_by, filled, fallbacks)$n$,
  $o$v_uid, a ->> 'who' = 'people') returning id into v_id;$o$, $n$v_uid, a ->> 'who' = 'people', public.mail_fallbacks_clean(p -> 'fallbacks')) returning id into v_id;$n$,
  $o$'people', n, 'starts_at', v_start)$o$, $n$'people', n, 'starts_at', v_start, 'fallbacks', public.mail_fallbacks_clean(p -> 'fallbacks'))$n$]);

select public.migration_patch('558', 'public.mail_claim(integer)', array[
  $o$'subject', m.subject, 'body', m.body, 'category', m.category,$o$,
  $n$'subject', m.subject, 'body', m.body, 'category', m.category, 'fields', public.mail_fields(t.user_id, m.fallbacks),$n$]);

/* A real person from the chosen audience, for the preview. The email address is masked. */
create function public.admin_mail_sample(p_audience jsonb, p_fallbacks jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare a jsonb; v_id uuid;
begin
  perform public.mail_staff();
  a := public.audience_clean(p_audience);
  if a ->> 'who' = 'people' then select p.id into v_id from public.profiles p where p.id = (p_audience -> 'people' ->> 0)::uuid;
  else
    if not public.has_admin_role(array['admin_super']) then raise exception 'super_admin_required' using errcode = '42501'; end if;
    select x.id into v_id from (select p.id, p.created_at from public.profiles p where p.deleted_at is null order by p.created_at desc limit 300) x where public.audience_has(x.id, a) order by x.created_at desc limit 1;
  end if;
  if v_id is null then return jsonb_build_object('fields', null); end if;
  return jsonb_build_object('fields', public.mail_fields(v_id, public.mail_fallbacks_clean(p_fallbacks), true));
end;
$$;

/* Cases with something new for this side: the number on the support button. */
create function public.my_support_unread(p_mode text) returns integer language plpgsql stable security definer set search_path to 'public' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  if p_mode is null or p_mode not in ('buyer', 'vendor') then raise exception 'invalid_mode' using errcode = '22023'; end if;
  return (select count(*)::integer from (
      select 'ticket'::text as kind, t.id from public.support_tickets t where t.user_id = v_uid and t.mode = p_mode
      union all
      select 'claim', c.id from public.claims c where (p_mode = 'buyer' and c.buyer_user_id = v_uid and (c.booking_id is not null or c.opened_by_role is distinct from 'vendor'))
         or (p_mode = 'vendor' and (c.booking_id is not null or c.opened_by_role = 'vendor') and c.vendor_profile_id in (select vp.id from public.vendor_profiles vp where vp.user_id = v_uid))
      limit 200) q where (public.support_case_extra(q.kind, q.id, p_mode) ->> 'unread')::boolean);
end;
$$;

revoke all on function public.mail_field_names(), public.mail_leftover(text, text), public.mail_fallbacks_clean(jsonb), public.mail_fields(uuid, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.admin_mail_sample(jsonb, jsonb), public.my_support_unread(text) from public, anon;
grant execute on function public.admin_mail_sample(jsonb, jsonb), public.my_support_unread(text) to authenticated;

notify pgrst, 'reload schema';
