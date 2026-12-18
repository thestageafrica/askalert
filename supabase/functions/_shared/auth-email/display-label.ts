/**
 * Words that are written in capitals: a label made from a slug ("ac-repair" -> "Ac Repair") comes out right as "AC Repair".
 * Only the capitalised form a title-caser produces is changed, as a whole word, so "Ace", "Actor" and "tv" inside a sentence
 * are left alone. The same list is applied in the database (display_label) so WhatsApp, in-app, push and email agree.
 */
const ACRONYMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bAc\b/g, 'AC'],
  [/\bTv\b/g, 'TV'],
  [/\bCctv\b/g, 'CCTV'],
  [/\bDstv\b/g, 'DSTV'],
];

export function fixAcronyms(text: string): string {
  let out = text;
  for (const [pattern, replacement] of ACRONYMS) out = out.replace(pattern, replacement);
  return out;
}

/** "ac-repair" as "AC Repair". */
export function titleFromSlug(slug: string): string {
  return fixAcronyms(slug.replace(/[-_]+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase()));
}
