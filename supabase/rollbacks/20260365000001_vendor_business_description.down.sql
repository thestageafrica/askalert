-- Rollback for 20260365000001_vendor_business_description.sql.
-- Re-apply admin_get_vendor() from 20260362000001_admin_vendor_review.sql before dropping the column.

alter table public.vendor_profiles
  drop constraint if exists vendor_profiles_business_description_len,
  drop column if exists business_description;
