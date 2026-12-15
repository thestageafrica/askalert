-- Rollback for 20261211000049_case_json_payout_flag.sql
drop function if exists public.case_json(text, uuid, text);
alter function public.case_json_base(text, uuid, text) rename to case_json;
