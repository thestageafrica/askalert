-- Takes migration 518 off. The two cards on the user detail page do not load.
drop function if exists public.admin_person_cards(uuid), public.person_plan(uuid, text), public.person_chat_blocks(uuid);
notify pgrst, 'reload schema';
