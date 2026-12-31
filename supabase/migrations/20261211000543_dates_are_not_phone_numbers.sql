-- 543: a written date is not a phone number (H8).
-- redact_contact_text() runs when a request is saved and hides any run of nine or more digits. "2026-12-20 09:00" has twelve, so the vendor read
-- "[number hidden]" where the date was. The date and its time are now set apart with a control character, which breaks the run, and taken out again.
-- Only this function changes; everything that hides contact details goes through it. Text saved earlier is not changed.

create or replace function public.redact_contact_text(p_text text)
returns text
language sql
immutable
set search_path to 'public'
as $function$
  select replace(regexp_replace(
    regexp_replace(
      -- A real date (month 01 to 12, day 01 to 31) that does not continue a number, with its time, or two of them in a row.
      regexp_replace(
        regexp_replace(replace(coalesce(p_text, ''), chr(1), ''),
          '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[email hidden]', 'g'),
        '(?<![0-9+][ ()-]{0,2})((?:20[2-4][0-9]-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])|(?:0[1-9]|[12][0-9]|3[01])-(?:0[1-9]|1[0-2])-20[2-4][0-9]))((?:[T ]{1,2}(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9](?:\.[0-9]{1,6})?)?(?:Z|[+-](?:0[0-9]|1[0-4]):?[0-5][0-9])?)?)(?![0-9])',
        chr(1) || '\1' || chr(1) || '\2' || chr(1), 'g'),
      '(' || chr(1) || '[ -]{1,3})(20[2-4][0-9]-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01]))(?![0-9])', '\1\2' || chr(1), 'g'),
    '\+?[0-9](?:[ ()-]{0,2}[0-9]){8,}',
    '[number hidden]',
    'g'
  ), chr(1), '');
$function$;
