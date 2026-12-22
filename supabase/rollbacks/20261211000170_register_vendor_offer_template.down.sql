-- Rollback for migration 170: remove the registry row (only while it is still unused; send history keeps its counters on the row).
delete from public.whatsapp_templates where name = 'askalert_vendor_offer' and language_code = 'en';
