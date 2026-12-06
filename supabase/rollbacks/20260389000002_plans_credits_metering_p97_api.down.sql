drop function if exists public.admin_set_unit_costs(jsonb);
drop function if exists public.admin_get_unit_costs();
drop function if exists public.admin_void_credits(uuid, text, integer, text);
drop function if exists public.admin_grant_credits(uuid, text, integer, text);
drop function if exists public.admin_list_usage_events(uuid, text, integer);
drop function if exists public.admin_list_usage_users(text);
drop function if exists public.sandbox_complete_plan_purchase(text, text);
drop function if exists public.get_my_plan_state(text);
drop function if exists public.request_record_create_usage(uuid, text);
