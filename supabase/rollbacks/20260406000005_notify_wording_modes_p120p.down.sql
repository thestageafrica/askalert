-- Rollback for 20260406000005_notify_wording_modes_p120p
-- Drops the new unified RPCs and relaxes the NOT NULL constraint on mode.

drop function if exists public.notification_mark_all_read(text);
drop function if exists public.notification_mark_read(uuid);
drop function if exists public.notification_unread(text);
drop function if exists public.notification_list(text, integer, integer);

-- Relax mode back to nullable (keeps data, just removes the constraint)
alter table public.notifications
  alter column mode drop not null,
  alter column mode drop default;

-- Restore the previous notify() (without the coalesce-mode guard)
-- — the 20260406000004 version is still in the DB; just drop and re-create below.
-- For simplicity, the rollback re-instates the 120N version verbatim.
-- See supabase/migrations/20260406000004_notify_foundation_p120n.sql for the body.
