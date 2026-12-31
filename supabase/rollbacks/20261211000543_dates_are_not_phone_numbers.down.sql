-- Undo 543: every run of nine or more digits is hidden again, dates included.
create or replace function public.redact_contact_text(p_text text)
returns text
language sql
immutable
set search_path to 'public'
as $function$
  select regexp_replace(
    regexp_replace(
      coalesce(p_text, ''),
      '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}',
      '[email hidden]',
      'g'
    ),
    '\+?[0-9](?:[ ()-]{0,2}[0-9]){8,}',
    '[number hidden]',
    'g'
  );
$function$;
