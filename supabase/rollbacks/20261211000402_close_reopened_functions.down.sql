-- Puts the grants back as migrations 353 and 370 left them. That state is a known weakness: use it only to undo 402 itself.
grant execute on function public.ensure_plan_assignment(uuid, text) to authenticated, service_role;
grant execute on function public.chat_attachment_visible(public.chat_attachments) to authenticated, service_role;
