-- Rollback for 20261211000055_barbing_service.sql
delete from public.catalog_service_rules where category_slug = 'beauty-at-home' and service_slug = 'barbing';
-- The published catalog version that added the service stays in history; publish a new version without it in admin.
