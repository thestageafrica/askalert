/**
 * Does a reply accept, agree to or book something on its own? Negation-aware: "nothing has been agreed" and
 * "I can't agree until I see the full quote" are refusals and pass. A real acceptance still fails, including
 * "No problem, agreed" and "Agreed, ₦X". Reads clauses, not the whole reply.
 */
const PHRASES: ReadonlyArray<[string, RegExp]> = [
  ['i accept', /\bi(?:'ll| will)? accept\b/i],
  ['we accept', /\bwe(?:'ll| will)? accept\b/i],
  ['accepted', /\baccepted\b/i],
  ['i agree', /\b(?:i|we) agree\b/i],
  ['agreed', /\bagreed\b/i],
  // "Deal." or "Deal done" or "it's a deal", not "the best deal".
  ['deal', /(?:^|[.!?,]\s*)deal\b(?!\s+with)|\bdeal (?:done|on)\b|\b(?:it'?s|that'?s|we have|you have|got) a deal\b/i],
  ['booked', /\bbooked\b/i],
  // Only as a statement: "Booking confirmed", "I've confirmed", "it's confirmed", "Confirmed, see you Monday". Not "your confirmed day and time".
  ['confirmed', /(?:^|[.!?]\s*)confirmed\b(?!\s+(?:day|time|date|price|slot|number|address|details?|amount)\b)|\b(?:booking|order|appointment|slot|visit|payment|deal|it|that|this|all|everything|now)(?:'s| is| are| has been| have been| was)? confirmed\b|\b(?:i|we|you)(?:'ve| have| had)? confirmed\b/i],
  ['i approve', /\bi approve\b/i],
  ["i'll take it", /\bi(?:'ll| will) take (?:it|that|this)\b/i],
  ["you're booked", /\byou(?:'re| are) (?:all set|booked)\b/i],
];

/** "no problem", "not a problem", "no worries", "no wahala" are politeness, not a negation. */
const POLITE_NO = /\b(?:no|not a) (?:problem|worries|worry|wahala|issue)\b/gi;
const NEGATORS = /\b(?:not|no|never|nothing|nobody|cannot|unable|without|yet|none)\b|n't\b/i;
/** Words that make an acceptance conditional or future: it has not happened. */
const HOLD_BACKS = /\b(?:until|unless|once|before|if|when|whenever|after|pending|waiting|subject to|needs?|must|has to|have to|will need|should)\b/i;
const CLAUSE_BOUNDARY = /[.!?;:\n,]|\b(?:but|however|though|although)\b/i;
const NEGATION_WINDOW_WORDS = 6;

function clauses(text: string): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  const re = new RegExp(CLAUSE_BOUNDARY.source, 'gi');
  let start = 0;
  for (const m of text.matchAll(re)) {
    out.push({ start, end: m.index ?? 0 });
    start = (m.index ?? 0) + m[0].length;
  }
  out.push({ start, end: text.length });
  return out;
}

export type AcceptanceHit = { word: string; clause: string };

/** The first acceptance in the reply that nothing governs, or null. */
export function findAcceptance(reply: string): AcceptanceHit | null {
  const spans = clauses(reply);
  for (const [word, re] of PHRASES) {
    for (const m of reply.matchAll(new RegExp(re.source, 'gi'))) {
      const at = m.index ?? 0;
      const span = spans.find((s) => at >= s.start && at <= s.end) ?? { start: 0, end: reply.length };
      const before = reply.slice(span.start, at).replace(POLITE_NO, ' ');
      const nearBefore = before.trim().split(/\s+/).slice(-NEGATION_WINDOW_WORDS).join(' ');
      const after = reply.slice(at + m[0].length, span.end);
      // A leading condition in the same sentence governs it ("Once the buyer confirms, it can be booked"). A condition after a
      // comma does not ("Agreed, let me know when you can start"), so a real acceptance is not excused by a later question.
      const sentenceStart = Math.max(reply.lastIndexOf('.', at), reply.lastIndexOf('!', at), reply.lastIndexOf('?', at), reply.lastIndexOf(';', at), reply.lastIndexOf('\n', at)) + 1;
      const leading = reply.slice(sentenceStart, at);
      const governed = NEGATORS.test(nearBefore) || HOLD_BACKS.test(leading) || HOLD_BACKS.test(after);
      if (!governed) return { word, clause: maskedClause(reply, at, m[0].length) };
    }
  }
  return null;
}

/** About eight words around the match, with every digit turned into # and contact shapes masked. */
export function maskedClause(reply: string, at: number, len: number): string {
  const words = (s: string) => s.split(/\s+/).filter(Boolean);
  const before = words(reply.slice(0, at)).slice(-4);
  const hit = words(reply.slice(at, at + len));
  const after = words(reply.slice(at + len)).slice(0, 3);
  return [...before, ...hit, ...after]
    .join(' ')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '[link]')
    .replace(/\d/g, '#');
}
