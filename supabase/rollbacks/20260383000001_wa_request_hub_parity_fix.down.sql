-- Rollback Prompt 81/84 WhatsApp hub parity fix.
-- Restores prior function bodies from 202603770 / 202603750 / 202603380 / 202603740.
-- Prefer re-applying those migrations over this stub in a real rollback.

drop trigger if exists requests_fill_buyer_from_identity_trg on public.requests;
drop function if exists public.requests_fill_buyer_from_identity();
drop function if exists public.buyer_owns_request(uuid, uuid);

-- Note: buyer_list_requests, buyer_get_request, conversation_attach_thread_message,
-- claim_whatsapp_identity_for_user, and request_deliver_match_lead must be restored
-- from migrations 20260377000001, 20260375000001, 20260338000001, and 20260374000001.
