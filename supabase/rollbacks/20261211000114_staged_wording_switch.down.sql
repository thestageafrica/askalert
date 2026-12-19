-- Rollback of 20261211000114_staged_wording_switch.sql
-- Removes the setter, the public read, the Edge read, the admin status and the audit table, and the setting row.
-- Migration 115 depends on global_switch_write and global_switch_audit: roll 115 back first.
drop function if exists public.admin_global_switch_status();
drop function if exists public.global_switches_get();
drop function if exists public.public_staged_wording_enabled();
drop function if exists public.set_staged_wording(boolean);
drop function if exists public.global_switch_write(text, boolean);
drop trigger if exists global_switch_audit_no_change on public.global_switch_audit;
drop function if exists public.global_switch_audit_append_only();
drop table if exists public.global_switch_audit;
delete from public.app_settings where key = 'staged_wording_enabled';
-- The write grants revoked on app_settings are not restored: RLS has no write policy, so they never allowed a write.
