/**
 * Masking for anything sent to Claude. Dependency-free so the same file runs in the app, the tests
 * and the Supabase Edge Functions (copied by scripts/sync-claude-client.mjs).
 */
const DIGIT_WORDS = '(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)';

const PATTERNS: ReadonlyArray<{ re: RegExp; token: string }> = [
  { re: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, token: '[email]' },
  { re: /\b(?:https?:\/\/|www\.)\S+/gi, token: '[link]' },
  // Digits spelled out: "zero eight zero one ..." (seven or more in a row).
  { re: new RegExp(`\\b${DIGIT_WORDS}(?:[\\s,.-]+${DIGIT_WORDS}){6,}\\b`, 'gi'), token: '[number]' },
  // Phone, account, BVN or NIN-like runs of ten or more digits, with spaces, dots, dashes or brackets between.
  { re: /\+?\d(?:[\s.\-()]?\d){9,}/g, token: '[number]' },
  // Social handles.
  { re: /(?<![\w@])@[A-Za-z0-9_.]{3,}/g, token: '[handle]' },
];

export type MaskResult = { text: string; masked: number };

/** Replace contact details with placeholders and known names with aliases. */
export function maskForClaude(input: string, names: Readonly<Record<string, string>> = {}): MaskResult {
  let text = input;
  let masked = 0;
  for (const { re, token } of PATTERNS) {
    text = text.replace(re, () => {
      masked += 1;
      return token;
    });
  }
  for (const [name, alias] of Object.entries(names)) {
    const clean = name.trim();
    if (clean.length < 2) continue;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    text = text.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), () => {
      masked += 1;
      return alias;
    });
  }
  return { text, masked };
}

/** True when the text still holds a contact detail (used on model output). */
export function hasContactDetail(text: string): boolean {
  return PATTERNS.some(({ re }) => {
    const copy = new RegExp(re.source, re.flags.replace('g', ''));
    return copy.test(text);
  });
}
