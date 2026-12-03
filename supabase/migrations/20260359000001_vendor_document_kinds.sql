-- Prompt 70, part 1: new document kinds.
-- Postgres cannot use a new enum value in the same transaction that adds it,
-- so the kinds are added here and used in 20260359000002.
-- Old values (id, business_proof, portfolio) stay in the type because Postgres
-- cannot drop enum values. Nothing writes them after part 2. See supabase/rollbacks.

alter type public.vendor_document_kind add value if not exists 'government_id';
alter type public.vendor_document_kind add value if not exists 'selfie_with_id';
alter type public.vendor_document_kind add value if not exists 'passport_photo';
alter type public.vendor_document_kind add value if not exists 'live_face';
alter type public.vendor_document_kind add value if not exists 'proof_of_address';
alter type public.vendor_document_kind add value if not exists 'business_registration';
alter type public.vendor_document_kind add value if not exists 'business_address_proof';
alter type public.vendor_document_kind add value if not exists 'guarantor_id';
alter type public.vendor_document_kind add value if not exists 'work_sample';
