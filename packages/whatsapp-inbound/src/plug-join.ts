/** An invite code from a friend, sent as "JOIN <code>". The code is never stored or logged, and never answered. */
export const PLUG_CODE_STORED_AS = '[invite code]';

/** The whole message must be the code: eight characters without 0, O, 1, I and L, in any case, with or without a gap in the middle. */
export function detectPlugJoin(text: string | undefined): string | null {
  const match = /^\s*JOIN[\s:]+([A-HJKMNP-Z2-9]{4})[\s-]?([A-HJKMNP-Z2-9]{4})\s*[.!]?\s*$/i.exec(text ?? '');
  return match?.[1] && match[2] ? (match[1] + match[2]).toUpperCase() : null;
}
