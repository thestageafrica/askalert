-- PREFLIGHT for the pending migrations 515 to 519. READ-ONLY: one SELECT, it changes nothing.
-- Paste all of it in the Supabase SQL editor of the production project and run it BEFORE the push. Set the row limit to "No limit".
-- The result holds function names and yes or no. No function text and no personal data.
--
--   matches   yes  the migration will do what it did in the test database
--             no   'part'  the text to change is not there: the push would stop at that migration
--                  'whole' the function differs from the test copy and the migration would replace it: a hand edit would be lost
--                  'new'   a function of this name already exists: the migration would fail to create it, or would replace it
--   same_as_test_copy  no, with matches yes: something else in the function differs, but not the part that changes. Good to know.
--
-- The editor may warn about words such as update or delete: they are in the quoted search text, which is only compared.
-- Made from the migrations by comparing a test database at 514 with one at 519. Valid only while production is at migration 514 (docs/DEPLOY_MANIFEST.md, "THIRD ROUND").
with expected (kind, first_migration, fn, src_md5, needles) as (values
  ('part', '516', 'public.admin_club_groups(text)', '5c6f86f2af13a9ae70757ff632f882c0', array[$q$'code', p.public_code, 'left_at'$q$]),
  ('part', '517', 'public.admin_club_list(text,jsonb,integer,boolean)', '749949cdc0f046a972ca6bea01e14c1a', array[$q$'level', m.level, 'joined_at', m.joined_at,$q$, $q$and (f ->> 'level' is null or m.level = f ->> 'level')) x;$q$]),
  ('part', '519', 'public.admin_list_notifications(integer,integer,boolean,text,text)', '99e38d91392894708fdb027ab6ff7fa2', array[$q$    'attention', coalesce(v_attention, 0),$q$]),
  ('part', '516', 'public.admin_list_users_unrecorded(text)', '4e297995836e6f085118f6cb07c44287', array[$q$      or p.display_name ilike '%' || p_query || '%'
$q$]),
  ('part', '516', 'public.admin_payment_has_code(uuid,text)', '5b7fc023c48eef174a1310823fcf6d36', array[$q$       exists (select 1 from public.profiles x where x.id = p.buyer_user_id and x.public_code ilike p_like)$q$]),
  ('part', '516', 'public.admin_recruiter_rewards(text)', '44b421f84936c241edfeab364b079121', array[$q$'recruiter', p.public_code,$q$]),
  ('part', '515', 'public.get_plan_state_for_user(uuid,text)', '4c3805870d5057313ab24155499c6820', array[$q$      select free_requests_used from public.whatsapp_identities where user_id = v_uid$q$]),
  ('part', '516', 'public.record_code(uuid)', '94283f1254a8d51dddf42dfc6367a2d4', array[$q$(select public_code from public.profiles where id = p_id)$q$]),
  ('new', '517', 'public.admin_club_interest(uuid,integer)', null, null),
  ('new', '516', 'public.admin_find_by_id(text)', null, null),
  ('new', '519', 'public.admin_mark_notice_kind_read(text)', null, null),
  ('new', '519', 'public.admin_notice_groups()', null, null),
  ('new', '518', 'public.admin_person_cards(uuid)', null, null),
  ('new', '516', 'public.admin_record_people(uuid[])', null, null),
  ('new', '516', 'public.club_member_code()', null, null),
  ('new', '516', 'public.give_person_code(text,uuid)', null, null),
  ('new', '516', 'public.my_person_ids()', null, null),
  ('new', '519', 'public.notice_kind(text,text)', null, null),
  ('new', '518', 'public.person_chat_blocks(uuid)', null, null),
  ('new', '516', 'public.person_code_key(text)', null, null),
  ('new', '516', 'public.person_code_letters(integer)', null, null),
  ('new', '516', 'public.person_codes_keep()', null, null),
  ('new', '516', 'public.person_of_code(text)', null, null),
  ('new', '518', 'public.person_plan(uuid,text)', null, null),
  ('new', '516', 'public.profile_user_code()', null, null)
), live as (
  select e.*, p.oid, replace(p.prosrc, chr(13), '') as src,
         case when p.oid is not null and e.kind = 'part' then pg_get_functiondef(p.oid) end as def
    from expected e left join pg_proc p on p.oid = to_regprocedure(e.fn)
), checked as (
  select kind, first_migration, fn,
         case kind
           when 'new' then oid is null
           when 'whole' then oid is not null and md5(regexp_replace(src, '\s+', '', 'g')) = src_md5
           else oid is not null and not exists (
             select 1 from unnest(needles) n
              where def !~ regexp_replace(regexp_replace(btrim(n, E' \t\r\n'), '([^\w\s])', '\\\1', 'g'), '\s+', '\\s+', 'g'))
         end as ok,
         case when kind <> 'new' then coalesce(md5(regexp_replace(src, '\s+', '', 'g')) = src_md5, false) end as same
    from live
)
select function_name, matches, same_as_test_copy, kind, first_migration from (
  select 0 as o, 'TOTAL: ' || count(*) filter (where ok) || ' yes, ' || count(*) filter (where not ok) || ' no' as function_name,
         case when bool_and(ok) then 'yes' else 'no' end as matches, count(*) filter (where not same) || ' differ' as same_as_test_copy, null as kind, null as first_migration
    from checked
  union all
  select case when not ok then 1 when not same then 2 else 3 end, fn, case when ok then 'yes' else 'no' end,
         case same when true then 'yes' when false then 'no' end, kind, first_migration
    from checked
) r order by o, first_migration, function_name;
