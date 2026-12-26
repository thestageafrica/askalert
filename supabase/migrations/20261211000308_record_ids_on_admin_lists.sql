-- =============================================================================
-- 308: buyer and vendor IDs on the admin lists, and the Users search matches record IDs.
--   payment rows, release queue, visit cases, bank account checks  -> the ids the screen looks codes up with
--   Users search                                                   -> BY-, VN-, BK- and VS- codes find the person
-- The functions are patched where they are, so their checks, grants and read records stay.
-- Down: supabase/rollbacks/20261211000308_record_ids_on_admin_lists.down.sql
-- =============================================================================

do $$
declare
  f record;
  v_name text;
  v_sql text;
begin
  for f in select * from (values
    ('admin_payment_row', '''request_ref'',', '''buyer_user_id'', p.buyer_user_id, ''vendor_profile_id'', p.vendor_profile_id, ''request_ref'','),
    ('admin_list_release_queue', '''transfer_block'', case', '''vendor_profile_id'', p.vendor_profile_id, ''transfer_block'', case'),
    ('admin_list_visit_cases', '''buyer_name'', bprof.display_name', '''buyer_user_id'', b.buyer_user_id, ''vendor_profile_id'', b.vendor_profile_id, ''buyer_name'', bprof.display_name'),
    ('admin_list_bank_reviews', '''vendor_name'',', '''vendor_profile_id'', c.vendor_profile_id, ''vendor_name'','),
    ('admin_list_users', 'or coalesce(au.email, '''') ilike ''%'' || p_query || ''%''',
      'or coalesce(au.email, '''') ilike ''%'' || p_query || ''%''
      or (p_query ~* ''^(by|vn|bk|vs)-[0-9]*$'' and (
        p.public_code ilike p_query || ''%''
        or exists (select 1 from public.vendor_profiles x where x.user_id = p.id and x.public_code ilike p_query || ''%'')
        or exists (select 1 from public.bookings x where (x.buyer_user_id = p.id or x.vendor_user_id = p.id) and x.public_code ilike p_query || ''%'')
        or exists (select 1 from public.inspection_bookings x where x.public_code ilike p_query || ''%'' and (x.buyer_user_id = p.id
              or x.vendor_profile_id in (select v.id from public.vendor_profiles v where v.user_id = p.id)))))')
  ) v(fn, was, becomes)
  loop
    -- A function whose reads are recorded keeps its body under <name>_unrecorded.
    select p.proname into v_name from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname in (f.fn, f.fn || '_unrecorded')
     order by p.proname desc limit 1;
    select pg_get_functiondef(p.oid) into strict v_sql from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = v_name;
    continue when position(f.becomes in v_sql) > 0;
    if position(f.was in v_sql) = 0 then
      raise exception 'id_patch_failed: %', f.fn;
    end if;
    execute replace(v_sql, f.was, f.becomes);
  end loop;
end $$;
