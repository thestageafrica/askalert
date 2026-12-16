-- Rollback of 20261211000062_bank_review_result_template.sql
delete from public.whatsapp_templates where name = 'askalert_bank_review_result' and status = 'draft';
